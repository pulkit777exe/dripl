import net from 'node:net';
import http from 'node:http';

function encodeCommand(args) {
  const parts = [`*${args.length}\r\n`];
  for (const arg of args) {
    const text = typeof arg === 'string' ? arg : JSON.stringify(arg);
    const bytes = Buffer.byteLength(text, 'utf8');
    parts.push(`$${bytes}\r\n`, text, '\r\n');
  }
  return parts.join('');
}

class RespReader {
  constructor() {
    this.buffer = Buffer.alloc(0);
    this.waiters = [];
  }

  push(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    this.drain();
  }

  drain() {
    for (;;) {
      const reply = this.tryParse();
      if (!reply) return;
      const waiter = this.waiters.shift();
      if (waiter) waiter(reply);
    }
  }

  tryParse() {
    const snapshot = this.buffer;
    const result = this.tryParseInner();
    if (!result) this.buffer = snapshot;
    return result;
  }

  tryParseInner(depth = 0) {
    if (depth > 16) {
      throw new Error(
        `RESP nesting exceeded 16; first bytes: ${this.buffer.subarray(0, 64).toString('hex')}`
      );
    }
    if (this.buffer.length === 0) return null;
    const start = this.buffer.indexOf(0x0d);
    if (start === -1) return null;
    const type = String.fromCharCode(this.buffer[0]);
    const header = this.buffer.subarray(1, start).toString('utf8');
    const headerLength = start + 2;

    switch (type) {
      case '+':
        this.buffer = this.buffer.subarray(headerLength);
        return { kind: 'status', value: header };
      case '-':
        this.buffer = this.buffer.subarray(headerLength);
        return { kind: 'error', value: header };
      case ':':
        this.buffer = this.buffer.subarray(headerLength);
        return { kind: 'integer', value: Number(header) };
      case '$': {
        const size = Number(header);
        if (size === -1) {
          this.buffer = this.buffer.subarray(headerLength);
          return { kind: 'nil', value: null };
        }
        if (this.buffer.length < headerLength + size + 2) return null;
        const value = this.buffer.subarray(headerLength, headerLength + size).toString('utf8');
        this.buffer = this.buffer.subarray(headerLength + size + 2);
        return { kind: 'bulk', value };
      }
      case '*': {
        this.buffer = this.buffer.subarray(headerLength);
        const count = Number(header);
        if (count === -1) {
          return { kind: 'nil', value: null };
        }
        if (!Number.isInteger(count) || count < 0 || count > 1_000_000) {
          throw new Error(
            `implausible RESP array length "${header}"; first bytes: ${this.buffer.subarray(0, 64).toString('hex')}`
          );
        }
        const items = [];
        for (let i = 0; i < count; i += 1) {
          const item = this.tryParseInner(depth + 1);
          if (!item) return null;
          items.push(item.value);
        }
        return { kind: 'array', value: items };
      }
      default:
        this.buffer = this.buffer.subarray(headerLength);
        return { kind: 'error', value: `unsupported RESP type ${type}` };
    }
  }

  next() {
    return new Promise(resolve => {
      this.waiters.push(resolve);
      this.drain();
    });
  }
}

class RedisConnectionPool {
  constructor(host, port) {
    this.host = host;
    this.port = port;
    this.idle = [];
    this.size = 0;
    this.max = 8;
  }

  async acquire() {
    const existing = this.idle.pop();
    if (existing && !existing.broken) return existing;
    if (this.size < this.max) {
      this.size += 1;
      const socket = net.connect({ host: this.host, port: this.port });
      const reader = new RespReader();
      socket.on('data', chunk => reader.push(chunk));
      await new Promise((resolve, reject) => {
        socket.once('connect', resolve);
        socket.once('error', reject);
      });
      return { socket, reader, broken: false };
    }
    await new Promise(resolve => setTimeout(resolve, 2));
    return this.acquire();
  }

  release(connection) {
    if (connection.broken) {
      connection.socket.destroy();
      this.size -= 1;
      return;
    }
    this.idle.push(connection);
  }

  async command(args) {
    const connection = await this.acquire();
    try {
      connection.socket.write(encodeCommand(args));
      const reply = await connection.reader.next();
      return reply;
    } catch (err) {
      connection.broken = true;
      connection.socket.destroy();
      return { kind: 'error', value: `${err.message} [cmd: ${String(args[0]).toUpperCase()}]` };
    } finally {
      this.release(connection);
    }
  }

  async subscribe(args, onEvent, onError) {
    const socket = net.connect({ host: this.host, port: this.port });
    const reader = new RespReader();
    socket.on('data', chunk => reader.push(chunk));
    socket.on('error', err => onError?.(err));
    await new Promise((resolve, reject) => {
      socket.once('connect', resolve);
      socket.once('error', reject);
    });
    socket.write(encodeCommand(args));
    for (;;) {
      const reply = await reader.next();
      if (reply.kind === 'error') {
        onError?.(new Error(reply.value));
        return;
      }
      if (reply.kind === 'array') onEvent(reply.value);
    }
  }
}

function replyToJson(reply) {
  switch (reply.kind) {
    case 'status':
    case 'bulk':
      return reply.value;
    case 'integer':
      return reply.value;
    case 'nil':
      return null;
    case 'array':
      return reply.value.map(replyToJson);
    default:
      return null;
  }
}

export function createUpstashRestShim({ redisHost, redisPort, httpPort, quiet = false }) {
  const pool = new RedisConnectionPool(redisHost, redisPort);
  const commandLog = [];
  const subscriptions = new Set();

  const record = (args, source) => {
    commandLog.push({ command: String(args[0]).toUpperCase(), args, source, at: Date.now() });
  };

  const run = (args, source) => {
    const entry = { command: String(args[0]).toUpperCase(), args, source, at: Date.now() };
    commandLog.push(entry);
    if (!quiet) process.stderr.write(`[shim:${source}] > ${args[0]}\n`);
    return pool.command(normaliseForStockRedis(args)).then(reply => {
      entry.done = true;
      if (!quiet) {
        process.stderr.write(
          `[shim:${source}] < ${args[0]} ${reply?.kind}:${JSON.stringify(replyToJson(reply))?.slice(0, 80)}\n`
        );
      }
      return reply;
    });
  };

  function normaliseForStockRedis(args) {
    const verb = String(args[0] ?? '').toUpperCase();
    if (verb !== 'EVAL') return args;
    if (typeof args[1] === 'string' && args[1].startsWith('#!')) {
      const body = args[1].split('\n').slice(1).join('\n');
      return [args[0], body, ...args.slice(2)];
    }
    return args;
  }

  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => {
      void (async () => {
        const url = new URL(req.url, 'http://127.0.0.1');
        const body = Buffer.concat(chunks).toString('utf8');

        const subscribeMatch = /^\/(p?subscribe)\/(.+)$/.exec(url.pathname);
        if (subscribeMatch) {
          const isPattern = subscribeMatch[1] === 'psubscribe';
          const target = decodeURIComponent(subscribeMatch[2]);
          res.writeHead(200, {
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive',
          });
          const send = frame => res.write(`data: ${frame}\n\n`);
          const entry = {
            pattern: isPattern ? target : null,
            channel: isPattern ? null : target,
            send,
          };
          subscriptions.add(entry);
          send(`${isPattern ? 'psubscribe' : 'subscribe'},${target},1`);
          const command = [isPattern ? 'PSUBSCRIBE' : 'SUBSCRIBE', target];
          record(command, 'subscribe');
          pool
            .subscribe(
              command,
              values => {
                const kind = String(values[0]);
                if (kind === 'pmessage') {
                  const pattern = String(values[1]);
                  const channel = String(values[2]);
                  const message = String(values[3]);
                  for (const subscriber of subscriptions) {
                    if (!subscriber.pattern) continue;
                    if (
                      subscriber.pattern === pattern ||
                      matchPattern(subscriber.pattern, channel)
                    ) {
                      subscriber.send(`pmessage,${pattern},${channel},${message}`);
                    }
                  }
                  return;
                }
                if (kind === 'message') {
                  const channel = String(values[1]);
                  const message = String(values[2]);
                  for (const subscriber of subscriptions) {
                    if (subscriber.channel === channel)
                      subscriber.send(`message,${channel},${message}`);
                  }
                }
              },
              err => process.stderr.write(`shim subscribe: ${err}\n`)
            )
            .catch(() => undefined);
          req.on('close', () => subscriptions.delete(entry));
          return;
        }

        const json = payload => {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(payload));
        };

        try {
          if (url.pathname === '/pipeline' || url.pathname === '/multi-exec') {
            const commands = JSON.parse(body);
            const results = [];
            if (url.pathname === '/multi-exec') await run(['MULTI'], 'multi-exec');
            for (const command of commands) {
              const reply = await run(command, url.pathname.slice(1));
              results.push(
                reply.kind === 'error' ? { error: reply.value } : { result: replyToJson(reply) }
              );
            }
            if (url.pathname === '/multi-exec') await run(['EXEC'], 'multi-exec');
            json(results);
            return;
          }

          let args;
          const segments = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
          if (segments.length > 0) {
            args = segments;
            if (body) args.push(body);
          } else {
            args = JSON.parse(body);
          }
          const reply = await run(args, 'single');
          json(reply.kind === 'error' ? { error: reply.value } : { result: replyToJson(reply) });
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: String(err && err.message ? err.message : err) }));
        }
      })();
    });
  });

  return {
    server,
    commandLog,
    resetCommandLog: () => {
      commandLog.length = 0;
    },
    listen: () =>
      new Promise(resolve => {
        server.listen(httpPort, '127.0.0.1', () => resolve(server.address().port));
      }),
    close: () => new Promise(resolve => server.close(() => resolve(undefined))),
  };
}

function matchPattern(pattern, channel) {
  const source = pattern
    .split('*')
    .map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
  return new RegExp(`^${source}$`).test(channel);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const httpPort = Number(process.argv[2] ?? 8099);
  const redisHost = process.argv[3] ?? '127.0.0.1';
  const redisPort = Number(process.argv[4] ?? 6379);
  const shim = createUpstashRestShim({ redisHost, redisPort, httpPort, quiet: false });
  shim.listen().then(port => {
    process.stderr.write(
      `upstash-rest-shim listening on ${port} -> redis://${redisHost}:${redisPort}\n`
    );
  });
}

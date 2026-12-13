import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { sent, transportOptions } = vi.hoisted(() => ({
  sent: [] as Array<{ from: string; to: string; subject: string; html: string }>,
  transportOptions: [] as unknown[],
}));

vi.mock('nodemailer', () => ({
  default: {
    createTransport: (options: unknown) => {
      transportOptions.push(options);
      return {
        sendMail: async (message: (typeof sent)[number]) => {
          sent.push(message);
          return { messageId: 'stub' };
        },
      };
    },
  },
}));

type Mailer = typeof import('../../lib/mailer');

const APP_URL = 'https://app.example.test';

async function loadMailer(env: Record<string, string>): Promise<Mailer> {
  vi.resetModules();
  for (const key of ['NEXT_PUBLIC_APP_URL', 'SMTP_USER', 'SMTP_PASS']) {
    vi.stubEnv(key, env[key] ?? '');
  }
  sent.length = 0;
  transportOptions.length = 0;
  return import('../../lib/mailer');
}

const CONFIGURED = {
  NEXT_PUBLIC_APP_URL: APP_URL,
  SMTP_USER: 'noreply@dripl.test',
  SMTP_PASS: 'smtp-secret',
};

beforeEach(() => {
  sent.length = 0;
  transportOptions.length = 0;
});

afterEach(() => {
  vi.unstubAllEnvs();
});

function hrefOf(html: string): string {
  const match = /href="([^"]+)"/.exec(html);
  if (!match?.[1]) throw new Error(`no href in message body:\n${html}`);
  return match[1];
}

describe('sendResetPasswordEmail', () => {
  it('sends a reset link that carries the token as a query parameter', async () => {
    const { sendResetPasswordEmail } = await loadMailer(CONFIGURED);

    await sendResetPasswordEmail('someone@example.test', 'reset-token-abc');

    expect(sent).toHaveLength(1);
    const url = new URL(hrefOf(sent[0]?.html ?? ''));
    expect(url.origin).toBe(APP_URL);
    expect(url.pathname).toBe('/reset-password');
    expect(url.searchParams.get('token')).toBe('reset-token-abc');
    expect(url.hash).toBe('');
  });

  it('addresses the message to the requested recipient and identifies the sender', async () => {
    const { sendResetPasswordEmail } = await loadMailer(CONFIGURED);

    await sendResetPasswordEmail('someone@example.test', 't');

    expect(sent[0]?.to).toBe('someone@example.test');
    expect(sent[0]?.from).toContain('noreply@dripl.test');
    expect(sent[0]?.subject).toBe('Reset your password');
  });

  it('builds the transport per send, using the configured SMTP service and credentials', async () => {
    const { sendResetPasswordEmail } = await loadMailer(CONFIGURED);

    await sendResetPasswordEmail('someone@example.test', 't');

    expect(transportOptions).toHaveLength(1);
    expect(transportOptions[0]).toMatchObject({
      service: 'gmail',
      auth: { user: 'noreply@dripl.test', pass: 'smtp-secret' },
    });
  });

  it('throws rather than silently succeeding when SMTP_USER is unset', async () => {
    const { sendResetPasswordEmail } = await loadMailer({
      ...CONFIGURED,
      SMTP_USER: '',
    });

    await expect(sendResetPasswordEmail('someone@example.test', 't')).rejects.toThrow(/SMTP_USER/);
    expect(sent).toEqual([]);
  });

  it('throws rather than silently succeeding when SMTP_PASS is unset', async () => {
    const { sendResetPasswordEmail } = await loadMailer({
      ...CONFIGURED,
      SMTP_PASS: '',
    });

    await expect(sendResetPasswordEmail('someone@example.test', 't')).rejects.toThrow(/SMTP_PASS/);
    expect(sent).toEqual([]);
  });

  it('imports cleanly with no SMTP credential configured', async () => {
    const mailer = await loadMailer({ NEXT_PUBLIC_APP_URL: APP_URL });

    expect(typeof mailer.sendResetPasswordEmail).toBe('function');
    expect(sent).toEqual([]);
  });
});

describe('sendVerificationEmail', () => {
  it('sends a verification link that carries the token as a query parameter', async () => {
    const { sendVerificationEmail } = await loadMailer(CONFIGURED);

    await sendVerificationEmail('newcomer@example.test', 'verify-token-xyz');

    expect(sent).toHaveLength(1);
    const url = new URL(hrefOf(sent[0]?.html ?? ''));
    expect(url.origin).toBe(APP_URL);
    expect(url.pathname).toBe('/verify-email');
    expect(url.searchParams.get('token')).toBe('verify-token-xyz');
    expect(url.hash).toBe('');
  });

  it('addresses the message to the requested recipient with its own subject', async () => {
    const { sendVerificationEmail } = await loadMailer(CONFIGURED);

    await sendVerificationEmail('newcomer@example.test', 't');

    expect(sent[0]?.to).toBe('newcomer@example.test');
    expect(sent[0]?.subject).toBe('Verify your Dripl account');
  });

  it('tells an unexpected verification mail that ignoring it is safe', async () => {
    const { sendVerificationEmail } = await loadMailer(CONFIGURED);

    await sendVerificationEmail('newcomer@example.test', 't');

    expect(sent[0]?.html).toContain("If you didn't create an account");
  });

  it('throws rather than silently succeeding when the credential is missing', async () => {
    const { sendVerificationEmail } = await loadMailer({
      ...CONFIGURED,
      SMTP_USER: '',
    });

    await expect(sendVerificationEmail('newcomer@example.test', 't')).rejects.toThrow();
    expect(sent).toEqual([]);
  });
});

describe('the app URL used in both messages', () => {
  it('falls back to localhost when NEXT_PUBLIC_APP_URL is unset', async () => {
    const { sendVerificationEmail } = await loadMailer({
      NEXT_PUBLIC_APP_URL: '',
      SMTP_USER: 'noreply@dripl.test',
      SMTP_PASS: 'smtp-secret',
    });

    await sendVerificationEmail('newcomer@example.test', 't');

    expect(new URL(hrefOf(sent[0]?.html ?? '')).origin).toBe('http://localhost:3000');
  });
});

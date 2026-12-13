import cookieParser from 'cookie-parser';
import express, { type Express, type RequestHandler, type Router } from 'express';
import request from 'supertest';
import { signToken } from '@dripl/utils/auth';
import { authMiddleware } from '../../middlewares/authMiddleware';
import { validateCsrfToken } from '../../middlewares/csrfMiddleware';
import { fakeDb } from './fakePrisma';

export const OWNER_ID = 'user-owner';
export const OUTSIDER_ID = 'user-outsider';

export function seedSessionUser(userId: string, overrides: Record<string, unknown> = {}): void {
  fakeDb().seed('user', {
    id: userId,
    email: `${userId}@example.com`,
    name: userId,
    image: null,
    emailVerified: true,
    tokenVersion: 0,
    ...overrides,
  });
}

export function bearer(userId: string, tokenVersion = 0): string {
  return `Bearer ${signToken(userId, tokenVersion)}`;
}

export function malformedCredentials(): Array<{ label: string; header?: string; cookie?: string }> {
  return [
    { label: 'no credential at all' },
    { label: 'unsigned three-part token', header: 'Bearer aaa.bbb.ccc' },
    { label: 'non-Bearer scheme carrying a token shape', header: 'Basic aaa.bbb.ccc' },
    { label: 'Bearer with no token', header: 'Bearer' },
    { label: 'empty session cookie', cookie: 'dripl-session=' },
  ];
}

const CSRF_TOKEN = 'e'.repeat(64);

export function buildApp(
  mounts: Array<{ path: string; router: Router; public?: boolean; auth?: boolean }>,
  options: { csrf?: boolean; auth?: boolean } = {}
): Express {
  const app: Express = express();
  app.use(express.json({ limit: '5mb' }));
  app.use(express.urlencoded({ extended: true, limit: '5mb' }));
  app.use(cookieParser());
  for (const mount of mounts) {
    const guards: RequestHandler[] = [];
    if (options.csrf !== false) guards.push(validateCsrfToken);
    const wantsAuth = options.auth !== false && !mount.public && mount.auth !== false;
    if (wantsAuth) guards.push(authMiddleware);
    app.use(mount.path, ...guards, mount.router);
  }
  return app;
}

type Pending = ReturnType<ReturnType<typeof request>['get']>;

function withAuth(req: Pending, userId: string): Pending {
  return req.set('Authorization', bearer(userId));
}

export function get(
  app: Express,
  path: string,
  userId?: string,
  headers: Record<string, string> = {}
): Promise<request.Response> {
  const pending = request(app).get(path);
  const signed = userId ? withAuth(pending, userId) : pending;
  const conditional = Object.entries(headers).reduce(
    (req, [name, value]) => req.set(name, value),
    signed
  );
  return conditional;
}

export function post(
  app: Express,
  path: string,
  userId: string,
  body: unknown = {}
): Promise<request.Response> {
  return request(app)
    .post(path)
    .set('Authorization', bearer(userId))
    .set('Cookie', [`csrf-token=${CSRF_TOKEN}`])
    .set('x-csrf-token', CSRF_TOKEN)
    .send(body as object);
}

export function patch(
  app: Express,
  path: string,
  userId: string,
  body: unknown = {}
): Promise<request.Response> {
  return request(app)
    .patch(path)
    .set('Authorization', bearer(userId))
    .set('Cookie', [`csrf-token=${CSRF_TOKEN}`])
    .set('x-csrf-token', CSRF_TOKEN)
    .send(body as object);
}

export function put(
  app: Express,
  path: string,
  userId: string,
  body: unknown = {}
): Promise<request.Response> {
  return request(app)
    .put(path)
    .set('Authorization', bearer(userId))
    .set('Cookie', [`csrf-token=${CSRF_TOKEN}`])
    .set('x-csrf-token', CSRF_TOKEN)
    .send(body as object);
}

export function del(app: Express, path: string, userId: string): Promise<request.Response> {
  return request(app)
    .delete(path)
    .set('Authorization', bearer(userId))
    .set('Cookie', [`csrf-token=${CSRF_TOKEN}`])
    .set('x-csrf-token', CSRF_TOKEN);
}

export function raw(
  method: 'get' | 'post' | 'patch' | 'put' | 'delete',
  app: Express,
  path: string,
  credentials: { header?: string; cookie?: string },
  body: unknown = {}
): Promise<request.Response> {
  const pending = request(app)[method](path);
  if (credentials.header !== undefined) pending.set('Authorization', credentials.header);
  const cookies = [`csrf-token=${CSRF_TOKEN}`];
  if (credentials.cookie !== undefined) cookies.unshift(`dripl-session=${credentials.cookie}`);
  pending.set('Cookie', cookies);
  pending.set('x-csrf-token', CSRF_TOKEN);
  return pending.send(body as object);
}

export const VALID_ELEMENT = {
  id: 'el-1',
  type: 'rectangle',
  x: 0,
  y: 0,
  width: 10,
  height: 10,
} as const;

export { CSRF_TOKEN };

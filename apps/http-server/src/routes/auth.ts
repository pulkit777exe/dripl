import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { sendError } from '../lib/response';
import {
  authMiddleware,
  clearSessionCookie,
  identifySession,
  setSessionCookie,
  signSessionToken,
  type AuthenticatedRequest,
} from '../middlewares/authMiddleware';
import { OAuth2Client } from 'google-auth-library';
import { normalizeOrigin } from '@dripl/utils/origin';
import { BFF_CLIENT_HEADER, verifyBffClient } from '@dripl/utils/bff-client';
import { AuthService } from '../services/authService';
import { getAllowedOrigins } from '../lib/allowedOrigins';
import { logger } from '../logger';

let googleVerifier: { client: OAuth2Client; clientId: string; clientSecret: string } | undefined;

function getGoogleAuth() {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    throw new Error('Google OAuth is not configured (missing GOOGLE_CLIENT_ID/SECRET)');
  }
  if (googleVerifier?.clientId !== clientId || googleVerifier.clientSecret !== clientSecret) {
    googleVerifier = { client: new OAuth2Client(clientId, clientSecret), clientId, clientSecret };
  }
  return googleVerifier;
}

const googleCredentialSchema = z.union([
  z.object({ token: z.string().min(1).max(8192) }),
  z.object({ code: z.string().min(1).max(4096), redirectUri: z.string().max(2048) }),
]);

function isAllowedGoogleCallback(redirectUri: string): boolean {
  return getAllowedOrigins().some(origin => redirectUri === `${origin}/api/auth/google/callback`);
}

async function exchangeGoogleCode(
  code: string,
  redirectUri: string,
  clientId: string,
  clientSecret: string
): Promise<string | null> {
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(8_000),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    }),
  });

  if (!response.ok) {
    logger.warn(
      { event: 'google_token_exchange_failed', status: response.status },
      'Google rejected the code exchange'
    );
    return null;
  }
  const parsed = z
    .object({ id_token: z.string().min(1).max(8192) })
    .safeParse(await response.json());
  return parsed.success ? parsed.data.id_token : null;
}

const emailSchema = z.string().email().max(254);

const registerSchema = z.object({
  email: emailSchema,
  password: z.string().min(8).max(128),
  name: z.string().trim().min(1).max(100).optional(),
});

const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(128),
});

const authRouter: Router = Router();

authRouter.post('/register', async (req, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'INVALID_PAYLOAD',
      message: 'Invalid registration payload',
      statusCode: 400,
      details: parsed.error.flatten(),
    });
    return;
  }

  try {
    await AuthService.register(parsed.data.email, parsed.data.password, parsed.data.name);

    res.status(201).json({
      message: 'Registration successful. Please verify your email to login.',
      pendingVerification: true,
    });
  } catch (error) {
    logger.error({ event: 'register_error', error }, 'Failed to register user');
    sendError(res, 500, 'INTERNAL_ERROR', 'Failed to register user');
  }
});

authRouter.post('/login', async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'INVALID_PAYLOAD',
      message: 'Invalid login payload',
      statusCode: 400,
      details: parsed.error.flatten(),
    });
    return;
  }

  try {
    const result = await AuthService.login(parsed.data.email, parsed.data.password);

    switch (result.type) {
      case 'not_found':
      case 'needs_verification':
      case 'invalid_password':
        sendError(res, 401, 'INVALID_CREDENTIALS', 'Invalid email or password');
        break;
      case 'account_locked':
        sendError(res, 429, 'ACCOUNT_LOCKED', 'Too many failed attempts. Try again later.');
        break;
      case 'success': {
        const token = signSessionToken(result.user!.id, result.sessionTokenVersion!);
        setSessionCookie(res, token);
        res.json({ user: result.user });
        break;
      }
    }
  } catch (error) {
    logger.error({ event: 'login_error', error }, 'Failed to login');
    sendError(res, 500, 'INTERNAL_ERROR', 'Failed to login');
  }
});

authRouter.post('/logout', async (req: Request, res: Response) => {
  clearSessionCookie(res);

  try {
    const caller = await identifySession(req);
    if (caller) await AuthService.revokeAllTokens(caller.userId);
  } catch (error) {
    logger.error({ event: 'logout_revoke_failed', error }, 'Failed to revoke session tokens');
  }

  res.json({ ok: true });
});

authRouter.get('/me', authMiddleware, async (req: AuthenticatedRequest, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  if (!req.userId) {
    sendError(res, 401, 'UNAUTHORIZED', 'Authentication required');
    return;
  }

  try {
    const user = await AuthService.getUser(req.userId);

    if (!user) {
      sendError(res, 404, 'NOT_FOUND', 'User not found');
      return;
    }

    res.json({ user });
  } catch (error) {
    logger.error({ event: 'me_error', error }, 'Failed to load user profile');
    sendError(res, 500, 'INTERNAL_ERROR', 'Failed to load user profile');
  }
});

authRouter.get('/google-config', (_req, res) => {
  // The OAuth client id is public; a short shared cache avoids a cold start
  // just to render the sign-in link.
  res.setHeader('Cache-Control', 'public, max-age=300');
  try {
    const { clientId } = getGoogleAuth();
    res.json({ clientId });
  } catch {
    sendError(res, 503, 'GOOGLE_NOT_CONFIGURED', 'Google sign-in is unavailable');
  }
});

authRouter.post('/google', async (req, res) => {
  const bffSecret = process.env.BFF_CLIENT_SECRET;
  if (bffSecret) {
    const signed = req.get(BFF_CLIENT_HEADER);
    if (!verifyBffClient(signed, bffSecret)) {
      sendError(res, 403, 'FORBIDDEN_ORIGIN', 'Request origin is not allowed');
      return;
    }
  } else {
    const rawOrigin = req.headers.origin;
    if (rawOrigin !== undefined) {
      const origin = normalizeOrigin(rawOrigin);
      if (origin === null || !getAllowedOrigins().includes(origin)) {
        sendError(res, 403, 'FORBIDDEN_ORIGIN', 'Request origin is not allowed');
        return;
      }
    }
  }

  const parsed = googleCredentialSchema.safeParse(req.body);
  if (!parsed.success) {
    sendError(res, 400, 'TOKEN_REQUIRED', 'No token provided');
    return;
  }
  const credential = parsed.data;
  if ('code' in credential && !isAllowedGoogleCallback(credential.redirectUri)) {
    sendError(res, 400, 'INVALID_GOOGLE_CALLBACK', 'Invalid Google callback URL');
    return;
  }

  let google: ReturnType<typeof getGoogleAuth>;
  try {
    google = getGoogleAuth();
  } catch (error) {
    logger.error({ event: 'google_oauth_not_configured', error }, 'Google sign-in is unavailable');
    const isCode = 'code' in credential;
    sendError(
      res,
      isCode ? 503 : 401,
      isCode ? 'GOOGLE_NOT_CONFIGURED' : 'INVALID_GOOGLE_TOKEN',
      isCode ? 'Google sign-in is unavailable' : 'Invalid Google token'
    );
    return;
  }

  let token: string | null;
  if ('token' in credential) {
    token = credential.token;
  } else {
    try {
      token = await exchangeGoogleCode(
        credential.code,
        credential.redirectUri,
        google.clientId,
        google.clientSecret
      );
    } catch (error) {
      logger.warn(
        {
          event: 'google_token_exchange_unavailable',
          errorType: error instanceof Error ? error.name : undefined,
        },
        'Google token exchange was unavailable'
      );
      sendError(res, 502, 'GOOGLE_UNAVAILABLE', 'Google sign-in is temporarily unavailable');
      return;
    }
    if (!token) {
      sendError(res, 401, 'GOOGLE_TOKEN_EXCHANGE_FAILED', 'Google sign-in could not be completed');
      return;
    }
  }

  try {
    const ticket = await google.client.verifyIdToken({
      idToken: token,
      audience: google.clientId,
    });
    const payload = ticket.getPayload();
    if (!payload || !payload.email) {
      sendError(res, 400, 'INVALID_GOOGLE_TOKEN', 'Invalid Google token');
      return;
    }

    const user = await AuthService.googleAuth(
      payload.email,
      payload.name ?? null,
      payload.picture ?? null
    );

    const sessionToken = signSessionToken(user.id, user.tokenVersion);
    setSessionCookie(res, sessionToken);

    res.json({
      user: { id: user.id, email: user.email, name: user.name, image: user.image },
    });
  } catch (error) {
    logger.error({ event: 'google_auth_error', error }, 'Failed to authenticate with Google');
    sendError(res, 401, 'INVALID_GOOGLE_TOKEN', 'Invalid Google token');
  }
});

const forgotPasswordSchema = z.object({
  email: emailSchema,
});

authRouter.post('/forgot-password', async (req, res) => {
  const parsed = forgotPasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    sendError(res, 400, 'EMAIL_REQUIRED', 'Valid email is required');
    return;
  }

  try {
    await AuthService.forgotPassword(parsed.data.email);
    res.json({ ok: true });
  } catch (error) {
    logger.error({ event: 'forgot_password_error', error }, 'Failed to process forgot password');
    sendError(res, 500, 'INTERNAL_ERROR', 'Failed to process request');
  }
});

const newPasswordSchema = z
  .string()
  .min(1)
  .max(128)
  .refine(password => password.length >= 8, { message: 'must be at least 8 characters' });

function isPresenceFailure(issue: z.core.$ZodIssue): boolean {
  return issue.code === 'invalid_type' || (issue.code === 'too_small' && issue.minimum === 1);
}

const resetPasswordSchema = z.object({
  token: z.string().min(1).max(512),
  password: newPasswordSchema,
});

function sendResetPasswordError(res: Response, issues: readonly z.core.$ZodIssue[]): void {
  if (issues.some(isPresenceFailure)) {
    sendError(res, 400, 'PASSWORDS_REQUIRED', 'Token and password are required');
    return;
  }
  if (issues.some(issue => issue.path[0] === 'token' && issue.code === 'too_big')) {
    sendError(res, 400, 'INVALID_PAYLOAD', 'Invalid or expired reset token');
    return;
  }
  if (issues.some(issue => issue.path[0] === 'password' && issue.code === 'custom')) {
    sendError(res, 400, 'VALIDATION_ERROR', 'New password must be at least 8 characters');
    return;
  }
  sendError(res, 400, 'VALIDATION_ERROR', 'New password must be at most 128 characters');
}

authRouter.post('/reset-password', async (req, res) => {
  const parsed = resetPasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    sendResetPasswordError(res, parsed.error.issues);
    return;
  }
  const { token, password } = parsed.data;

  try {
    const success = await AuthService.resetPassword(token, password);
    if (!success) {
      sendError(res, 400, 'INVALID_PAYLOAD', 'Invalid or expired reset token');
      return;
    }
    res.json({ ok: true });
  } catch (error) {
    logger.error({ event: 'reset_password_error', error }, 'Failed to reset password');
    sendError(res, 500, 'INTERNAL_ERROR', 'Failed to reset password');
  }
});

const verifyEmailSchema = z.object({
  token: z.string().min(1).max(512),
});

authRouter.post('/verify-email', async (req, res) => {
  const parsed = verifyEmailSchema.safeParse(req.body);
  if (!parsed.success) {
    const overlong = parsed.error.issues.some(issue => issue.code === 'too_big');
    if (overlong) {
      sendError(res, 400, 'INVALID_PAYLOAD', 'Invalid or expired verification token');
      return;
    }
    sendError(res, 400, 'VERIFICATION_TOKEN_REQUIRED', 'Verification token is required');
    return;
  }
  const { token } = parsed.data;

  try {
    const success = await AuthService.verifyEmail(token);
    if (!success) {
      sendError(res, 400, 'INVALID_PAYLOAD', 'Invalid or expired verification token');
      return;
    }
    res.json({ message: 'Email verified successfully. You can now log in.' });
  } catch (error) {
    logger.error({ event: 'verify_email_error', error }, 'Failed to verify email');
    sendError(res, 500, 'INTERNAL_ERROR', 'Failed to verify email');
  }
});

const resendVerificationSchema = z.object({
  email: emailSchema,
});

authRouter.post('/resend-verification', async (req, res) => {
  const parsed = resendVerificationSchema.safeParse(req.body);
  if (!parsed.success) {
    sendError(res, 400, 'EMAIL_REQUIRED', 'Valid email is required');
    return;
  }

  try {
    await AuthService.resendVerification(parsed.data.email);
    res.json({ ok: true });
  } catch (error) {
    logger.error(
      { event: 'resend_verification_error', error },
      'Failed to resend verification email'
    );
    sendError(res, 500, 'INTERNAL_ERROR', 'Failed to resend verification email');
  }
});

const profileSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  image: z.string().max(2_000_000).nullable().optional(),
});

authRouter.put('/profile', authMiddleware, async (req: AuthenticatedRequest, res) => {
  if (!req.userId) {
    sendError(res, 401, 'UNAUTHORIZED', 'Authentication required');
    return;
  }

  const parsed = profileSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    sendError(res, 400, 'INVALID_PAYLOAD', 'Invalid profile payload');
    return;
  }
  const { name, image } = parsed.data;

  try {
    const user = await AuthService.updateProfile(req.userId, { name, image });
    res.json({ user });
  } catch (error) {
    logger.error({ event: 'update_profile_error', error }, 'Failed to update profile');
    sendError(res, 500, 'INTERNAL_ERROR', 'Failed to update profile');
  }
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(1024),
  newPassword: newPasswordSchema,
});

function sendChangePasswordError(res: Response, issues: readonly z.core.$ZodIssue[]): void {
  if (issues.some(isPresenceFailure)) {
    sendError(res, 400, 'PASSWORDS_REQUIRED', 'Current and new password are required');
    return;
  }
  if (issues.some(issue => issue.path[0] === 'newPassword' && issue.code === 'custom')) {
    sendError(res, 400, 'VALIDATION_ERROR', 'New password must be at least 8 characters');
    return;
  }
  if (issues.some(issue => issue.path[0] === 'newPassword' && issue.code === 'too_big')) {
    sendError(res, 400, 'VALIDATION_ERROR', 'New password must be at most 128 characters');
    return;
  }
  sendError(res, 400, 'INVALID_PAYLOAD', 'Cannot change password for this account');
}

authRouter.post('/change-password', authMiddleware, async (req: AuthenticatedRequest, res) => {
  if (!req.userId) {
    sendError(res, 401, 'UNAUTHORIZED', 'Authentication required');
    return;
  }

  const parsed = changePasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    sendChangePasswordError(res, parsed.error.issues);
    return;
  }
  const { currentPassword, newPassword } = parsed.data;

  try {
    const success = await AuthService.changePassword(req.userId, currentPassword, newPassword);
    if (!success) {
      sendError(res, 400, 'INVALID_PAYLOAD', 'Cannot change password for this account');
      return;
    }
    res.json({ ok: true });
  } catch (error) {
    logger.error({ event: 'change_password_error', error }, 'Failed to change password');
    sendError(res, 500, 'INTERNAL_ERROR', 'Failed to change password');
  }
});

export { authRouter };

export {
  createInternalRouter,
  issueTicket,
  issueWsTicket,
  wsTicketRouter,
  wsTicketStore,
} from './wsTickets';
export type { WsTicketPrincipal } from './wsTickets';

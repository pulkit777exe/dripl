import bcrypt from 'bcryptjs';
import { randomUUID } from 'node:crypto';
import { db, revokeIssuedTokens } from '@dripl/db';
import { sendResetPasswordEmail, sendVerificationEmail } from '../lib/mailer';
import { hashToken } from '../lib/tokenHash';
import { logger } from '../logger';

const VERIFICATION_TOKEN_TTL_MS = 1000 * 60 * 60 * 24;
const RESET_TOKEN_TTL_MS = 1000 * 60 * 60;
const MAX_LOGIN_ATTEMPTS = 5;
const LOCKOUT_DURATION_MS = 1000 * 60 * 15;

const loginAttempts = new Map<string, { attempts: number; lockedUntil: number }>();
const MAX_LOGIN_ATTEMPT_ENTRIES = 10_000;

const DUMMY_PASSWORD_HASH = '$2b$10$J69JbDJc6HQimyCZbbS9i.sExCpD9xN1X/lRLcPyjl1q0CY9UKD3y';

async function comparePassword(password: string, hash: string | null): Promise<boolean> {
  try {
    return await bcrypt.compare(password, hash ?? DUMMY_PASSWORD_HASH);
  } catch {
    return false;
  }
}

function sendInBackground(event: string, send: () => Promise<unknown>): void {
  void Promise.resolve()
    .then(send)
    .catch(error => logger.error({ event, error }, 'Failed to send email'));
}

export interface RegisterResult {
  type: 'email_already_registered' | 'pending_verification' | 'verification_sent' | 'registered';
  message?: string;
}

export interface LoginResult {
  type: 'not_found' | 'needs_verification' | 'invalid_password' | 'account_locked' | 'success';
  user?: { id: string; email: string; name: string | null; image: string | null };
  sessionTokenVersion?: number;
}

export class AuthService {
  static async register(email: string, password: string, name?: string): Promise<RegisterResult> {
    const existing = await db.user.findUnique({
      where: { email },
      select: { id: true, emailVerified: true },
    });

    if (existing) {
      if (existing.emailVerified) {
        return { type: 'email_already_registered' };
      }

      const existingToken = await db.emailVerificationToken.findFirst({
        where: { email },
      });

      if (existingToken && existingToken.expiresAt > new Date()) {
        return {
          type: 'pending_verification',
          message: 'Verification email already sent. Please check your inbox.',
        };
      }

      await db.emailVerificationToken.deleteMany({ where: { email } });
      const verifyToken = randomUUID();
      const expiresAt = new Date(Date.now() + VERIFICATION_TOKEN_TTL_MS);

      await db.emailVerificationToken.create({
        data: { token: hashToken(verifyToken), email, expiresAt },
      });

      sendInBackground('verification_email_failed', () =>
        sendVerificationEmail(email, verifyToken)
      );
      return {
        type: 'verification_sent',
        message: 'Verification email sent. Please check your inbox.',
      };
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    await db.user.create({
      data: {
        id: randomUUID(),
        email,
        name: name ?? null,
        password: hashedPassword,
        emailVerified: false,
      },
      select: { id: true },
    });

    const verifyToken = randomUUID();
    const expiresAt = new Date(Date.now() + VERIFICATION_TOKEN_TTL_MS);

    await db.emailVerificationToken.create({
      data: { token: hashToken(verifyToken), email, expiresAt },
    });

    sendInBackground('verification_email_failed', () => sendVerificationEmail(email, verifyToken));
    return { type: 'registered' };
  }

  static async login(email: string, password: string): Promise<LoginResult> {
    if ((loginAttempts.get(email)?.lockedUntil ?? 0) > Date.now()) {
      return { type: 'account_locked' };
    }

    const user = await db.user.findUnique({ where: { email } });

    const isValid = await comparePassword(password, user?.password ?? null);

    if (!user) {
      return { type: 'not_found' };
    }

    if (!user.emailVerified) {
      return { type: 'needs_verification' };
    }

    if (!user.password) {
      return { type: 'invalid_password' };
    }

    if (!isValid) {
      const prev = loginAttempts.get(email);
      const now = Date.now();
      if (prev && prev.lockedUntil > now) return { type: 'account_locked' };

      const attempts = (prev?.attempts ?? 0) + 1;
      const locked = attempts >= MAX_LOGIN_ATTEMPTS;
      loginAttempts.delete(email);
      loginAttempts.set(email, {
        attempts: locked ? 0 : attempts,
        lockedUntil: locked ? now + LOCKOUT_DURATION_MS : 0,
      });
      if (loginAttempts.size > MAX_LOGIN_ATTEMPT_ENTRIES) {
        const oldest = loginAttempts.keys().next().value;
        if (oldest !== undefined) loginAttempts.delete(oldest);
      }
      return { type: 'invalid_password' };
    }

    loginAttempts.delete(email);
    return {
      type: 'success',
      user: { id: user.id, email: user.email, name: user.name, image: user.image },
      sessionTokenVersion: user.tokenVersion,
    };
  }

  static async googleAuth(email: string, name: string | null, image: string | null) {
    let user = await db.user.findUnique({ where: { email } });

    if (!user) {
      user = await db.user.create({
        data: {
          id: randomUUID(),
          email,
          name: name ?? null,
          image: image ?? null,
        },
      });
    } else {
      const updateData: { name?: string; image?: string } = {};
      if (name && !user.name) updateData.name = name;
      if (image && user.image !== image) updateData.image = image;
      if (Object.keys(updateData).length > 0) {
        user = await db.user.update({
          where: { id: user.id },
          data: updateData,
        });
      }
    }

    return {
      id: user.id,
      email: user.email,
      name: user.name,
      image: user.image,
      tokenVersion: user.tokenVersion,
    };
  }

  static async getUser(userId: string) {
    return db.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, name: true, image: true },
    });
  }

  static async forgotPassword(email: string): Promise<void> {
    const user = await db.user.findUnique({ where: { email } });
    if (!user) return;

    await db.passwordResetToken.deleteMany({ where: { email } });

    const resetToken = randomUUID();
    const expiresAt = new Date(Date.now() + RESET_TOKEN_TTL_MS);

    await db.passwordResetToken.create({
      data: { token: hashToken(resetToken), email, expiresAt },
    });

    sendInBackground('reset_password_email_failed', () =>
      sendResetPasswordEmail(email, resetToken)
    );
  }

  static async resetPassword(token: string, newPassword: string): Promise<boolean> {
    const resetEntry = await db.passwordResetToken.findUnique({
      where: { token: hashToken(token) },
    });

    if (!resetEntry || resetEntry.expiresAt < new Date()) {
      return false;
    }

    const account = await db.user.findUnique({
      where: { email: resetEntry.email },
      select: { id: true },
    });

    if (!account) {
      return false;
    }

    const hashedPassword = await bcrypt.hash(newPassword, 10);

    try {
      await db.$transaction([
        db.user.update({
          where: { id: account.id },
          data: { password: hashedPassword, tokenVersion: { increment: 1 } },
        }),
        db.passwordResetToken.delete({ where: { id: resetEntry.id } }),
      ]);
    } catch (error) {
      if ((error as { code?: string }).code === 'P2025') return false;
      throw error;
    }

    loginAttempts.delete(resetEntry.email);

    return true;
  }

  static async verifyEmail(token: string): Promise<boolean> {
    const verification = await db.emailVerificationToken.findUnique({
      where: { token: hashToken(token) },
    });

    if (!verification || verification.expiresAt < new Date()) {
      return false;
    }

    try {
      await db.$transaction([
        db.user.update({
          where: { email: verification.email },
          data: { emailVerified: true },
        }),
        db.emailVerificationToken.delete({ where: { id: verification.id } }),
      ]);
    } catch (error) {
      if ((error as { code?: string }).code === 'P2025') return false;
      throw error;
    }

    return true;
  }

  static async resendVerification(email: string): Promise<boolean> {
    const user = await db.user.findUnique({
      where: { email },
      select: { id: true, emailVerified: true },
    });

    if (!user) return true;
    if (user.emailVerified) return false;

    await db.emailVerificationToken.deleteMany({ where: { email } });

    const verifyToken = randomUUID();
    const expiresAt = new Date(Date.now() + VERIFICATION_TOKEN_TTL_MS);

    await db.emailVerificationToken.create({
      data: { token: hashToken(verifyToken), email, expiresAt },
    });

    sendInBackground('verification_email_failed', () => sendVerificationEmail(email, verifyToken));
    return true;
  }

  static async updateProfile(userId: string, data: { name?: string; image?: string | null }) {
    return db.user.update({
      where: { id: userId },
      data: {
        ...(data.name !== undefined && { name: data.name }),
        ...(data.image !== undefined && { image: data.image }),
      },
      select: { id: true, email: true, name: true, image: true },
    });
  }

  static async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string
  ): Promise<boolean> {
    const user = await db.user.findUnique({ where: { id: userId } });

    if (!user || !user.password) return false;

    const isValid = await bcrypt.compare(currentPassword, user.password);
    if (!isValid) return false;

    const hashedPassword = await bcrypt.hash(newPassword, 10);
    await db.user.update({
      where: { id: userId },
      data: { password: hashedPassword, tokenVersion: { increment: 1 } },
    });

    return true;
  }

  static async revokeAllTokens(userId: string): Promise<number | null> {
    const existing = await db.user.findUnique({
      where: { id: userId },
      select: { id: true },
    });
    if (!existing) return null;
    return revokeIssuedTokens(userId);
  }
}

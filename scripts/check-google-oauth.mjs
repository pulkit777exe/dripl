#!/usr/bin/env node
/* eslint-disable no-console -- this is a CLI preflight whose printed report is its output */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function loadDotEnv(path) {
  const out = {};
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    return out;
  }
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\r$/, '').trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

const fileEnv = loadDotEnv(resolve(repoRoot, '.env'));
const env = key => process.env[key] ?? fileEnv[key];

const problems = [];
const notes = [];

const clientId = env('GOOGLE_CLIENT_ID');
const clientSecret = env('GOOGLE_CLIENT_SECRET');
const appUrl = (env('NEXT_PUBLIC_APP_URL') || 'http://localhost:3000').replace(/\/$/, '');
const callbackPath = '/api/auth/google/callback';
const redirectUri = `${appUrl}${callbackPath}`;

function decodeAuthError(location) {
  try {
    const encoded = new URL(location).searchParams.get('authError');
    if (!encoded) return null;
    const normalized = encoded.replaceAll(' ', '+').replaceAll('-', '+').replaceAll('_', '/');
    return Buffer.from(normalized, 'base64').toString('utf8');
  } catch {
    return null;
  }
}

async function probeRedirectRegistration() {
  const authorize = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  authorize.searchParams.set('client_id', clientId);
  authorize.searchParams.set('redirect_uri', redirectUri);
  authorize.searchParams.set('response_type', 'code');
  authorize.searchParams.set('scope', 'openid email profile');
  authorize.searchParams.set('state', 'preflight');

  try {
    const response = await fetch(authorize, { redirect: 'manual' });
    if (response.status === 200) {
      return { verdict: 'PASS', detail: 'Google accepted the authorize request for this URI' };
    }

    const location = response.headers.get('location');
    if (!location) {
      return {
        verdict: 'UNKNOWN',
        detail: `Google answered ${response.status} without a redirect`,
      };
    }

    const target = new URL(location);
    if (target.pathname.includes('/signin/oauth/error')) {
      const authError = decodeAuthError(location);
      if (authError?.includes('redirect_uri_mismatch')) {
        return {
          verdict: 'FAIL',
          detail:
            `Google has no ${redirectUri} registered for this client ` +
            '("redirect_uri_mismatch"). The id/secret pair can still be valid, ' +
            'but sign-in will fail until this exact URI is added in the Google console.',
        };
      }
      return {
        verdict: 'UNKNOWN',
        detail: 'Google rejected the authorize request for a reason this check does not classify',
      };
    }

    return { verdict: 'PASS', detail: 'Google accepted the authorize request for this URI' };
  } catch (error) {
    return {
      verdict: 'UNKNOWN',
      detail: `could not reach the Google authorize endpoint: ${error.message}`,
    };
  }
}

if (!clientId) problems.push('GOOGLE_CLIENT_ID is not set');
if (!clientSecret) problems.push('GOOGLE_CLIENT_SECRET is not set');

if (clientId && !/^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/.test(clientId)) {
  problems.push(
    'GOOGLE_CLIENT_ID does not look like a Google OAuth client id ' +
      '(expected <number>-<hash>.apps.googleusercontent.com). ' +
      'A client secret pasted here by mistake is a common cause.'
  );
}
if (clientSecret && !/^GOCSPX-/.test(clientSecret)) {
  problems.push(
    'GOOGLE_CLIENT_SECRET does not start with the GOCSPX- prefix that current ' +
      'Google client secrets use. Confirm the value is the secret, not the id.'
  );
}

try {
  const configSrc = readFileSync(
    resolve(repoRoot, 'apps/dripl-app/app/api/auth/google/google-config.ts'),
    'utf8'
  );
  const authorize = readFileSync(
    resolve(repoRoot, 'apps/dripl-app/app/api/auth/google/route.ts'),
    'utf8'
  );
  const callback = readFileSync(
    resolve(repoRoot, 'apps/dripl-app/app/api/auth/google/callback/route.ts'),
    'utf8'
  );
  const usesSharedConfig = src => src.includes('google-config');
  if (!configSrc.includes('process.env.NEXT_PUBLIC_APP_URL')) {
    problems.push('google-config.ts no longer derives the URL from NEXT_PUBLIC_APP_URL');
  } else if (!usesSharedConfig(authorize) || !usesSharedConfig(callback)) {
    problems.push('The authorize/callback routes no longer share one config module');
  } else {
    notes.push(`authorize and callback share google-config.ts, derived from NEXT_PUBLIC_APP_URL`);
  }
} catch {
  notes.push('could not read the OAuth routes to compare their redirect URI source');
}

if (!/^https?:\/\//.test(appUrl)) {
  problems.push(`NEXT_PUBLIC_APP_URL is not an absolute http(s) URL (got "${appUrl}")`);
}

notes.push(`redirect URI in use: ${redirectUri}`);
notes.push(`register exactly that string in the Google console's Authorized redirect URIs`);

let credentialVerdict = 'SKIPPED';
if (clientId && clientSecret) {
  try {
    const response = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code: 'preflight-dummy-code',
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }),
    });
    const parsed = JSON.parse(await response.text());
    if (parsed.error === 'invalid_client') {
      credentialVerdict = 'FAIL';
      problems.push(
        'Google rejects the client id/secret pair ("invalid_client"). The secret is ' +
          'rotated, deleted, or belongs to a different OAuth client than the id. ' +
          'Copy the id and secret together from the same console entry.'
      );
    } else if (parsed.error === 'invalid_grant') {
      credentialVerdict = 'PASS';
      notes.push('Google accepted the credential pair; only the dummy code was rejected');
    } else if (parsed.error === 'redirect_uri_mismatch') {
      credentialVerdict = 'FAIL';
      problems.push(
        `Google has no ${redirectUri} registered for this client ` +
          '("redirect_uri_mismatch"). The id/secret pair itself is fine.'
      );
    } else {
      credentialVerdict = 'UNKNOWN';
      notes.push(`Google replied "${parsed.error}", which this check does not classify`);
    }
  } catch (error) {
    credentialVerdict = 'UNKNOWN';
    notes.push(`could not reach the Google token endpoint: ${error.message}`);
  }
}

let redirectVerdict = 'SKIPPED';
if (clientId) {
  const probe = await probeRedirectRegistration();
  redirectVerdict = probe.verdict;
  if (probe.verdict === 'FAIL') {
    problems.push(probe.detail);
  } else {
    notes.push(probe.detail);
  }
}

if (clientId && appUrl) {
  try {
    const statusUrl = `${appUrl}/api/auth/google/status`;
    const response = await fetch(statusUrl);
    if (response.ok) {
      const status = await response.json();
      const expectedPrefix = clientId.slice(0, 12);
      if (
        status.configured &&
        status.clientIdPrefix === expectedPrefix &&
        status.redirectUri === redirectUri
      ) {
        notes.push('running server reports the same client ID prefix and redirect URI as .env');
      } else {
        problems.push(
          'the running server disagrees with .env ' +
            `(server prefix "${status.clientIdPrefix}", uri "${status.redirectUri}"). ` +
            'Restart the dev server (and http-server) so the new values load.'
        );
      }
    } else {
      notes.push('status endpoint not reachable; start the dev server to compare running config');
    }
  } catch {
    notes.push('status endpoint not reachable; start the dev server to compare running config');
  }
}

for (const note of notes) console.log(`  - ${note}`);

if (problems.length > 0) {
  console.error('\nFAIL');
  for (const problem of problems) console.error(`  x ${problem}`);
  process.exit(1);
}

console.log(`\nPASS (credential pair ${credentialVerdict}, redirect URI ${redirectVerdict})`);
console.log('Sign-in still needs a browser to confirm consent and session issuance.');

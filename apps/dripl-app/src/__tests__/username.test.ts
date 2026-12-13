import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { generateRandomUsername, getOrCreateCollaboratorName } from '@/utils/username';

const USERNAME_KEY = 'dripl_username';
const LEGACY_KEY = 'dripl-collab';
const CLIENT_ID_KEY = 'dripl_client_id';

const MINTED_NAME = /^[A-Z][a-z]+ [A-Z][a-z]+$/;

function stored(key: string): string | null {
  return localStorage.getItem(key);
}

function legacyUsername(): unknown {
  const raw = stored(LEGACY_KEY);
  if (raw === null) return undefined;
  const parsed: unknown = JSON.parse(raw);
  return typeof parsed === 'object' && parsed !== null
    ? (parsed as { username?: unknown }).username
    : undefined;
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('a name that was already chosen', () => {
  it('returns the stored name instead of minting over it', () => {
    localStorage.setItem(USERNAME_KEY, 'Ada Lovelace');

    expect(getOrCreateCollaboratorName()).toBe('Ada Lovelace');
    expect(stored(LEGACY_KEY)).toBeNull();
  });

  it('trims a stored name that carries padding', () => {
    localStorage.setItem(USERNAME_KEY, '  Ada Lovelace  ');

    const name = getOrCreateCollaboratorName();

    expect(name).toBe('Ada Lovelace');
    expect(name).not.toMatch(/^\s|\s$/);
  });

  it('ignores a whitespace-only stored name and mints a real one', () => {
    localStorage.setItem(USERNAME_KEY, '   \t  ');

    const name = getOrCreateCollaboratorName();

    expect(name).not.toBe('');
    expect(name.trim()).toBe(name);
    expect(name).toMatch(MINTED_NAME);
    expect(stored(USERNAME_KEY)).toBe(name);
  });

  it('prefers the current key over the legacy one', () => {
    localStorage.setItem(LEGACY_KEY, JSON.stringify({ username: 'Old Name' }));
    localStorage.setItem(USERNAME_KEY, 'New Name');

    expect(getOrCreateCollaboratorName()).toBe('New Name');
  });
});

describe('the legacy dripl-collab key', () => {
  it('migrates a legacy name into the current key', () => {
    localStorage.setItem(LEGACY_KEY, JSON.stringify({ username: '  Legacy Ada  ' }));

    expect(getOrCreateCollaboratorName()).toBe('Legacy Ada');
    expect(stored(USERNAME_KEY)).toBe('Legacy Ada');
  });

  it('writes the trimmed value on migration, not the padded one', () => {
    localStorage.setItem(LEGACY_KEY, JSON.stringify({ username: '\tLegacy Ada\n' }));

    getOrCreateCollaboratorName();

    expect(stored(USERNAME_KEY)).toBe('Legacy Ada');
  });

  it('falls back to a minted name when the legacy value is not JSON', () => {
    localStorage.setItem(LEGACY_KEY, '{"username": "Ada');

    let name: string | null = null;
    expect(() => {
      name = getOrCreateCollaboratorName();
    }).not.toThrow();

    expect(name).toMatch(MINTED_NAME);
    expect(stored(USERNAME_KEY)).toBe(name);
  });

  it.each([
    ['no username key', '{}'],
    ['a null username', '{"username":null}'],
    ['a whitespace username', '{"username":"   "}'],
    ['a numeric username', '{"username":7}'],
    ['a bare JSON string', '"Ada"'],
    ['a JSON number', '42'],
    ['JSON null', 'null'],
  ])('mints a real name when the legacy payload has %s', (_label, raw) => {
    localStorage.setItem(LEGACY_KEY, raw);

    const name = getOrCreateCollaboratorName();

    expect(name).toMatch(MINTED_NAME);
    expect(stored(USERNAME_KEY)).toBe(name);
  });

  it('writes the minted name back to both keys', () => {
    const name = getOrCreateCollaboratorName();

    expect(name).toMatch(MINTED_NAME);
    expect(stored(USERNAME_KEY)).toBe(name);
    expect(legacyUsername()).toBe(name);
  });
});

describe('the generated name', () => {
  it('is stable for a given client id', () => {
    localStorage.setItem(CLIENT_ID_KEY, 'dripl-fixed-client-id');

    const first = generateRandomUsername();
    const second = generateRandomUsername();

    expect(first).toMatch(MINTED_NAME);
    expect(second).toBe(first);
  });

  it('is the same after the module is re-evaluated', async () => {
    localStorage.setItem(CLIENT_ID_KEY, 'dripl-fixed-client-id');
    const before = generateRandomUsername();

    vi.resetModules();
    const reimported = await import('@/utils/username');

    expect(reimported.generateRandomUsername()).toBe(before);
  });

  it('mints and persists a client id when the browser has none', () => {
    expect(stored(CLIENT_ID_KEY)).toBeNull();

    getOrCreateCollaboratorName();

    const id = stored(CLIENT_ID_KEY);
    expect(id).not.toBeNull();
    expect(id).toMatch(/^dripl-/);
  });

  it('keeps an existing client id rather than replacing it', () => {
    localStorage.setItem(CLIENT_ID_KEY, 'dripl-keep-me');

    generateRandomUsername();

    expect(stored(CLIENT_ID_KEY)).toBe('dripl-keep-me');
  });

  it('reads back the name it just minted', () => {
    const first = getOrCreateCollaboratorName();
    const second = getOrCreateCollaboratorName();

    expect(second).toBe(first);
  });
});

describe('without a browser', () => {
  it('answers Anonymous when there is no window', () => {
    vi.stubGlobal('window', undefined);

    expect(getOrCreateCollaboratorName()).toBe('Anonymous');
  });

  it('still mints a stable name when there is no window', () => {
    vi.stubGlobal('window', undefined);

    const first = generateRandomUsername();

    expect(first).toMatch(MINTED_NAME);
    expect(generateRandomUsername()).toBe(first);
  });
});

describe('LABELLED — storage that is refused', () => {
  it('LABELLED propagates a SecurityError when reading localStorage is denied', () => {
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new DOMException('storage is denied', 'SecurityError');
    });

    expect(() => getOrCreateCollaboratorName()).toThrow(DOMException);
  });

  it('LABELLED propagates a QuotaExceededError when persisting the name fails', () => {
    const realSetItem = Storage.prototype.setItem;
    expect(typeof realSetItem).toBe('function');
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('quota exceeded', 'QuotaExceededError');
    });

    expect(() => getOrCreateCollaboratorName()).toThrow(DOMException);
  });
});

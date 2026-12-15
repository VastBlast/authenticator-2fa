import type { StoredVault } from './types';

const VAULT_KEY = 'vastblast.2fa-authenticator.vault';
const VAULT_SESSION_KEY = 'vastblast.2fa-authenticator.session-key';
/** The background forgets an expired session key when this alarm fires. */
export const VAULT_AUTO_LOCK_ALARM = 'vastblast.2fa-authenticator.auto-lock';

export interface VaultSessionKey {
  fingerprint: string;
  key: JsonWebKey;
  savedAt: string;
  /** Idle time before the key is forgotten. Without it, the key lasts until the browser closes. */
  autoLockMs?: number;
  /** When the unlocked vault was last used, in epoch milliseconds. */
  lastUsedAt?: number;
}

export async function loadStoredVault(): Promise<StoredVault | null> {
  const stored = await readStorage<Record<string, StoredVault | undefined>>(VAULT_KEY);
  return stored[VAULT_KEY] ?? null;
}

export async function saveStoredVault(vault: StoredVault): Promise<void> {
  await writeStorage(getChromeStorage(), { [VAULT_KEY]: vault });
}

export async function clearStoredVault(): Promise<void> {
  await removeStorageValue('local', VAULT_KEY);
}

/** The unlocked vault key, unless it belongs to another vault or has auto-locked. */
export async function loadVaultSessionKey(fingerprint: string): Promise<JsonWebKey | null> {
  const session = await readVaultSession();
  return session?.fingerprint === fingerprint ? session.key : null;
}

export async function saveVaultSessionKey(fingerprint: string, key: JsonWebKey, autoLockMs = 0): Promise<void> {
  const now = Date.now();
  await writeVaultSession({
    fingerprint,
    key,
    savedAt: new Date(now).toISOString(),
    ...(autoLockMs > 0 ? { autoLockMs, lastUsedAt: now } : {})
  });
}

/** Restarts the auto-lock countdown, unless the key has already expired. */
export async function touchVaultSessionKey(): Promise<void> {
  const session = await readVaultSession();
  if (session?.autoLockMs) {
    await writeVaultSession({ ...session, lastUsedAt: Date.now() });
  }
}

/** Forgets the session key once it has gone unused for its auto-lock time. */
export async function expireVaultSessionKey(): Promise<void> {
  await readVaultSession();
}

export async function clearVaultSessionKey(): Promise<void> {
  await removeStorageValue('session', VAULT_SESSION_KEY);
  updateAutoLockAlarm(undefined);
}

async function readVaultSession(): Promise<VaultSessionKey | null> {
  const stored = await readSessionStorage<Record<string, VaultSessionKey | undefined>>(VAULT_SESSION_KEY);
  const session = stored[VAULT_SESSION_KEY] ?? null;
  if (session && isAutoLocked(session, Date.now())) {
    // Removing the key also locks every open extension page.
    await clearVaultSessionKey();
    return null;
  }
  return session;
}

function isAutoLocked(session: VaultSessionKey, now: number): boolean {
  if (!session.autoLockMs) return false;
  // A missing time, or a clock moved back past the timeout, counts as expired.
  return !(Math.abs(now - (session.lastUsedAt ?? Number.NaN)) < session.autoLockMs);
}

async function writeVaultSession(session: VaultSessionKey): Promise<void> {
  await writeSessionStorage({ [VAULT_SESSION_KEY]: session });
  updateAutoLockAlarm(session);
}

/** Wakes the background to forget the key on time, even with no extension page open. */
function updateAutoLockAlarm(session: VaultSessionKey | undefined): void {
  const alarms = typeof chrome !== 'undefined' ? chrome.alarms : undefined;
  if (!alarms) return;
  // Not every browser returns a promise here. If scheduling fails, the vault
  // still locks the next time anything reads the key.
  const scheduled = session?.autoLockMs && session.lastUsedAt !== undefined
    ? alarms.create(VAULT_AUTO_LOCK_ALARM, { when: session.lastUsedAt + session.autoLockMs })
    : alarms.clear(VAULT_AUTO_LOCK_ALARM);
  void Promise.resolve(scheduled).catch(() => undefined);
}

async function readStorage<T extends Record<string, unknown>>(key: string): Promise<T> {
  const storage = getChromeStorage();
  if (storage) {
    return new Promise<T>((resolve, reject) => {
      storage.get(key, (items) => settleChromeCallback(() => resolve(items as T), reject));
    });
  }

  const raw = localStorage.getItem(key);
  return { [key]: raw ? JSON.parse(raw) : undefined } as T;
}

async function readSessionStorage<T extends Record<string, unknown>>(key: string): Promise<T> {
  const storage = getSessionStorage();
  if (storage) {
    return new Promise<T>((resolve, reject) => {
      storage.get(key, (items) => settleChromeCallback(() => resolve(items as T), reject));
    });
  }

  const raw = sessionStorage.getItem(key);
  return { [key]: raw ? JSON.parse(raw) : undefined } as T;
}

async function writeSessionStorage(items: Record<string, unknown>): Promise<void> {
  const storage = getSessionStorage();
  if (storage) {
    await new Promise<void>((resolve, reject) => {
      storage.set(items, () => settleChromeCallback(resolve, reject));
    });
    return;
  }

  for (const [key, value] of Object.entries(items)) {
    sessionStorage.setItem(key, JSON.stringify(value));
  }
}

async function writeStorage(
  storage: chrome.storage.StorageArea | chrome.storage.SessionStorageArea | null,
  items: Record<string, unknown>
): Promise<void> {
  if (storage) {
    await new Promise<void>((resolve, reject) => {
      storage.set(items, () => settleChromeCallback(resolve, reject));
    });
    return;
  }

  for (const [key, value] of Object.entries(items)) {
    localStorage.setItem(key, JSON.stringify(value));
  }
}

async function removeStorageValue(
  area: 'local' | 'session',
  key: string
): Promise<void> {
  const storage = area === 'local' ? getChromeStorage() : getSessionStorage();
  if (storage) {
    await new Promise<void>((resolve, reject) => {
      storage.remove(key, () => settleChromeCallback(resolve, reject));
    });
    return;
  }

  (area === 'local' ? localStorage : sessionStorage).removeItem(key);
}

function getChromeStorage(): chrome.storage.LocalStorageArea | null {
  return typeof chrome !== 'undefined' && chrome.storage?.local ? chrome.storage.local : null;
}

function getSessionStorage(): chrome.storage.SessionStorageArea | null {
  return typeof chrome !== 'undefined' && chrome.storage?.session ? chrome.storage.session : null;
}

function settleChromeCallback(resolve: () => void, reject: (error: Error) => void): void {
  const message = chrome.runtime.lastError?.message;
  if (message) {
    reject(new Error(message));
  } else {
    resolve();
  }
}

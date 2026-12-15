import { DEFAULT_LANGUAGE, detectBrowserLanguage, resolveSupportedLanguage } from '../i18n/languages';
import type { BrowserSyncState } from './browserSync';

export type OtpType = 'totp' | 'hotp' | 'steam';

export type OtpAlgorithm = 'SHA-1' | 'SHA-256' | 'SHA-512';

export type ThemePreference = 'system' | 'light' | 'dark';

export type AccountSortMode = 'manual' | 'contextual';

export const AUTO_LOCK_MINUTES = [0, 5, 15, 30, 60] as const;

export type AutoLockMinutes = (typeof AUTO_LOCK_MINUTES)[number];

export interface AuthenticatorAccount {
  id: string;
  issuer: string;
  label: string;
  secret: string;
  type: OtpType;
  algorithm: OtpAlgorithm;
  digits: number;
  period: number;
  counter: number;
  sortOrder?: number;
  createdAt: string;
  updatedAt: string;
}

export interface AccountDraft {
  issuer?: string;
  label: string;
  secret: string;
  type?: OtpType;
  algorithm?: OtpAlgorithm;
  digits?: number;
  period?: number;
  counter?: number;
  sortOrder?: number;
}

export interface OtpCode {
  accountId: string;
  value: string;
  remaining: number;
  progress: number;
}

export interface ImportResult {
  accounts: AuthenticatorAccount[];
  imported: number;
  skipped: number;
  errors: string[];
}

export interface VaultData {
  accounts: AuthenticatorAccount[];
  settings: AppSettings;
  // This includes the recovery key and must only be stored inside an encrypted vault.
  browserSync?: BrowserSyncState;
}

export interface AppSettings {
  language: string;
  theme: ThemePreference;
  showCountdownSeconds: boolean;
  hideCodes: boolean;
  autoPasteCodes: boolean;
  accountSortMode: AccountSortMode;
  alwaysShowAllCodes: boolean;
  /** Minutes without use before a password-protected vault locks; 0 waits for the browser to close. */
  autoLockMinutes: AutoLockMinutes;
}

export interface VaultEnvelope {
  version: 1;
  kdf: {
    name: 'PBKDF2';
    hash: 'SHA-256';
    iterations: number;
    salt: string;
  };
  cipher: {
    name: 'AES-GCM';
    iv: string;
    data: string;
  };
  createdAt: string;
  updatedAt: string;
}

export interface PlainVaultRecord {
  version: 1;
  format: 'plain';
  data: VaultData;
  createdAt: string;
  updatedAt: string;
}

export type StoredVault = VaultEnvelope | PlainVaultRecord;

export const DEFAULT_SETTINGS: AppSettings = {
  language: DEFAULT_LANGUAGE,
  theme: 'system',
  showCountdownSeconds: false,
  hideCodes: false,
  autoPasteCodes: false,
  accountSortMode: 'contextual',
  alwaysShowAllCodes: false,
  autoLockMinutes: 0
};

export function createDefaultAppSettings(): AppSettings {
  return {
    ...DEFAULT_SETTINGS,
    language: detectBrowserLanguage()
  };
}

export function normalizeAppSettings(settings: Partial<AppSettings> | undefined): AppSettings {
  return {
    ...DEFAULT_SETTINGS,
    ...settings,
    language: resolveSupportedLanguage(settings?.language ? [settings.language] : []),
    hideCodes: settings?.hideCodes === true,
    accountSortMode: settings?.accountSortMode === 'manual' ? 'manual' : 'contextual',
    alwaysShowAllCodes: settings?.alwaysShowAllCodes === true,
    autoLockMinutes: AUTO_LOCK_MINUTES.find((minutes) => minutes === settings?.autoLockMinutes) ?? 0
  };
}

export const OTP_ALGORITHMS: OtpAlgorithm[] = ['SHA-1', 'SHA-256', 'SHA-512'];

export const OTP_TYPES: OtpType[] = ['totp', 'hotp', 'steam'];

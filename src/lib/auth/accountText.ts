import type { AuthenticatorAccount } from './types';

const EMAIL_PATTERN = /[^\s@:;,<>()[\]]+@[^\s@:;,<>()[\]]+/u;

export function normalizeWords(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLocaleLowerCase('en-US')
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

export function removeEmailAddresses(value: string): string {
  return value.replace(new RegExp(EMAIL_PATTERN.source, 'gu'), ' ');
}

/** The email address in an account's label, falling back to the label itself. */
export function getAccountLogin(account: Pick<AuthenticatorAccount, 'label'>): string {
  const label = account.label.trim();
  return label.match(EMAIL_PATTERN)?.[0] ?? label;
}

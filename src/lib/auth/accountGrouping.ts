import { getAccountLogin } from './accountText';
import type { AccountGroupBy, AuthenticatorAccount } from './types';

export interface AccountGroup {
  /** Stable key; empty for the single group used when grouping is off. */
  key: string;
  /** Group title, or null for the untitled "other" bucket and the ungrouped list. */
  title: string | null;
  /** True for accounts that carry no value for the chosen criterion. */
  unassigned: boolean;
  accounts: AuthenticatorAccount[];
}

/**
 * Splits accounts into labelled groups. Groups appear in first-seen order and
 * keep the incoming order inside; accounts without a value come last. "site"
 * groups by issuer, which is how tenants and environments are told apart when
 * the issuer is a host name.
 */
export function groupAccounts(
  accounts: readonly AuthenticatorAccount[],
  groupBy: AccountGroupBy
): AccountGroup[] {
  if (groupBy === 'none') {
    return accounts.length > 0
      ? [{ key: '', title: null, unassigned: false, accounts: [...accounts] }]
      : [];
  }

  const groups = new Map<string, AccountGroup>();
  const unassigned: AccountGroup = { key: '', title: null, unassigned: true, accounts: [] };

  for (const account of accounts) {
    const title = (groupBy === 'site' ? account.issuer : getAccountLogin(account)).trim();
    if (!title) {
      unassigned.accounts.push(account);
      continue;
    }
    const key = title.toLowerCase();
    const group = groups.get(key);
    if (group) {
      group.accounts.push(account);
    } else {
      groups.set(key, { key, title, unassigned: false, accounts: [account] });
    }
  }

  const ordered = [...groups.values()];
  return unassigned.accounts.length > 0 ? [...ordered, unassigned] : ordered;
}

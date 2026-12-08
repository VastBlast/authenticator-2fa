import { normalizeWords, removeEmailAddresses } from './accountText';
import type { AuthenticatorAccount } from './types';

/**
 * A tenant is the part of a host in front of its registrable domain, such as
 * "acme-hom" in acme-hom.example.com. Accounts are compared with it by
 * structure, so no list of environment names is needed: an issuer written as
 * the host (acme-hom.example.com) or as its tenant (acme-hom) is the same
 * tenant as the page, and a different one (acme-dev, acme) is not.
 */
export interface TenantPage {
  /** Normalized subdomain labels, outermost first, without generic ones. */
  labels: string[];
  tokens: ReadonlySet<string>;
  /** Normalized labels of the registrable domain, e.g. "example" and "com". */
  domainLabels: ReadonlySet<string>;
}

export type TenantRelation = 'match' | 'mismatch' | 'none';

const MIN_LABEL_LENGTH = 3;
const GENERIC_HOST_LABELS = new Set([
  'accounts',
  'account',
  'app',
  'auth',
  'id',
  'identity',
  'login',
  'my',
  'portal',
  'secure',
  'signin',
  'sso',
  'web',
  'www'
]);

interface TenantText {
  labels: string[];
  tokens: Set<string>;
  /** A single token such as "acme-hom.example.com", not free text. */
  hostLike: boolean;
  /** The text named the page's registrable domain. */
  namedDomain: boolean;
}

export function createTenantPage(
  domain: string | null | undefined,
  subdomain: string | null | undefined
): TenantPage {
  const subdomainLabels = (subdomain ?? '').split('.');
  return {
    labels: subdomainLabels
      .map(compactLabel)
      .filter((label) => label.length >= MIN_LABEL_LENGTH && !GENERIC_HOST_LABELS.has(label)),
    tokens: new Set(
      subdomainLabels.flatMap((label) => normalizeWords(label).split(' ')).filter(Boolean)
    ),
    domainLabels: new Set((domain ?? '').split('.').map(compactLabel).filter(Boolean))
  };
}

/**
 * Relates an account to the page's tenant. "mismatch" is only reported for an
 * issuer written like a host or tenant (no spaces) that is related to this
 * page but names a different tenant, so ordinary names such as "GitHub Work"
 * are never rejected.
 */
export function getTenantRelation(
  account: Pick<AuthenticatorAccount, 'issuer' | 'label'>,
  page: TenantPage
): TenantRelation {
  if (page.labels.length === 0) {
    return 'none';
  }

  const issuer = readTenantText(account.issuer, page);
  if (issuer && issuer.labels.length > 0) {
    if (namesTenant(issuer, page)) {
      return 'match';
    }
    if (issuer.hostLike && (issuer.namedDomain || shares(issuer.tokens, page.tokens))) {
      return 'mismatch';
    }
  }

  const label = readTenantText(removeEmailAddresses(account.label), page);
  return label && namesTenant(label, page) ? 'match' : 'none';
}

function readTenantText(text: string, page: TenantPage): TenantText | null {
  const trimmed = text.trim();
  if (!trimmed) {
    return null;
  }

  if (/\s/u.test(trimmed)) {
    const allWords = normalizeWords(trimmed).split(' ').filter(Boolean);
    const words = allWords.filter((word) => !page.domainLabels.has(word));
    return {
      labels: words.length > 0 ? [words.join('')] : [],
      tokens: new Set(words),
      hostLike: false,
      namedDomain: words.length < allWords.length
    };
  }

  const parts = trimmed.split('.').filter((part) => compactLabel(part) !== '');
  let namedDomain = false;
  while (parts.length > 0 && page.domainLabels.has(compactLabel(parts[parts.length - 1]))) {
    parts.pop();
    namedDomain = true;
  }
  return {
    labels: parts.map(compactLabel),
    tokens: new Set(parts.flatMap((part) => normalizeWords(part).split(' ')).filter(Boolean)),
    hostLike: true,
    namedDomain
  };
}

/** True when the text's labels are the page's tenant, or its innermost labels. */
function namesTenant(text: TenantText, page: TenantPage): boolean {
  const joined = text.labels.join('');
  if (!joined) {
    return false;
  }
  for (let count = 1; count <= page.labels.length; count += 1) {
    if (page.labels.slice(-count).join('') === joined) {
      return true;
    }
  }
  return false;
}

function shares(left: ReadonlySet<string>, right: ReadonlySet<string>): boolean {
  return [...left].some((value) => right.has(value));
}

function compactLabel(value: string): string {
  return normalizeWords(value).replace(/ /g, '');
}

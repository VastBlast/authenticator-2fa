import { describe, expect, test } from 'vitest';
import { groupAccounts } from '../../src/lib/auth/accountGrouping';
import { getAccountLogin } from '../../src/lib/auth/accountText';
import { createTenantPage, getTenantRelation } from '../../src/lib/auth/accountTenant';
import type { AuthenticatorAccount } from '../../src/lib/auth/types';

describe('getAccountLogin', () => {
  test('extracts the email, or falls back to the label', () => {
    expect(getAccountLogin({ label: 'acme-dev: Alice@Example.com' })).toBe('Alice@Example.com');
    expect(getAccountLogin({ label: ' plain-user ' })).toBe('plain-user');
  });
});

describe('getTenantRelation', () => {
  const page = createTenantPage('example.com', 'acme-hom');

  test('matches the tenant written as host, host without suffix, or bare tenant', () => {
    for (const issuer of ['acme-hom.example.com', 'acme-hom.example', 'acme-hom', 'Acme HOM']) {
      expect(getTenantRelation({ issuer, label: 'a' }, page)).toBe('match');
    }
  });

  test('rejects another tenant only when it is host-like and related to the page', () => {
    expect(getTenantRelation({ issuer: 'acme-dev.example.com', label: 'a' }, page)).toBe('mismatch');
    expect(getTenantRelation({ issuer: 'acme.example.com', label: 'a' }, page)).toBe('mismatch');
    expect(getTenantRelation({ issuer: 'acme-dev', label: 'a' }, page)).toBe('mismatch');
    expect(getTenantRelation({ issuer: 'Example Admin', label: 'a' }, page)).toBe('none');
    expect(getTenantRelation({ issuer: 'GitHub', label: 'a' }, page)).toBe('none');
  });

  test('never reads a tenant from an email address', () => {
    expect(getTenantRelation({ issuer: 'Example', label: 'x@acme-hom.example.com' }, page)).toBe('none');
  });

  test('has no opinion on pages without a tenant', () => {
    const bare = createTenantPage('github.com', '');
    const generic = createTenantPage('github.com', 'www');

    expect(getTenantRelation({ issuer: 'acme-dev.github.com', label: 'a' }, bare)).toBe('none');
    expect(getTenantRelation({ issuer: 'acme-dev.github.com', label: 'a' }, generic)).toBe('none');
  });
});

describe('groupAccounts', () => {
  const list = [
    account('acme-hom.example.com', 'a@x.com'),
    account('acme-dev.example.com', 'b@x.com'),
    account('GitHub', 'A@x.com'),
    account('ACME-HOM.example.com', 'c@x.com'),
    account('', 'orphan')
  ];

  test('returns one untitled group when grouping is off', () => {
    const groups = groupAccounts(list, 'none');
    expect(groups).toHaveLength(1);
    expect(groups[0].accounts).toEqual(list);
    expect(groupAccounts([], 'none')).toEqual([]);
  });

  test('groups by site (issuer) in first-seen order, case-insensitively, others last', () => {
    const groups = groupAccounts(list, 'site');
    expect(groups.map((group) => group.title)).toEqual([
      'acme-hom.example.com',
      'acme-dev.example.com',
      'GitHub',
      null
    ]);
    expect(groups[0].accounts).toEqual([list[0], list[3]]);
    expect(groups[3]).toMatchObject({ unassigned: true, accounts: [list[4]] });
  });

  test('groups by login case-insensitively, keeping incoming order', () => {
    const groups = groupAccounts(list, 'login');
    expect(groups.map((group) => group.title)).toEqual([
      'a@x.com',
      'b@x.com',
      'c@x.com',
      'orphan'
    ]);
    expect(groups[0].accounts).toEqual([list[0], list[2]]);
  });
});

function account(issuer: string, label: string): AuthenticatorAccount {
  return {
    id: crypto.randomUUID(),
    issuer,
    label,
    secret: 'JBSWY3DPEHPK3PXP',
    type: 'totp',
    algorithm: 'SHA-1',
    digits: 6,
    period: 30,
    counter: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z'
  };
}

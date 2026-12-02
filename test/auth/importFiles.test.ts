import { describe, expect, test, vi } from 'vitest';
import { createEncryptedBackupFile } from '../../src/lib/auth/backup';
import { MAX_IMPORT_FILES, readImportFiles } from '../../src/lib/auth/importFiles';
import { importAnyText } from '../../src/lib/auth/importText';
import { createAccount } from '../../src/lib/auth/otp';
import * as qr from '../../src/lib/auth/qr';
import type { AppSettings } from '../../src/lib/auth/types';
import { DEFAULT_SETTINGS } from '../../src/lib/auth/types';

const ALICE_URI = 'otpauth://totp/Example:alice@example.com?secret=JBSWY3DPEHPK3PXP&issuer=Example';
const PASSWORD = 'correct horse battery staple';
const settings: AppSettings = { ...DEFAULT_SETTINGS };

describe('readImportFiles', () => {
  test.each([false, true])('keeps JSON and URI imports valid in either file order (reversed: %s)', async (reverse) => {
    const account = createAccount({ label: 'Bob', secret: 'JBSWY3DPEHPK3PXP', type: 'hotp', counter: 42 });
    const files = [
      textFile('codes.txt', ALICE_URI),
      textFile('empty.txt', '   '),
      textFile('vault.json', JSON.stringify({ accounts: [account] }, null, 2)),
      textFile('empty-vault.json', '{"accounts":[]}')
    ];
    const selection = await readImportFiles(reverse ? files.reverse() : files);
    const accounts = selection.texts.flatMap((text) => importAnyText(text).accounts);

    expect(accounts).toHaveLength(2);
    expect(accounts).toContainEqual(account);
    expect(accounts.some(({ label }) => label === 'alice@example.com')).toBe(true);
    expect(selection.encrypted).toEqual([]);
    expect(selection.errors).toEqual([]);
  });

  test('holds encrypted backups back until a password is known', async () => {
    const backup = await createEncryptedBackupFile([], settings, PASSWORD);
    const selection = await readImportFiles([
      new File([await backup.blob.text()], 'backup.json', { type: 'application/json' }),
      textFile('codes.txt', ALICE_URI)
    ]);

    expect(selection.texts).toEqual([ALICE_URI]);
    expect(selection.encrypted).toHaveLength(1);
    expect(selection.encrypted[0].name).toBe('backup.json');
    expect(selection.encrypted[0].text).toContain('2fa-authenticator');
  });

  test('reports oversized files without dropping the readable ones', async () => {
    const selection = await readImportFiles([
      new File([new Uint8Array(3 * 1024 * 1024)], 'huge.txt', { type: 'text/plain' }),
      textFile('codes.txt', ALICE_URI)
    ]);

    expect(selection.texts).toEqual([ALICE_URI]);
    expect(selection.errors).toEqual(['huge.txt: File is too large to import.']);
  });

  test('reports unreadable QR images without dropping text files', async () => {
    const selection = await readImportFiles([
      textFile('codes.txt', ALICE_URI),
      new File([new Uint8Array(8)], 'screenshot.png', { type: 'image/png' })
    ]);

    expect(selection.texts).toEqual([ALICE_URI]);
    expect(selection.errors).toHaveLength(1);
    expect(selection.encrypted).toEqual([]);
  });

  test('keeps text duplicates ahead of decoded images when another image fails', async () => {
    const hotpUri = ALICE_URI.replace('/totp/', '/hotp/');
    const textUri = `${hotpUri}&counter=42`;
    const qrUri = `${hotpUri}&counter=1`;
    const decode = vi.spyOn(qr, 'decodeQrFile').mockResolvedValueOnce(qrUri);
    try {
      const selection = await readImportFiles([
        new File(['qr'], 'account.png', { type: 'image/png' }),
        new File([new Uint8Array(11 * 1024 * 1024)], 'large.png', { type: 'image/png' }),
        textFile('codes.txt', textUri)
      ]);

      expect(selection.texts).toEqual([textUri, qrUri]);
      expect(selection.errors).toEqual(['large.png: Selected image is too large to scan as a QR code.']);
    } finally {
      decode.mockRestore();
    }
  });

  test('rejects oversized selections before reading anything', async () => {
    const files = Array.from({ length: MAX_IMPORT_FILES + 1 }, (_, index) =>
      textFile(`codes-${index}.txt`, ALICE_URI)
    );

    await expect(readImportFiles(files)).rejects.toThrow(
      `Select ${MAX_IMPORT_FILES} or fewer files at a time.`
    );
  });
});

function textFile(name: string, contents: string): File {
  return new File([contents], name, { type: 'text/plain' });
}

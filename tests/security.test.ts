import { describe, expect, it } from 'vitest';
import { sanitizeAndEscapeCsvCell } from '../server/csv.ts';
import {
  isBlockedHostnameSyntax,
  isPrivateOrReservedIp,
  validateExternalAuditUrl,
} from '../server/url-guard.ts';

describe('SSRF & network boundary protection (url-guard)', () => {
  it('blocks IPv4 loopback, RFC1918 private ranges, CGNAT, and cloud IMDS link-local', () => {
    expect(isPrivateOrReservedIp('127.0.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('127.255.255.254')).toBe(true);
    expect(isPrivateOrReservedIp('0.0.0.0')).toBe(true);
    expect(isPrivateOrReservedIp('10.0.0.5')).toBe(true);
    expect(isPrivateOrReservedIp('172.16.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('172.31.255.255')).toBe(true);
    expect(isPrivateOrReservedIp('192.168.1.1')).toBe(true);
    expect(isPrivateOrReservedIp('169.254.169.254')).toBe(true);
    expect(isPrivateOrReservedIp('100.64.10.1')).toBe(true);
  });

  it('allows public IPv4 and IPv6 addresses', () => {
    expect(isPrivateOrReservedIp('93.184.216.34')).toBe(false);
    expect(isPrivateOrReservedIp('172.15.255.255')).toBe(false);
    expect(isPrivateOrReservedIp('172.32.0.1')).toBe(false);
    expect(isPrivateOrReservedIp('8.8.8.8')).toBe(false);
    expect(isPrivateOrReservedIp('2606:4700:4700::1111')).toBe(false);
  });

  it('blocks IPv6 loopback, ULA, link-local, and IPv4-mapped private addresses', () => {
    expect(isPrivateOrReservedIp('::1')).toBe(true);
    expect(isPrivateOrReservedIp('::')).toBe(true);
    expect(isPrivateOrReservedIp('fc00::1')).toBe(true);
    expect(isPrivateOrReservedIp('fd12:3456:789a::1')).toBe(true);
    expect(isPrivateOrReservedIp('fe80::1')).toBe(true);
    expect(isPrivateOrReservedIp('::ffff:127.0.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('::ffff:169.254.169.254')).toBe(true);
    expect(isPrivateOrReservedIp('::ffff:7f00:0001')).toBe(true);
  });

  it('blocks internal hostnames, integer IP tricks, and unsafe URL schemes', async () => {
    expect(isBlockedHostnameSyntax('localhost')).toBe(true);
    expect(isBlockedHostnameSyntax('metadata.google.internal')).toBe(true);
    expect(isBlockedHostnameSyntax('intranet.local')).toBe(true);
    expect(isBlockedHostnameSyntax('redis')).toBe(true);
    expect(isBlockedHostnameSyntax('2130706433')).toBe(true);
    expect(isBlockedHostnameSyntax('0x7f000001')).toBe(true);

    const fileRes = await validateExternalAuditUrl('file:///etc/passwd');
    expect(fileRes.ok).toBe(false);

    const jsRes = await validateExternalAuditUrl('javascript:alert(1)');
    expect(jsRes.ok).toBe(false);

    const loopbackRes = await validateExternalAuditUrl('http://127.0.0.1:3001/api/export.csv');
    expect(loopbackRes.ok).toBe(false);

    const imdsRes = await validateExternalAuditUrl('http://169.254.169.254/latest/meta-data/');
    expect(imdsRes.ok).toBe(false);

    const credsRes = await validateExternalAuditUrl('https://admin:secret@93.184.216.34/');
    expect(credsRes.ok).toBe(false);

    const publicIpRes = await validateExternalAuditUrl('https://93.184.216.34/catalog');
    expect(publicIpRes.ok).toBe(true);
  });
});

describe('CSV escaping & formula injection defense', () => {
  it('neutralizes Excel/Sheets DDE & formula payloads', () => {
    expect(sanitizeAndEscapeCsvCell('=CMD|\' /C calc\'!A0')).toBe('\'=CMD|\' /C calc\'!A0');
    expect(sanitizeAndEscapeCsvCell('@SUM(A1:A10)')).toBe('\'@SUM(A1:A10)');
    expect(sanitizeAndEscapeCsvCell('+HYPERLINK("http://evil.tld")')).toBe(
      '"\'+HYPERLINK(""http://evil.tld"")"'
    );
    expect(sanitizeAndEscapeCsvCell('-cmd|calc')).toBe('\'-cmd|calc');
    expect(sanitizeAndEscapeCsvCell('\t=1+1')).toBe('\'\t=1+1');
  });

  it('preserves Russian phone numbers (+7...) and negative numbers without corruption', () => {
    expect(sanitizeAndEscapeCsvCell('+7 (495) 123-45-67')).toBe('+7 (495) 123-45-67');
    expect(sanitizeAndEscapeCsvCell('-42.5')).toBe('-42.5');
  });

  it('escapes quotes, commas, semicolons, and newlines per RFC 4180', () => {
    expect(sanitizeAndEscapeCsvCell('ООО "Строй, Мастер"')).toBe('"ООО ""Строй, Мастер"""');
    expect(sanitizeAndEscapeCsvCell('Строка 1\nСтрока 2')).toBe('"Строка 1\nСтрока 2"');
  });
});

import dns from 'node:dns/promises';
import net from 'node:net';

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
  'metadata',
  'instance-data',
]);

const BLOCKED_TLDS = ['.localhost', '.local', '.internal', '.home.arpa'];

const DNS_CACHE_TTL_MS = 60_000;
const MAX_DNS_CACHE_SIZE = 1000;
const hostSafetyCache = new Map<string, { safe: boolean; expiresAt: number }>();

function ipv4ToUint32(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let acc = 0;
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const n = Number(p);
    if (n < 0 || n > 255) return null;
    acc = ((acc << 8) | n) >>> 0;
  }
  return acc;
}

function inCidr4(ipNum: number, baseIp: string, prefixBits: number): boolean {
  const base = ipv4ToUint32(baseIp);
  if (base === null) return false;
  const mask = prefixBits === 0 ? 0 : (~0 << (32 - prefixBits)) >>> 0;
  return (ipNum & mask) >>> 0 === (base & mask) >>> 0;
}

function extractMappedIpv4FromIpv6(ip: string): string | null {
  const lower = ip.toLowerCase();
  if (!lower.startsWith('::ffff:')) return null;
  const rest = lower.slice('::ffff:'.length);
  if (net.isIPv4(rest)) return rest;

  const hexMatch = rest.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (!hexMatch) return null;
  const hi = parseInt(hexMatch[1], 16);
  const lo = parseInt(hexMatch[2], 16);
  return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
}

export function isPrivateOrReservedIp(rawIp: string): boolean {
  const cleaned = rawIp.trim().replace(/^\[|\]$/g, '').split('%')[0];
  const mappedV4 = extractMappedIpv4FromIpv6(cleaned);
  if (mappedV4) {
    return isPrivateOrReservedIp(mappedV4);
  }

  const version = net.isIP(cleaned);
  if (version === 4) {
    const num = ipv4ToUint32(cleaned);
    if (num === null) return true;
    return (
      inCidr4(num, '0.0.0.0', 8) || // Current network / unspecified
      inCidr4(num, '10.0.0.0', 8) || // RFC1918 private
      inCidr4(num, '100.64.0.0', 10) || // Carrier-grade NAT
      inCidr4(num, '127.0.0.0', 8) || // Loopback
      inCidr4(num, '169.254.0.0', 16) || // Link-local & Cloud IMDS (169.254.169.254)
      inCidr4(num, '172.16.0.0', 12) || // RFC1918 private
      inCidr4(num, '192.0.0.0', 24) || // IETF protocol assignments
      inCidr4(num, '192.0.2.0', 24) || // TEST-NET-1
      inCidr4(num, '192.168.0.0', 16) || // RFC1918 private
      inCidr4(num, '198.18.0.0', 15) || // Benchmarking
      inCidr4(num, '198.51.100.0', 24) || // TEST-NET-2
      inCidr4(num, '203.0.113.0', 24) || // TEST-NET-3
      inCidr4(num, '224.0.0.0', 4) || // Multicast
      inCidr4(num, '240.0.0.0', 4) // Reserved / broadcast
    );
  }

  if (version === 6) {
    const lower = cleaned.toLowerCase();
    if (lower === '::' || lower === '::1') return true;
    // fc00::/7 Unique Local Addresses (fc.. or fd..)
    if (/^f[cd][0-9a-f]{0,2}:/.test(lower)) return true;
    // fe80::/10 Link-local (fe8.., fe9.., fea.., feb..)
    if (/^fe[89ab][0-9a-f]?:/.test(lower)) return true;
    // ff00::/8 Multicast
    if (lower.startsWith('ff')) return true;
    // 2001:db8::/32 Documentation
    if (lower.startsWith('2001:db8:') || lower.startsWith('2001:0db8:')) return true;
    return false;
  }

  // Not a valid IP literal -> treat as unsafe if passed here
  return true;
}

export function isBlockedHostnameSyntax(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!host) return true;
  if (BLOCKED_HOSTNAMES.has(host)) return true;
  if (BLOCKED_TLDS.some((suffix) => host.endsWith(suffix))) return true;
  // Block single-label internal hostnames without a public TLD dot (e.g. http://redis:6379)
  if (!host.includes('.') && net.isIP(host) === 0) return true;
  // Block octal/hex integer IP tricks like http://2130706433 or http://0x7f000001
  if (/^(?:0x[0-9a-f]+|\d+)$/i.test(host)) return true;
  return false;
}

export async function isPublicHostname(hostname: string): Promise<boolean> {
  const cleanHost = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (isBlockedHostnameSyntax(cleanHost)) return false;

  if (net.isIP(cleanHost) !== 0) {
    return !isPrivateOrReservedIp(cleanHost);
  }

  const now = Date.now();
  const cached = hostSafetyCache.get(cleanHost);
  if (cached && cached.expiresAt > now) {
    return cached.safe;
  }

  let safe = false;
  try {
    const records = await dns.lookup(cleanHost, { all: true, verbatim: true });
    safe =
      records.length > 0 &&
      records.every((rec) => !isPrivateOrReservedIp(rec.address));
  } catch {
    safe = false;
  }

  if (hostSafetyCache.size >= MAX_DNS_CACHE_SIZE) {
    const oldest = hostSafetyCache.keys().next().value;
    if (oldest !== undefined) hostSafetyCache.delete(oldest);
  }
  hostSafetyCache.set(cleanHost, {
    safe,
    expiresAt: now + DNS_CACHE_TTL_MS,
  });

  return safe;
}

export async function validateExternalAuditUrl(
  raw: string
): Promise<{ ok: true; url: string } | { ok: false; reason: string }> {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, reason: 'URL сайта отсутствует' };
  }

  // Reject explicit non-HTTP(S) schemes before prepending https://
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) && !/^https?:\/\//i.test(trimmed)) {
    return {
      ok: false,
      reason: 'Заблокирована небезопасная схема URL (разрешены только http/https)',
    };
  }

  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return { ok: false, reason: 'Некорректный синтаксис URL' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      ok: false,
      reason: 'Разрешены только протоколы HTTP и HTTPS',
    };
  }

  if (parsed.username || parsed.password) {
    return {
      ok: false,
      reason: 'URL с учётными данными запрещён политикой безопасности',
    };
  }

  if (isBlockedHostnameSyntax(parsed.hostname)) {
    return {
      ok: false,
      reason: 'SSRF-защита: локальные и внутренние адреса запрещены',
    };
  }

  const isPublic = await isPublicHostname(parsed.hostname);
  if (!isPublic) {
    return {
      ok: false,
      reason: 'SSRF-защита: домен не резолвится в публичный IP-адрес',
    };
  }

  return { ok: true, url: parsed.toString() };
}

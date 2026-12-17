import dns from 'node:dns/promises';
import net from 'node:net';

export class SsrfBlockedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SsrfBlockedError';
  }
}

export interface DnsAddress {
  address: string;
  family: number;
}

export interface SsrfGuardOptions {
  /** Optional API public origin to block self-ingestion loops. */
  selfOrigin?: string;
  /** Optional local/sandbox origin where ONLY /v1/mock-sink/* paths are allowed. */
  allowMockSinkOrigin?: string;
  /** Injectable DNS resolver for deterministic unit testing. */
  dnsLookup?: (hostname: string) => Promise<DnsAddress[]>;
}

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
  'metadata',
]);

function parseIpv4Octets(ip: string): [number, number, number, number] | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^\d+$/.test(part)) return null;
    const n = Number(part);
    if (n < 0 || n > 255) return null;
    nums.push(n);
  }
  return [nums[0]!, nums[1]!, nums[2]!, nums[3]!];
}

export function isBlockedIpv4(ip: string): boolean {
  const octets = parseIpv4Octets(ip);
  if (!octets) return true;
  const [a, b] = octets;

  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8 (RFC1918)
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 (Loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (Link-local / Cloud Metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (RFC1918)
  if (a === 192 && b === 0) return true; // 192.0.0.0/16 reserved
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 (RFC1918)
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15
  if (a >= 224) return true; // Multicast & Reserved (224.0.0.0+)

  return false;
}

function expandIpv6Words(rawIp: string): number[] | null {
  const clean = rawIp.split('%')[0]?.toLowerCase() ?? '';
  if (!clean) return null;

  // Handle IPv4-embedded suffix (e.g. ::ffff:127.0.0.1)
  const lastColon = clean.lastIndexOf(':');
  let working = clean;
  if (lastColon !== -1 && clean.slice(lastColon + 1).includes('.')) {
    const ipv4 = parseIpv4Octets(clean.slice(lastColon + 1));
    if (!ipv4) return null;
    const hi = ((ipv4[0] << 8) | ipv4[1]).toString(16);
    const lo = ((ipv4[2] << 8) | ipv4[3]).toString(16);
    working = `${clean.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const halves = working.split('::');
  if (halves.length > 2) return null;

  const parseGroup = (segment: string): number[] | null => {
    if (!segment) return [];
    const parts = segment.split(':');
    const out: number[] = [];
    for (const p of parts) {
      if (!/^[0-9a-f]{1,4}$/.test(p)) return null;
      out.push(parseInt(p, 16));
    }
    return out;
  };

  if (halves.length === 1) {
    const words = parseGroup(halves[0]!);
    return words && words.length === 8 ? words : null;
  }

  const left = parseGroup(halves[0]!);
  const right = parseGroup(halves[1]!);
  if (!left || !right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;

  return [...left, ...Array<number>(missing).fill(0), ...right];
}

export function isBlockedIpv6(ip: string): boolean {
  const words = expandIpv6Words(ip);
  if (!words) return true;

  const allZeroExceptLast = words.slice(0, 7).every((w) => w === 0);
  // :: (unspecified) and ::1 (loopback)
  if (allZeroExceptLast && (words[7] === 0 || words[7] === 1)) {
    return true;
  }

  // ::ffff:0:0/96 IPv4-mapped IPv6
  if (
    words[0] === 0 &&
    words[1] === 0 &&
    words[2] === 0 &&
    words[3] === 0 &&
    words[4] === 0 &&
    words[5] === 0xffff
  ) {
    const mappedIpv4 = `${(words[6]! >> 8) & 0xff}.${words[6]! & 0xff}.${(words[7]! >> 8) & 0xff}.${words[7]! & 0xff}`;
    return isBlockedIpv4(mappedIpv4);
  }

  const first = words[0]!;
  // 2002::/16 6to4 IPv4-tunneled addresses
  if (first === 0x2002) {
    const mappedIpv4 = `${(words[1]! >> 8) & 0xff}.${words[1]! & 0xff}.${(words[2]! >> 8) & 0xff}.${words[2]! & 0xff}`;
    return isBlockedIpv4(mappedIpv4);
  }
  // fc00::/7 (Unique Local Addresses)
  if ((first & 0xfe00) === 0xfc00) return true;
  // fe80::/10 (Link-local)
  if ((first & 0xffc0) === 0xfe80) return true;
  // ff00::/8 (Multicast)
  if ((first & 0xff00) === 0xff00) return true;

  return false;
}

export function isBlockedIp(ip: string): boolean {
  const family = net.isIP(ip);
  if (family === 4) return isBlockedIpv4(ip);
  if (family === 6) return isBlockedIpv6(ip);
  return true;
}

/**
 * Validates that a target webhook URL is safe to dispatch against SSRF and self-loops.
 */
export async function assertSafeWebhookUrl(
  rawUrl: string,
  options: SsrfGuardOptions = {},
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new SsrfBlockedError(`Invalid webhook URL: "${rawUrl}".`);
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new SsrfBlockedError(`Unsupported protocol "${parsed.protocol}"; only http/https allowed.`);
  }

  if (parsed.username || parsed.password) {
    throw new SsrfBlockedError('Embedded URL credentials are not permitted.');
  }

  // Self-loop guard: never let RelayFlow dispatch webhooks into its own ingestion API
  if (options.selfOrigin) {
    const selfUrl = new URL(options.selfOrigin);
    if (parsed.origin === selfUrl.origin && parsed.pathname.startsWith('/v1/ingest')) {
      throw new SsrfBlockedError('Self-loop webhook targeting RelayFlow ingestion API is blocked.');
    }
  }

  // Controlled local/sandbox exemption ONLY for internal mock sink paths
  if (options.allowMockSinkOrigin) {
    const mockOrigin = new URL(options.allowMockSinkOrigin);
    if (parsed.origin === mockOrigin.origin && parsed.pathname.startsWith('/v1/mock-sink/')) {
      return parsed;
    }
  }

  const hostname = parsed.hostname
    .replace(/^\[|\]$/g, '')
    .replace(/\.+$/, '')
    .toLowerCase();
  if (
    BLOCKED_HOSTNAMES.has(hostname) ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname.endsWith('.arpa')
  ) {
    throw new SsrfBlockedError(`Blocked internal hostname "${hostname}".`);
  }

  if (net.isIP(hostname) !== 0) {
    if (isBlockedIp(hostname)) {
      throw new SsrfBlockedError(`SSRF guard blocked private or reserved IP "${hostname}".`);
    }
    return parsed;
  }

  const resolver =
    options.dnsLookup ??
    (async (host: string) => dns.lookup(host, { all: true }));

  let records: DnsAddress[];
  try {
    records = await resolver(hostname);
  } catch {
    throw new SsrfBlockedError(`DNS lookup failed for webhook host "${hostname}".`);
  }

  if (records.length === 0) {
    throw new SsrfBlockedError(`DNS lookup returned no addresses for "${hostname}".`);
  }

  for (const record of records) {
    if (isBlockedIp(record.address)) {
      throw new SsrfBlockedError(
        `SSRF guard blocked resolved private/reserved address "${record.address}" for host "${hostname}".`,
      );
    }
  }

  return parsed;
}

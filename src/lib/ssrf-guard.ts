import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

/**
 * Guards server-side fetches of user-supplied URLs (SSRF): only http(s) on
 * standard ports, and every resolved address must be public — no loopback,
 * private, link-local (cloud metadata at 169.254.169.254), CGNAT, multicast or
 * reserved ranges, for IPv4 and IPv6 (including IPv4-mapped IPv6).
 *
 * Note: a hostile DNS server can still answer differently between this check
 * and the actual connection (DNS rebinding). For stronger isolation, run the
 * app with egress rules that block private ranges.
 */

export class UnsafeUrlError extends Error {}

const ALLOWED_PORTS = new Set(["", "80", "443", "8080", "8443"]);

function ipv4ToInt(ip: string): number {
  return ip.split(".").reduce((acc, part) => (acc << 8) + Number(part), 0) >>> 0;
}

const BLOCKED_V4: Array<[string, number]> = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
];

function isBlockedV4(ip: string): boolean {
  const n = ipv4ToInt(ip);
  return BLOCKED_V4.some(([base, bits]) => {
    const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
    return (n & mask) === (ipv4ToInt(base) & mask);
  });
}

function isBlockedV6(ip: string): boolean {
  const lower = ip.toLowerCase().replace(/^\[|\]$/g, "");
  if (lower === "::" || lower === "::1") return true;
  const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isBlockedV4(mapped[1]!);
  if (lower.startsWith("::ffff:")) return true; // hex-form mapped addresses
  const first = parseInt(lower.split(":")[0] || "0", 16);
  if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((first & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  if (lower.startsWith("64:ff9b:")) return true; // NAT64 can reach IPv4 internals
  if (lower.startsWith("2001:db8:")) return true; // documentation
  return false;
}

export function isPublicAddress(ip: string): boolean {
  const kind = isIP(ip.replace(/^\[|\]$/g, ""));
  if (kind === 4) return !isBlockedV4(ip);
  if (kind === 6) return !isBlockedV6(ip);
  return false;
}

export type HostResolver = (hostname: string) => Promise<string[]>;

const defaultResolver: HostResolver = async (hostname) =>
  (await lookup(hostname, { all: true, verbatim: true })).map((r) => r.address);

/** Throws UnsafeUrlError unless the URL is http(s) and resolves only to public addresses. */
export async function assertPublicHttpUrl(raw: string, resolve: HostResolver = defaultResolver): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new UnsafeUrlError("Invalid URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new UnsafeUrlError("Only http(s) URLs are allowed");
  }
  if (url.username || url.password) throw new UnsafeUrlError("URLs with credentials are not allowed");
  if (!ALLOWED_PORTS.has(url.port)) throw new UnsafeUrlError("This port is not allowed");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal") || host.endsWith(".local")) {
    throw new UnsafeUrlError("Private addresses are not allowed");
  }
  const addresses = isIP(host) ? [host] : await resolve(host).catch(() => []);
  if (addresses.length === 0) throw new UnsafeUrlError("Could not resolve host");
  if (!addresses.every(isPublicAddress)) throw new UnsafeUrlError("Private addresses are not allowed");
  return url;
}

/** fetch() that validates the URL and every redirect hop. */
export async function safeFetch(
  raw: string,
  init: RequestInit = {},
  opts: { fetchImpl?: typeof fetch; resolve?: HostResolver; maxRedirects?: number } = {},
): Promise<Response> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  let current = raw;
  for (let hop = 0; hop <= (opts.maxRedirects ?? 5); hop++) {
    const url = await assertPublicHttpUrl(current, opts.resolve);
    const res = await fetchImpl(url.toString(), { ...init, redirect: "manual" });
    const location = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && location) {
      current = new URL(location, url).toString();
      continue;
    }
    return res;
  }
  throw new UnsafeUrlError("Too many redirects");
}

/** Reads a response body, failing once it exceeds maxBytes. */
export async function readBodyLimited(res: Response, maxBytes: number): Promise<Buffer> {
  const declared = Number(res.headers.get("content-length") ?? 0);
  if (declared > maxBytes) throw new UnsafeUrlError("Response too large");
  if (!res.body) return Buffer.alloc(0);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new UnsafeUrlError("Response too large");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

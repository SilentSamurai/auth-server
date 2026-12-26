import {isIP} from 'net';
import {lookup} from 'dns/promises';
import {Environment} from '../config/environment.service';

/**
 * Raised when the server is asked to call a webhook / callback whose destination is not a public address.
 * Carried in the message so callers can surface it (test-webhook) or wrap it as a 502 (subscribe / unsubscribe).
 */
export class WebhookAddressNotAllowedError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'WebhookAddressNotAllowedError';
    }
}

/** Expand an IPv6 literal (any valid compressed form, with or without a trailing dotted IPv4) to 16 bytes. */
function ipv6ToBytes(addr: string): number[] | null {
    addr = addr.split('%')[0]; // drop any zone id
    // A trailing dotted IPv4 (e.g. ::ffff:10.0.0.1) becomes two hextets.
    const v4 = addr.match(/(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (v4) {
        const b = v4.slice(1).map(Number);
        if (b.some((x) => x > 255)) return null;
        addr = addr.slice(0, v4.index) + ((b[0] << 8) | b[1]).toString(16) + ':' + ((b[2] << 8) | b[3]).toString(16);
    }
    const halves = addr.split('::');
    if (halves.length > 2) return null;
    let head: string[];
    let tail: string[];
    if (halves.length === 2) {
        head = halves[0] ? halves[0].split(':') : [];
        tail = halves[1] ? halves[1].split(':') : [];
    } else {
        head = addr.split(':');
        tail = [];
        if (head.length !== 8) return null;
    }
    const missing = 8 - head.length - tail.length;
    if (missing < 0) return null;
    const groups = [...head, ...Array(missing).fill('0'), ...tail];
    if (groups.length !== 8) return null;
    const bytes: number[] = [];
    for (const g of groups) {
        const v = parseInt(g || '0', 16);
        if (isNaN(v) || v < 0 || v > 0xffff) return null;
        bytes.push((v >> 8) & 0xff, v & 0xff);
    }
    return bytes;
}

/** True for an IPv4 literal the server must never be sent to from a webhook (SSRF, CWE-918 / OWASP API7:2023). */
function isBlockedV4(ip: string, production: boolean): boolean {
    const [a, b] = ip.split('.').map(Number);
    if (a === 0) return true;                        // 0.0.0.0/8 "this host"
    if (a === 10) return true;                       // 10.0.0.0/8 private
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a === 127) return production;                // 127.0.0.0/8 loopback (allowed only for local dev/test)
    if (a === 169 && b === 254) return true;         // 169.254.0.0/16 link-local (incl. cloud metadata)
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 private
    if (a === 192 && b === 168) return true;         // 192.168.0.0/16 private
    return false;
}

/** True for any IP literal (v4 or v6, including IPv4-mapped IPv6) the server must not call from a webhook. */
export function isBlockedAddress(ip: string, production: boolean): boolean {
    const version = isIP(ip);
    if (version === 4) return isBlockedV4(ip, production);
    if (version !== 6) return false;
    const bytes = ipv6ToBytes(ip);
    if (!bytes) return true; // an IPv6 literal we cannot classify is refused rather than trusted
    // ::ffff:a.b.c.d — judged as the embedded IPv4.
    if (bytes.slice(0, 10).every((x) => x === 0) && bytes[10] === 0xff && bytes[11] === 0xff) {
        return isBlockedV4(bytes.slice(12).join('.'), production);
    }
    if (bytes.slice(0, 15).every((x) => x === 0)) return bytes[15] === 1 ? production : true; // ::1 (loopback) / :: (unspecified)
    if (bytes[0] === 0xfe && (bytes[1] & 0xc0) === 0x80) return true; // fe80::/10 link-local
    if ((bytes[0] & 0xfe) === 0xfc) return true;                      // fc00::/7 unique-local (incl. fd00::/8)
    if (bytes[0] === 0xff) return true;                               // ff00::/8 multicast
    return false;
}

/**
 * Refuse, before any connection is made, to call a webhook / callback whose host is — or whose DNS name resolves to —
 * a private, loopback, link-local, unique-local or otherwise non-public address. Resolving the name first defends
 * against a name that points at an internal address (e.g. the cloud metadata service). Loopback is permitted outside
 * production so local development and the integration tests keep working.
 *
 * Throws {@link WebhookAddressNotAllowedError} on a bad destination; returns quietly when the host looks public or
 * cannot be resolved (the connection attempt then fails on its own, reaching nothing internal).
 */
export async function assertPublicWebhookUrl(rawUrl: string): Promise<void> {
    let url: URL;
    try {
        url = new URL(rawUrl);
    } catch {
        throw new WebhookAddressNotAllowedError(`Webhook URL is not a valid address: ${rawUrl}`);
    }
    const host = url.hostname.replace(/^\[|\]$/g, '');
    const production = Environment.isProduction();

    let candidates: string[];
    if (isIP(host)) {
        candidates = [host];
    } else {
        try {
            candidates = (await lookup(host, {all: true})).map((r) => r.address);
        } catch {
            return; // cannot resolve: the fetch will fail to connect without reaching anything internal
        }
    }

    for (const ip of candidates) {
        if (isBlockedAddress(ip, production)) {
            throw new WebhookAddressNotAllowedError(
                `Refusing to call webhook host "${host}": it resolves to ${ip}, which is not a public address `
                + `(loopback, private, link-local and internal addresses are not allowed).`,
            );
        }
    }
}

const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Schemes whose address the browser runs or shows as part of the current page's origin or as local content. */
const SCRIPT_SCHEMES = new Set(['javascript:', 'data:', 'vbscript:', 'blob:', 'file:', 'filesystem:', 'about:', 'view-source:']);

function parse(uri: string): URL | null {
    if (!uri || typeof uri !== 'string' || /\s/.test(uri)) return null;
    try {
        return new URL(uri);
    } catch {
        return null;
    }
}

/**
 * An address to open in a browser or to call from the server: https, or http on the loopback interface
 * (development). No fragment.
 */
export function isWebUrl(uri: string): boolean {
    const url = parse(uri);
    if (!url || uri.includes('#')) return false;
    return url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK_HOSTNAMES.has(url.hostname));
}

/**
 * A redirect URI that a client may register:
 *   - https;
 *   - http on the loopback interface, for native apps and development (RFC 8252 §7.3, RFC 9700 §2.6);
 *   - a private-use scheme of a native app, which is a reversed domain name such as com.example.app:/callback
 *     (RFC 8252 §7.1). A scheme without a period is refused (§8.4), so none that a browser handles itself passes.
 *
 * Never with a fragment (RFC 6749 §3.1.2).
 */
export function isValidRedirectUri(uri: string): boolean {
    if (isWebUrl(uri)) return true;
    const url = parse(uri);
    if (!url || uri.includes('#')) return false;
    // "app.example.com:8080/callback" also parses as a scheme with a period: a private-use URI has a slash there.
    return url.protocol.includes('.') && uri.slice(url.protocol.length).startsWith('/');
}

/** For addresses registered before {@link isValidRedirectUri} refused them: never send a browser to one of these. */
export function isScriptUri(uri: string): boolean {
    const url = parse(uri);
    return !url || SCRIPT_SCHEMES.has(url.protocol);
}

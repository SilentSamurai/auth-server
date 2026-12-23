/**
 * What to tell the user about a failed request: the server's own message when it refused the request (4xx), otherwise
 * `fallback`. A 5xx message describes a fault inside the server, not something the user can act on.
 */
export function serverMessage(error: any, fallback: string): string {
    const message = error?.error?.message;
    const refused = error?.status >= 400 && error?.status < 500;
    if (!refused || typeof message !== 'string' || !message) {
        return fallback;
    }
    return message === 'Forbidden' ? 'You are not allowed to do this.' : message;
}

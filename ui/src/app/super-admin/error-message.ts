/**
 * Why the server refused a request, for people to read. Falls back to the given text when
 * the server gave no reason, or failed itself (a 5xx carries internal details).
 */
export function errorMessage(error: any, fallback: string): string {
    const message = error?.error?.message;
    return error?.status < 500 && typeof message === 'string' ? message : fallback;
}

/** What a detail page says when its record can't be shown */
export function loadErrorMessage(error: any, recordName: string): string {
    // An unknown id is a 404; the API refuses a malformed one, or an unknown group, with a 400
    return error?.status === 404 || error?.status === 400
        ? `${recordName} not found`
        : `${recordName} could not be loaded. Please try again.`;
}

import { HttpErrorResponse } from '@angular/common/http';

const OFFLINE = 'The server can’t be reached. Check your connection and try again.';
const SERVER_ERROR = 'Something went wrong on the server. Please try again later.';

/**
 * A message for the user from anything that was thrown.
 *
 * The OAuth endpoints explain an error in `error_description` (RFC 6749 §5.2), the others in
 * `message`. Angular's own text for an HTTP error names the address and the status code, so it is
 * never shown, and neither is the text of an unexpected server error.
 */
export function extractErrorMessage(error: unknown, fallback = 'An unexpected error occurred'): string {
    if (error instanceof HttpErrorResponse) {
        if (error.status === 0) {
            return OFFLINE;
        }
        // Other 5xx answers, such as 503 for the mail service, are written for the user
        const explanation = error.status === 500 ? null : error.error?.error_description || error.error?.message;
        return typeof explanation === 'string' && explanation
            ? explanation
            : error.status >= 500 ? SERVER_ERROR : fallback;
    }
    if (error instanceof Error) {
        return error.message || fallback;
    }
    if (typeof error === 'string') {
        return error;
    }
    return fallback;
}

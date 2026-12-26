/**
 * Take the csrf_token out of the address once the page has read it. Otherwise it stays in the history of the tab and
 * in every link the user copies. A page that is reloaded without it gets a new one from the backend.
 */
export function hideCsrfToken(): void {
    const address = new URL(window.location.href);
    if (address.searchParams.has('csrf_token')) {
        address.searchParams.delete('csrf_token');
        window.history.replaceState(window.history.state, '', address);
    }
}

/**
 * A sign-in that the user allowed to go on without them (OIDC Core 1.0 §11). Unlike other sign-ins it does not end with
 * the login session in the browser (OIDC Back-Channel Logout 1.0 §2.7).
 */
export const OFFLINE_ACCESS_SCOPE = 'offline_access';

export function hasOfflineAccess(scope: string): boolean {
    return scope.split(' ').includes(OFFLINE_ACCESS_SCOPE);
}

/** The same as a condition on the scope column of refresh_tokens. */
export const HAS_OFFLINE_ACCESS_SQL = `(' ' || scope || ' ') LIKE '% ${OFFLINE_ACCESS_SCOPE} %'`;

import {ParamMap, Params} from '@angular/router';
import {OAUTH_PARAMETER_KEYS} from './authorize/oauth-params.util';

/**
 * The parameters to keep on a link from one open page to another.
 *
 * An app sends its user here with an authorization request in the address. Sign-up and forgot
 * password are detours from it, so they carry the whole request and lead back to it. Without
 * such a request only the client is kept: the parameters of this UI's own login are good for
 * one attempt.
 */
export function carriedParams(params: ParamMap): Params {
    const clientId = params.get('client_id');
    if (!clientId) {
        return {};
    }
    if (!isAppRequest(params)) {
        return {client_id: clientId};
    }
    const carried: Params = {};
    for (const key of OAUTH_PARAMETER_KEYS) {
        const value = params.get(key);
        if (value) {
            carried[key] = value;
        }
    }
    return carried;
}

/**
 * Where "Login" leads: back to the app's request, which the server then checks like any other,
 * or to this UI's own login.
 */
export function loginUrl(params: ParamMap): string {
    const query = new URLSearchParams(carriedParams(params)).toString();
    const path = isAppRequest(params) ? '/api/oauth/authorize' : '/login';
    return query ? `${path}?${query}` : path;
}

function isAppRequest(params: ParamMap): boolean {
    const redirectUri = params.get('redirect_uri');
    return !!params.get('client_id')
        && !!params.get('response_type')
        && !!redirectUri
        && redirectUri !== `${window.location.origin}/oauth/callback`;
}

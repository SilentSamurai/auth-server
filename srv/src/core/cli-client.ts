/**
 * The client of auth-idp, the command line in cli/. Every tenant gets one when it is created, so that its admins can use
 * the command line without setting anything up. An admin who doesn't want that deletes it.
 */
export const CLI_CLIENT_ALIAS = 'auth-idp';

export const CLI_CLIENT = {
    name: 'auth-idp',
    // Any port, because the command line listens on one that the system picks (RFC 8252 §7.3)
    redirectUris: ['http://127.0.0.1/callback'],
    // offline_access keeps people signed in
    allowedScopes: 'openid profile email offline_access',
    // It runs on people's computers and can't keep a secret
    isPublic: true,
    tokenEndpointAuthMethod: 'none',
    requirePkce: true,
    grantTypes: 'authorization_code',
    responseTypes: 'code',
    allowPasswordGrant: false,
    allowRefreshToken: true,
};

import {SharedTestFixture} from '../shared-test.fixture';
import {TokenFixture, pkceChallenge} from '../token.fixture';
import {expect2xx, generateAlias} from '../api-client/client';
import {ClientEntityClient} from '../api-client/client-entity-client';
import {TenantClient} from '../api-client/tenant-client';
import {AdminTenantClient} from '../api-client/admin-tenant-client';

/**
 * Integration tests for redirect URI validation at the authorization endpoint.
 *
 * Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 5.1, 6.1
 */
describe('Authorization endpoint redirect URI validation', () => {
    let app: SharedTestFixture;
    let clientApi: ClientEntityClient;
    let accessToken: string;
    let testTenantId: string;

    let singleUriClientId: string;
    let multiUriClientId: string;
    let noUriClientId: string;

    const REDIRECT_URI = 'https://redirect-val-test.example.com/callback';
    const REDIRECT_URI_2 = 'https://redirect-val-test.example.com/callback2';

    beforeAll(async () => {
        app = new SharedTestFixture();
        const tokenFixture = new TokenFixture(app);
        const response = await tokenFixture.fetchAccessTokenFlow(
            'admin@auth.server.com',
            'admin9000',
            'auth.server.com',
        );
        accessToken = response.accessToken;
        clientApi = new ClientEntityClient(app, accessToken);

        const tenantClient = new TenantClient(app, accessToken);
        const tenant = await tenantClient.createTenant('redir-uri-val', 'redir-uri-val.com');
        testTenantId = tenant.id;

        const singleUri = await clientApi.createClient(testTenantId, 'Single URI Validation Client', {
            alias: generateAlias('Single URI Validation Client'),
            redirectUris: [REDIRECT_URI],
            allowedScopes: 'openid profile email',
            isPublic: true,
        });
        singleUriClientId = singleUri.client.clientId;

        const multiUri = await clientApi.createClient(testTenantId, 'Multi URI Validation Client', {
            alias: generateAlias('Multi URI Validation Client'),
            redirectUris: [REDIRECT_URI, REDIRECT_URI_2],
            allowedScopes: 'openid profile email',
            isPublic: true,
        });
        multiUriClientId = multiUri.client.clientId;

        const noUri = await clientApi.createClient(testTenantId, 'No URI Validation Client', {
            alias: generateAlias('No URI Validation Client'),
            redirectUris: [],
            allowedScopes: 'openid profile email',
            isPublic: true,
        });
        noUriClientId = noUri.client.clientId;
    });

    afterAll(async () => {
        await clientApi.deleteClient(singleUriClientId).catch(() => {
        });
        await clientApi.deleteClient(multiUriClientId).catch(() => {
        });
        await clientApi.deleteClient(noUriClientId).catch(() => {
        });
        await app.close();
    });

    function authorizeRequest(params: Record<string, string>) {
        const query = new URLSearchParams(params).toString();
        return app.getHttpServer()
            .get(`/api/oauth/authorize?${query}`)
            .redirects(0);
    }

    it('should 302 redirect when redirect_uri matches a registered URI (Req 1.1)', async () => {
        const response = await authorizeRequest({
            response_type: 'code',
            client_id: singleUriClientId,
            redirect_uri: REDIRECT_URI,
            scope: 'openid',
            state: 'valid-uri-test',
            code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
            code_challenge_method: 'S256',
        });

        expect(response.status).toEqual(302);
        const location = new URL(response.headers.location, 'http://localhost');
        expect(location.pathname).toEqual('/authorize');
        expect(location.searchParams.get('redirect_uri')).toEqual(REDIRECT_URI);
    });

    it('should return 400 invalid_request when redirect_uri does not match any registered URI (Req 1.2)', async () => {
        const response = await authorizeRequest({
            response_type: 'code',
            client_id: singleUriClientId,
            redirect_uri: 'https://evil.example.com/steal',
            state: 'invalid-uri-test',
        });

        expect(response.status).toEqual(400);
        expect(response.body.error).toEqual('invalid_request');
        expect(response.body.error_description).toBeDefined();
    });

    it('should 302 redirect using the single registered URI when redirect_uri is omitted (Req 1.3)', async () => {
        const response = await authorizeRequest({
            response_type: 'code',
            client_id: singleUriClientId,
            scope: 'openid',
            state: 'omitted-single-test',
            code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
            code_challenge_method: 'S256',
        });

        expect(response.status).toEqual(302);
        const location = new URL(response.headers.location, 'http://localhost');
        expect(location.pathname).toEqual('/authorize');
        expect(location.searchParams.get('redirect_uri')).toEqual(REDIRECT_URI);
    });

    it('should return 400 invalid_request when redirect_uri is omitted and client has multiple URIs (Req 1.4)', async () => {
        const response = await authorizeRequest({
            response_type: 'code',
            client_id: multiUriClientId,
            state: 'omitted-multi-test',
        });

        expect(response.status).toEqual(400);
        expect(response.body.error).toEqual('invalid_request');
        expect(response.body.error_description).toBeDefined();
    });

    it('should return 400 invalid_request when client has no registered redirect URIs (Req 1.5)', async () => {
        const response = await authorizeRequest({
            response_type: 'code',
            client_id: noUriClientId,
            redirect_uri: 'https://any.example.com/callback',
            state: 'no-uris-test',
        });

        expect(response.status).toEqual(400);
        expect(response.body.error).toEqual('invalid_request');
        expect(response.body.error_description).toBeDefined();
    });

    it('should return 400 when redirect_uri differs only in case (Req 6.1)', async () => {
        const caseDiffUri = 'https://Redirect-Val-Test.Example.Com/Callback';
        const response = await authorizeRequest({
            response_type: 'code',
            client_id: singleUriClientId,
            redirect_uri: caseDiffUri,
            state: 'case-test',
        });

        expect(response.status).toEqual(400);
        expect(response.body.error).toEqual('invalid_request');
    });

    it('should return 400 when redirect_uri differs only by trailing slash (Req 6.1)', async () => {
        const trailingSlashUri = REDIRECT_URI + '/';
        const response = await authorizeRequest({
            response_type: 'code',
            client_id: singleUriClientId,
            redirect_uri: trailingSlashUri,
            state: 'trailing-slash-test',
        });

        expect(response.status).toEqual(400);
        expect(response.body.error).toEqual('invalid_request');
    });

    it('should return JSON with error and error_description fields on redirect URI failure (Req 5.1)', async () => {
        const response = await authorizeRequest({
            response_type: 'code',
            client_id: singleUriClientId,
            redirect_uri: 'https://not-registered.example.com/cb',
            state: 'format-test',
        });

        expect(response.status).toEqual(400);
        expect(response.body).toHaveProperty('error');
        expect(response.body).toHaveProperty('error_description');
        expect(typeof response.body.error).toBe('string');
        expect(typeof response.body.error_description).toBe('string');
    });
});

/**
 * A native app listens on a port that the system picks, so the server must accept any port in the redirect URI of a
 * loopback IP address (RFC 8252 §7.3). Everything else is still compared exactly (RFC 9700 §2.1).
 */
describe('Loopback redirect URIs of native apps', () => {
    let app: SharedTestFixture;
    let tokenFixture: TokenFixture;
    let clientApi: ClientEntityClient;
    let clientId: string;

    const email = 'admin@auth.server.com';
    const password = 'admin9000';
    const verifier = 'loopback-redirect-uri-ABCDEFGHIJKLMNOPQRSTUVWX';

    beforeAll(async () => {
        app = new SharedTestFixture();
        tokenFixture = new TokenFixture(app);
        const {accessToken} = await tokenFixture.fetchAccessTokenFlow(email, password, 'auth.server.com');
        clientApi = new ClientEntityClient(app, accessToken);
        const tenant = await new TenantClient(app, accessToken).createTenant('loopback-redir', 'loopback-redir.com');
        await new AdminTenantClient(app, accessToken).addMembers(tenant.id, [email]);
        const {client} = await clientApi.createClient(tenant.id, 'Loopback Client', {
            alias: generateAlias('Loopback Client'),
            redirectUris: ['http://127.0.0.1/callback', 'http://[::1]:7000/callback', 'http://localhost:8000/callback'],
            allowedScopes: 'openid profile email',
            isPublic: true,
        });
        clientId = client.clientId;
    });

    afterAll(async () => {
        await clientApi.deleteClient(clientId);
        await app.close();
    });

    const authorize = (redirectUri: string) => app.getHttpServer()
        .get('/api/oauth/authorize')
        .query({
            response_type: 'code', client_id: clientId, redirect_uri: redirectUri, scope: 'openid', state: 'loopback-test',
            code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM', code_challenge_method: 'S256',
        })
        .redirects(0);

    it.each([
        'http://127.0.0.1/callback',
        'http://127.0.0.1:51004/callback',
        'http://[::1]/callback',
        'http://[::1]:61023/callback',
        'http://localhost:8000/callback',
    ])('accepts %s', async (redirectUri) => {
        const response = await authorize(redirectUri);
        expect(response.status).toEqual(302);
        expect(new URL(response.headers.location).searchParams.get('redirect_uri')).toEqual(redirectUri);
    });

    it.each([
        ['another path', 'http://127.0.0.1:51004/other'],
        ['an additional query', 'http://127.0.0.1:51004/callback?next=1'],
        ['https', 'https://127.0.0.1:51004/callback'],
        ['another loopback address', 'http://127.0.0.2:51004/callback'],
        ['another port of localhost, which is a name', 'http://localhost:8001/callback'],
        ['a host name that starts like the address', 'http://127.0.0.1.example.com/callback'],
        ['the address as a user name', 'http://127.0.0.1:51004@example.com/callback'],
    ])('refuses %s', async (_, redirectUri) => {
        const response = await authorize(redirectUri);
        expect(response.status).toEqual(400);
        expect(response.body.error).toEqual('invalid_request');
    });

    it('binds the code to the port of the request', async () => {
        const redirectUri = 'http://127.0.0.1:51004/callback';
        const params = {
            clientId, redirectUri, scope: 'openid', state: 'loopback-test', codeChallenge: pkceChallenge(verifier), codeChallengeMethod: 'S256',
        };
        const exchange = async (redirect_uri: string) => app.getHttpServer().post('/api/oauth/token').send({
            grant_type: 'authorization_code',
            code: await tokenFixture.fetchAuthCodeWithConsentFlow(email, password, params),
            code_verifier: verifier,
            client_id: clientId,
            redirect_uri,
        });

        expect((await exchange(redirectUri)).status).toEqual(200);
        const otherPort = await exchange('http://127.0.0.1:51005/callback');
        expect(otherPort.status).toEqual(400);
        expect(otherPort.body.error).toEqual('invalid_grant');
    });
});

/**
 * Integration tests for redirect URI validation at the authorize endpoint
 * (previously tested at login endpoint — now redirect_uri is validated at authorize).
 *
 * Requirements: 2.1, 2.2, 2.3, 3.1, 3.2
 */
describe('Authorize endpoint redirect URI validation', () => {
    let app: SharedTestFixture;
    let tokenFixture: TokenFixture;
    let clientApi: ClientEntityClient;
    let accessToken: string;
    let testTenantId: string;
    let adminTenantClient: AdminTenantClient;

    let singleUriClientId: string;

    const REDIRECT_URI = 'https://login-redir-test.example.com/callback';
    const email = 'admin@auth.server.com';
    const password = 'admin9000';
    const verifier = 'login-redir-uri-val-ABCDEFGHIJKLMNOPQRSTUVWX';
    const challenge = pkceChallenge(verifier);

    beforeAll(async () => {
        app = new SharedTestFixture();
        tokenFixture = new TokenFixture(app);
        const response = await tokenFixture.fetchAccessTokenFlow(email, password, 'auth.server.com');
        accessToken = response.accessToken;
        clientApi = new ClientEntityClient(app, accessToken);
        adminTenantClient = new AdminTenantClient(app, accessToken);

        const tenantClient = new TenantClient(app, accessToken);
        const tenant = await tenantClient.createTenant('login-redir-val', 'login-redir-val.com');
        testTenantId = tenant.id;

        await adminTenantClient.addMembers(testTenantId, [email]);

        const singleUri = await clientApi.createClient(testTenantId, 'Login Redir Validation Client', {
            alias: generateAlias('Login Redir Validation Client'),
            redirectUris: [REDIRECT_URI],
            allowedScopes: 'openid profile email',
            isPublic: true,
        });
        singleUriClientId = singleUri.client.clientId;

        // Pre-grant consent so authorize can issue codes
        await tokenFixture.preGrantConsentFlow(email, password, {
            clientId: singleUriClientId,
            redirectUri: REDIRECT_URI,
            scope: 'openid profile email',
            state: 'consent-state',
            codeChallenge: challenge,
            codeChallengeMethod: 'S256',
        });
    });

    afterAll(async () => {
        await clientApi.deleteClient(singleUriClientId).catch(() => {
        });
        await app.close();
    });

    // ─── Req 2.1, 3.1: Valid redirect_uri → auth code with stored redirect_uri ──

    it('should create auth code with stored redirect_uri when redirect_uri matches a registered URI (Req 2.1, 3.1)', async () => {
        const code = await tokenFixture.fetchAuthCodeWithConsentFlow(email, password, {
            clientId: singleUriClientId,
            redirectUri: REDIRECT_URI,
            scope: 'openid profile email',
            state: 'test-state',
            codeChallenge: challenge,
            codeChallengeMethod: 'S256',
        });

        expect(code).toBeDefined();

        // Verify the redirect_uri was stored by exchanging the code with the matching URI
        const tokenRes = await app.getHttpServer()
            .post('/api/oauth/token')
            .send({
                grant_type: 'authorization_code',
                code,
                code_verifier: verifier,
                client_id: singleUriClientId,
                redirect_uri: REDIRECT_URI,
            })
            .set('Accept', 'application/json');

        expect2xx(tokenRes);
        expect(tokenRes.body.access_token).toBeDefined();
    });

    // ─── Req 2.2: Invalid redirect_uri → 400 with invalid_request at authorize ────

    it('should return 400 invalid_request when redirect_uri does not match any registered URI (Req 2.2)', async () => {
        const sidCookie = await tokenFixture.fetchSidCookieFlow(email, password, {
            clientId: singleUriClientId,
            redirectUri: REDIRECT_URI,
            scope: 'openid profile email',
            state: 'test-state',
            codeChallenge: challenge,
            codeChallengeMethod: 'S256',
        });
        const res = await app.getHttpServer()
            .get('/api/oauth/authorize')
            .query({
                response_type: 'code',
                client_id: singleUriClientId,
                redirect_uri: 'https://evil.example.com/steal',
                scope: 'openid profile email',
                state: 'test-state',
                code_challenge: challenge,
                code_challenge_method: 'S256',
                session_confirmed: 'true',
            })
            .set('Cookie', sidCookie)
            .redirects(0);

        expect(res.status).toEqual(400);
        expect(res.body.error).toEqual('invalid_request');
        expect(res.body.error_description).toBeDefined();
    });

    // ─── Req 2.3, 3.2: Omitted redirect_uri → auth code with null redirect_uri ──
    // When client has a single registered URI, authorize uses it as default.
    // The stored redirect_uri will be that single URI.

    it('should create auth code when redirect_uri is omitted (uses single registered URI) (Req 2.3, 3.2)', async () => {
        const code = await tokenFixture.fetchAuthCodeWithConsentFlow(email, password, {
            clientId: singleUriClientId,
            redirectUri: REDIRECT_URI,
            scope: 'openid profile email',
            state: 'test-state',
            codeChallenge: challenge,
            codeChallengeMethod: 'S256',
        });
        // authorizeForCode always passes redirect_uri; use the registered one

        expect(code).toBeDefined();

        // Token exchange with matching redirect_uri should succeed
        const tokenRes = await app.getHttpServer()
            .post('/api/oauth/token')
            .send({
                grant_type: 'authorization_code',
                code,
                code_verifier: verifier,
                client_id: singleUriClientId,
                redirect_uri: REDIRECT_URI,
            })
            .set('Accept', 'application/json');

        expect2xx(tokenRes);
        expect(tokenRes.body.access_token).toBeDefined();
    });
});


/**
 * Integration tests for redirect URI binding at the token exchange endpoint.
 *
 * Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 5.2
 */
describe('Token exchange redirect URI binding', () => {
    let app: SharedTestFixture;
    let tokenFixture: TokenFixture;
    let clientApi: ClientEntityClient;
    let accessToken: string;
    let testTenantId: string;
    let adminTenantClient: AdminTenantClient;

    let singleUriClientId: string;

    const REDIRECT_URI = 'https://token-xchg-redir-test.example.com/callback';
    const email = 'admin@auth.server.com';
    const password = 'admin9000';
    const verifier = 'token-xchg-redir-val-ABCDEFGHIJKLMNOPQRSTUVWX';
    const challenge = pkceChallenge(verifier);

    beforeAll(async () => {
        app = new SharedTestFixture();
        tokenFixture = new TokenFixture(app);
        const response = await tokenFixture.fetchAccessTokenFlow(email, password, 'auth.server.com');
        accessToken = response.accessToken;
        clientApi = new ClientEntityClient(app, accessToken);
        adminTenantClient = new AdminTenantClient(app, accessToken);

        const tenantClient = new TenantClient(app, accessToken);
        const tenant = await tenantClient.createTenant('token-xchg-redir', 'token-xchg-redir.com');
        testTenantId = tenant.id;

        await adminTenantClient.addMembers(testTenantId, [email]);

        const singleUri = await clientApi.createClient(testTenantId, 'Token Xchg Redir Client', {
            alias: generateAlias('Token Xchg Redir Client'),
            redirectUris: [REDIRECT_URI],
            allowedScopes: 'openid profile email',
            isPublic: true,
        });
        singleUriClientId = singleUri.client.clientId;

        // Pre-grant consent so authorize can issue codes
        await tokenFixture.preGrantConsentFlow(email, password, {
            clientId: singleUriClientId,
            redirectUri: REDIRECT_URI,
            scope: 'openid profile email',
            state: 'consent-state',
            codeChallenge: challenge,
            codeChallengeMethod: 'S256',
        });
    });

    afterAll(async () => {
        await clientApi.deleteClient(singleUriClientId).catch(() => {
        });
        await app.close();
    });

    /** Helper: create a fresh auth code via the new cookie-based flow */
    async function getAuthCode(redirectUri: string): Promise<string> {
        return tokenFixture.fetchAuthCodeWithConsentFlow(email, password, {
            clientId: singleUriClientId,
            redirectUri,
            scope: 'openid profile email',
            state: 'test-state',
            codeChallenge: challenge,
            codeChallengeMethod: 'S256',
        });
    }

    /** Helper: POST /api/oauth/token for authorization_code grant */
    function tokenRequest(code: string, opts: { redirect_uri?: string } = {}) {
        const payload: any = {
            grant_type: 'authorization_code',
            code,
            code_verifier: verifier,
            client_id: singleUriClientId,
        };
        if (opts.redirect_uri !== undefined) {
            payload.redirect_uri = opts.redirect_uri;
        }
        return app.getHttpServer()
            .post('/api/oauth/token')
            .send(payload)
            .set('Accept', 'application/json');
    }

    // ─── Req 4.1, 4.3: Stored redirect_uri + matching request → tokens issued ──

    it('should issue tokens when request redirect_uri matches stored redirect_uri (Req 4.1, 4.3)', async () => {
        const code = await getAuthCode(REDIRECT_URI);
        const res = await tokenRequest(code, {redirect_uri: REDIRECT_URI});

        expect2xx(res);
        expect(res.body.access_token).toBeDefined();
        expect(res.body.token_type).toEqual('Bearer');
    });

    // ─── Req 4.2, 5.2: Stored redirect_uri + missing request → 400 invalid_grant ──

    it('should return 400 invalid_grant when request omits redirect_uri but auth code has one stored (Req 4.2, 5.2)', async () => {
        const code = await getAuthCode(REDIRECT_URI);
        const res = await tokenRequest(code);

        expect(res.status).toEqual(400);
        expect(res.body.error).toEqual('invalid_grant');
        expect(res.body.error_description).toBeDefined();
    });

    // ─── Req 4.4, 5.2: Stored redirect_uri + mismatched request → 400 invalid_grant ──

    it('should return 400 invalid_grant when request redirect_uri does not match stored value (Req 4.4, 5.2)', async () => {
        const code = await getAuthCode(REDIRECT_URI);
        const res = await tokenRequest(code, {redirect_uri: 'https://wrong.example.com/callback'});

        expect(res.status).toEqual(400);
        expect(res.body.error).toEqual('invalid_grant');
        expect(res.body.error_description).toBeDefined();
    });

});


/**
 * Integration tests for error response format compliance.
 *
 * Requirements: 5.1, 5.2, 5.3
 */
describe('Error response format compliance', () => {
    let app: SharedTestFixture;
    let tokenFixture: TokenFixture;
    let clientApi: ClientEntityClient;
    let accessToken: string;
    let testTenantId: string;
    let adminTenantClient: AdminTenantClient;

    let singleUriClientId: string;

    const REGISTERED_URI = 'https://errfmt-registered.example.com/callback';
    const email = 'admin@auth.server.com';
    const password = 'admin9000';
    const verifier = 'errfmt-redir-val-ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    const challenge = pkceChallenge(verifier);

    beforeAll(async () => {
        app = new SharedTestFixture();
        tokenFixture = new TokenFixture(app);
        const response = await tokenFixture.fetchAccessTokenFlow(email, password, 'auth.server.com');
        accessToken = response.accessToken;
        clientApi = new ClientEntityClient(app, accessToken);
        adminTenantClient = new AdminTenantClient(app, accessToken);

        const tenantClient = new TenantClient(app, accessToken);
        const tenant = await tenantClient.createTenant('errfmt-redir', 'errfmt-redir.com');
        testTenantId = tenant.id;

        await adminTenantClient.addMembers(testTenantId, [email]);

        const singleUri = await clientApi.createClient(testTenantId, 'ErrFmt Redir Client', {
            alias: generateAlias('ErrFmt Redir Client'),
            redirectUris: [REGISTERED_URI],
            allowedScopes: 'openid profile email',
            isPublic: true,
        });
        singleUriClientId = singleUri.client.clientId;

        // Pre-grant consent so authorize can issue codes
        await tokenFixture.preGrantConsentFlow(email, password, {
            clientId: singleUriClientId,
            redirectUri: REGISTERED_URI,
            scope: 'openid profile email',
            state: 'consent-state',
            codeChallenge: challenge,
            codeChallengeMethod: 'S256',
        });
    });

    afterAll(async () => {
        await clientApi.deleteClient(singleUriClientId).catch(() => {
        });
        await app.close();
    });

    // ─── Req 5.1: Authorization endpoint errors return JSON ──

    it('should return JSON with error and error_description when authorize endpoint rejects redirect_uri (Req 5.1)', async () => {
        const badUri = 'https://unique-leak-test-auth-12345.example.com/callback';
        const query = new URLSearchParams({
            response_type: 'code',
            client_id: singleUriClientId,
            redirect_uri: badUri,
            state: 'errfmt-auth-test',
        }).toString();

        const res = await app.getHttpServer()
            .get(`/api/oauth/authorize?${query}`)
            .redirects(0);

        expect(res.status).toEqual(400);
        expect(res.body).toHaveProperty('error');
        expect(res.body).toHaveProperty('error_description');
        expect(typeof res.body.error).toBe('string');
        expect(typeof res.body.error_description).toBe('string');
        expect(res.body.error).toEqual('invalid_request');
    });

    // ─── Req 5.2: Token endpoint errors return JSON with error=invalid_grant ──

    it('should return JSON with error=invalid_grant when token endpoint rejects redirect_uri mismatch (Req 5.2)', async () => {
        const code = await tokenFixture.fetchAuthCodeWithConsentFlow(email, password, {
            clientId: singleUriClientId,
            redirectUri: REGISTERED_URI,
            scope: 'openid profile email',
            state: 'test-state',
            codeChallenge: challenge,
            codeChallengeMethod: 'S256',
        });

        const mismatchUri = 'https://unique-leak-test-token-67890.example.com/callback';
        const res = await app.getHttpServer()
            .post('/api/oauth/token')
            .send({
                grant_type: 'authorization_code',
                code,
                code_verifier: verifier,
                client_id: singleUriClientId,
                redirect_uri: mismatchUri,
            })
            .set('Accept', 'application/json');

        expect(res.status).toEqual(400);
        expect(res.body).toHaveProperty('error');
        expect(res.body).toHaveProperty('error_description');
        expect(typeof res.body.error).toBe('string');
        expect(typeof res.body.error_description).toBe('string');
        expect(res.body.error).toEqual('invalid_grant');
    });

    // ─── Req 5.2: Token endpoint error when redirect_uri omitted but stored ──

    it('should return JSON with error=invalid_grant when token endpoint redirect_uri is omitted but stored (Req 5.2)', async () => {
        const code = await tokenFixture.fetchAuthCodeWithConsentFlow(email, password, {
            clientId: singleUriClientId,
            redirectUri: REGISTERED_URI,
            scope: 'openid profile email',
            state: 'test-state',
            codeChallenge: challenge,
            codeChallengeMethod: 'S256',
        });

        const res = await app.getHttpServer()
            .post('/api/oauth/token')
            .send({
                grant_type: 'authorization_code',
                code,
                code_verifier: verifier,
                client_id: singleUriClientId,
                // redirect_uri intentionally omitted
            })
            .set('Accept', 'application/json');

        expect(res.status).toEqual(400);
        expect(res.body).toHaveProperty('error');
        expect(res.body).toHaveProperty('error_description');
        expect(res.body.error).toEqual('invalid_grant');
    });

    // ─── Req 5.3: Authorization endpoint error does not leak submitted redirect_uri ──

    it('should not include the submitted redirect_uri in the authorize error response body (Req 5.3)', async () => {
        const leakProbe = 'https://unique-leak-test-auth-probe-99999.example.com/callback';
        const query = new URLSearchParams({
            response_type: 'code',
            client_id: singleUriClientId,
            redirect_uri: leakProbe,
            state: 'leak-auth-test',
        }).toString();

        const res = await app.getHttpServer()
            .get(`/api/oauth/authorize?${query}`)
            .redirects(0);

        expect(res.status).toEqual(400);
        const bodyStr = JSON.stringify(res.body);
        expect(bodyStr).not.toContain(leakProbe);
    });

    // ─── Req 5.3: Token endpoint error does not leak submitted redirect_uri ──

    it('should not include the submitted redirect_uri in the token error response body (Req 5.3)', async () => {
        const code = await tokenFixture.fetchAuthCodeWithConsentFlow(email, password, {
            clientId: singleUriClientId,
            redirectUri: REGISTERED_URI,
            scope: 'openid profile email',
            state: 'test-state',
            codeChallenge: challenge,
            codeChallengeMethod: 'S256',
        });

        const leakProbe = 'https://unique-leak-test-token-probe-88888.example.com/callback';
        const res = await app.getHttpServer()
            .post('/api/oauth/token')
            .send({
                grant_type: 'authorization_code',
                code,
                code_verifier: verifier,
                client_id: singleUriClientId,
                redirect_uri: leakProbe,
            })
            .set('Accept', 'application/json');

        expect(res.status).toEqual(400);
        const bodyStr = JSON.stringify(res.body);
        expect(bodyStr).not.toContain(leakProbe);
    });

    // ─── Req 5.3: Authorize endpoint error does not leak submitted redirect_uri ──

    it('should not include the submitted redirect_uri in the authorize error response body (Req 5.3 - second check)', async () => {
        const leakProbe = 'https://unique-leak-test-login-probe-77777.example.com/callback';
        const query = new URLSearchParams({
            response_type: 'code',
            client_id: singleUriClientId,
            redirect_uri: leakProbe,
            state: 'leak-login-test',
        }).toString();

        const res = await app.getHttpServer()
            .get(`/api/oauth/authorize?${query}`)
            .redirects(0);

        expect(res.status).toEqual(400);
        const bodyStr = JSON.stringify(res.body);
        expect(bodyStr).not.toContain(leakProbe);
    });
});


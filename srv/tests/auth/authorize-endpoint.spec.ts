import {SharedTestFixture} from '../shared-test.fixture';
import {TokenFixture} from '../token.fixture';
import {generateAlias} from '../api-client/client';
import {ClientEntityClient} from '../api-client/client-entity-client';
import {TenantClient} from '../api-client/tenant-client';

/**
 * Integration tests for GET /api/oauth/authorize endpoint.
 *
 * Validates the OAuth 2.0 Authorization Code flow entry point:
 * - Happy path: valid request → 302 redirect to login UI with all params forwarded
 * - Pre-redirect errors: unknown client_id, invalid redirect_uri, missing response_type → JSON error
 * - Post-redirect errors: missing state, PKCE violations → redirect with error params
 * - Redirect URI resolution, PKCE enforcement, scope handling, nonce passthrough, state round-trip
 *
 * Requirements: 1.1–1.4, 2.1–2.4, 3.1–3.2, 4.1–4.4, 5.1, 6.1–6.3, 7.1–7.3, 8.1–8.3
 */
describe('GET /api/oauth/authorize', () => {
    let app: SharedTestFixture;
    let clientApi: ClientEntityClient;
    let accessToken: string;
    let testTenantId: string;

    // Test client IDs — populated in beforeAll
    let singleUriClientId: string;
    let multiUriClientId: string;
    let pkceRequiredClientId: string;

    const REDIRECT_URI = 'https://authorize-test.example.com/callback';
    const REDIRECT_URI_2 = 'https://authorize-test.example.com/callback2';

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
        const tenant = await tenantClient.createTenant('authorize-ep-test', 'authorize-ep-test.com');
        testTenantId = tenant.id;

        // Client with a single redirect URI
        const singleUri = await clientApi.createClient(testTenantId, 'Single URI Client', {
            alias: generateAlias('Single URI Client'),
            redirectUris: [REDIRECT_URI],
            allowedScopes: 'openid profile email',
            isPublic: true,
        });
        singleUriClientId = singleUri.client.clientId;

        // Client with multiple redirect URIs
        const multiUri = await clientApi.createClient(testTenantId, 'Multi URI Client', {
            alias: generateAlias('Multi URI Client'),
            redirectUris: [REDIRECT_URI, REDIRECT_URI_2],
            allowedScopes: 'openid profile email',
            isPublic: true,
        });
        multiUriClientId = multiUri.client.clientId;

        // Client with requirePkce=true
        const pkceRequired = await clientApi.createClient(testTenantId, 'PKCE Required Client', {
            alias: generateAlias('PKCE Required Client'),
            redirectUris: [REDIRECT_URI],
            allowedScopes: 'openid profile email',
            isPublic: true,
            requirePkce: true,
        });
        pkceRequiredClientId = pkceRequired.client.clientId;
    });

    afterAll(async () => {
        // Cleanup test clients
        await clientApi.deleteClient(singleUriClientId).catch(() => {
        });
        await clientApi.deleteClient(multiUriClientId).catch(() => {
        });
        await clientApi.deleteClient(pkceRequiredClientId).catch(() => {
        });
        await app.close();
    });

    // For the public clients: without it they do not get past the PKCE check
    const PKCE = {code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM', code_challenge_method: 'S256'};

    /** Helper: make a GET /api/oauth/authorize request with given query params */
    function authorizeRequest(params: Record<string, string>) {
        const query = new URLSearchParams(params).toString();
        return app.getHttpServer()
            .get(`/api/oauth/authorize?${query}`)
            .redirects(0);
    }

    // ─── Happy Path ──────────────────────────────────────────────────

    describe('happy path', () => {
        it('should redirect to login UI with all params forwarded (Req 1.1, 1.2, 5.1)', async () => {
            const response = await authorizeRequest({
                response_type: 'code',
                client_id: singleUriClientId,
                redirect_uri: REDIRECT_URI,
                scope: 'openid profile',
                state: 'xyz123',
                code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
                code_challenge_method: 'S256',
                nonce: 'nonce-abc',
            });

            expect(response.status).toEqual(302);
            const location = new URL(response.headers.location, 'http://localhost');
            expect(location.pathname).toEqual('/authorize');
            expect(location.searchParams.get('client_id')).toEqual(singleUriClientId);
            expect(location.searchParams.get('redirect_uri')).toEqual(REDIRECT_URI);
            expect(location.searchParams.get('scope')).toEqual('openid profile');
            expect(location.searchParams.get('state')).toEqual('xyz123');
            expect(location.searchParams.get('code_challenge')).toEqual('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
            expect(location.searchParams.get('code_challenge_method')).toEqual('S256');
            expect(location.searchParams.get('nonce')).toEqual('nonce-abc');
        });
    });

    // ─── Pre-Redirect Errors ─────────────────────────────────────────

    describe('pre-redirect errors (JSON, no redirect)', () => {
        it('should return JSON error for unknown client_id (Req 1.4, 8.2)', async () => {
            const response = await authorizeRequest({
                response_type: 'code',
                client_id: 'totally-unknown-client-id',
                redirect_uri: REDIRECT_URI,
                scope: 'openid',
                state: 'abc',
            });

            expect(response.status).toEqual(400);
            expect(response.body.error).toEqual('invalid_request');
            expect(response.body.error_description).toBeDefined();
        });

        it('should redirect browser navigations with unknown client_id to the UI error page', async () => {
            const query = new URLSearchParams({
                response_type: 'code',
                client_id: 'totally-unknown-client-id',
                redirect_uri: REDIRECT_URI,
                scope: 'openid',
                state: 'abc',
            }).toString();
            const response = await app.getHttpServer()
                .get(`/api/oauth/authorize?${query}`)
                .set('Accept', 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8')
                .redirects(0);

            expect(response.status).toEqual(302);
            const location = new URL(response.headers.location, 'http://localhost');
            expect(location.pathname).toEqual('/authorize');
            expect(location.searchParams.get('error')).toEqual('invalid_request');
            expect(location.searchParams.get('error_description')).toContain('Unknown client_id');
        });

        it('should return JSON error for invalid redirect_uri (Req 2.2, 8.2)', async () => {
            const response = await authorizeRequest({
                response_type: 'code',
                client_id: singleUriClientId,
                redirect_uri: 'https://evil.example.com/steal',
                scope: 'openid',
                state: 'abc',
            });

            expect(response.status).toEqual(400);
            expect(response.body.error).toEqual('invalid_request');
            expect(response.body.error_description).toBeDefined();
        });

        it('should return JSON error for invalid response_type (Req 1.3)', async () => {
            const response = await authorizeRequest({
                response_type: 'token',
                client_id: singleUriClientId,
                redirect_uri: REDIRECT_URI,
                scope: 'openid',
                state: 'abc',
            });

            expect(response.status).toEqual(400);
            expect(response.body.error).toEqual('unsupported_response_type');
        });
    });

    // ─── Post-Redirect Errors ────────────────────────────────────────

    describe('post-redirect errors (redirect with error params)', () => {
        it('should redirect with error for PKCE violation: require_pkce without code_challenge (Req 4.1)', async () => {
            const response = await authorizeRequest({
                response_type: 'code',
                client_id: pkceRequiredClientId,
                redirect_uri: REDIRECT_URI,
                scope: 'openid',
                state: 'pkce-test',
            });

            expect(response.status).toEqual(302);
            const location = new URL(response.headers.location);
            expect(location.origin + location.pathname).toEqual(REDIRECT_URI);
            expect(location.searchParams.get('error')).toEqual('invalid_request');
            expect(location.searchParams.get('error_description')).toContain('code_challenge');
            expect(location.searchParams.get('state')).toEqual('pkce-test');
        });

        it('should redirect with error for PKCE violation: plain method when require_pkce=true (Req 4.2)', async () => {
            const response = await authorizeRequest({
                response_type: 'code',
                client_id: pkceRequiredClientId,
                redirect_uri: REDIRECT_URI,
                scope: 'openid',
                state: 'pkce-plain',
                code_challenge: 'some-challenge-value',
                code_challenge_method: 'plain',
            });

            expect(response.status).toEqual(302);
            const location = new URL(response.headers.location);
            expect(location.origin + location.pathname).toEqual(REDIRECT_URI);
            expect(location.searchParams.get('error')).toEqual('invalid_request');
            expect(location.searchParams.get('error_description')).toContain('S256');
            expect(location.searchParams.get('state')).toEqual('pkce-plain');
        });

        it.each([
            ['an API client', 'application/json'],
            ['a browser', 'text/html,application/xhtml+xml'],
        ])('should redirect with invalid_scope when the client may use none of the requested scopes: %s (RFC 6749 §4.1.2.1)', async (_caller, accept) => {
            const response = await authorizeRequest({
                response_type: 'code',
                client_id: singleUriClientId,
                redirect_uri: REDIRECT_URI,
                scope: 'calendar contacts',
                state: 'scope-test',
                ...PKCE,
            }).set('Accept', accept);

            expect(response.status).toEqual(302);
            const location = new URL(response.headers.location);
            expect(location.origin + location.pathname).toEqual(REDIRECT_URI);
            expect(location.searchParams.get('error')).toEqual('invalid_scope');
            expect(location.searchParams.get('error_description')).toContain('scope');
            expect(location.searchParams.get('state')).toEqual('scope-test');
        });
    });

    // ─── Redirect URI Resolution ─────────────────────────────────────

    describe('redirect URI resolution', () => {
        it('should return JSON error when redirect_uri omitted and client has multiple URIs (Req 2.4)', async () => {
            const response = await authorizeRequest({
                response_type: 'code',
                client_id: multiUriClientId,
                scope: 'openid',
                state: 'multi-uri',
            });

            expect(response.status).toEqual(400);
            expect(response.body.error).toEqual('invalid_request');
            expect(response.body.error_description).toBeDefined();
        });
    });

    // ─── PKCE Enforcement ────────────────────────────────────────────

    describe('PKCE enforcement', () => {
        it('should reject plain method when client previously used S256 (downgrade prevention) (Req 4.3)', async () => {
            // NOTE: pkceMethodUsed is not written by the new authorize flow, so what the client used
            // before plays no part: plain is refused for every client (RFC 7636 §4.4.1).
            const created = await clientApi.createClient(testTenantId, 'Downgrade Authorize Test', {
                alias: generateAlias('Downgrade Authorize Test'),
                redirectUris: [REDIRECT_URI],
                allowedScopes: 'openid profile email',
                isPublic: true,
                requirePkce: false,
            });
            const clientId = created.client.clientId;

            try {
                const tokenFixture = new TokenFixture(app);
                await tokenFixture.preGrantConsentFlow('admin@auth.server.com', 'admin9000', {
                    clientId,
                    redirectUri: REDIRECT_URI,
                    scope: 'openid profile email',
                    state: 'pre-grant-state',
                    codeChallenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
                    codeChallengeMethod: 'S256',
                });

                // Authorize with S256 — should succeed
                const sidCookie = await tokenFixture.fetchSidCookieFlow('admin@auth.server.com', 'admin9000', {
                    clientId,
                    redirectUri: REDIRECT_URI,
                    scope: 'openid profile email',
                    state: 's256-state',
                    codeChallenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
                    codeChallengeMethod: 'S256',
                });
                const code = await tokenFixture.getAuthorizationCode(
                    {
                        clientId,
                        redirectUri: REDIRECT_URI,
                        scope: 'openid profile email',
                        state: 's256-state',
                        codeChallenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
                        codeChallengeMethod: 'S256',
                    },
                    sidCookie,
                    '', // flowIdCookie not needed for this test
                );
                expect(code).toBeDefined();

                // Authorize with plain — back to the client with an error
                const response = await authorizeRequest({
                    response_type: 'code',
                    client_id: clientId,
                    redirect_uri: REDIRECT_URI,
                    scope: 'openid',
                    state: 'plain-after-s256',
                    code_challenge: 'some-challenge',
                    code_challenge_method: 'plain',
                });

                expect(response.status).toEqual(302);
                const location = new URL(response.headers.location, 'http://localhost');
                expect(location.origin + location.pathname).toEqual(REDIRECT_URI);
                expect(location.searchParams.get('error')).toEqual('invalid_request');
                expect(location.searchParams.get('state')).toEqual('plain-after-s256');
            } finally {
                await clientApi.deleteClient(clientId).catch(() => {
                });
            }
        });

        it('should reject a code_challenge without a method, which means plain (RFC 7636 §4.3)', async () => {
            // Use a non-requirePkce client with no S256 history
            const created = await clientApi.createClient(testTenantId, 'Default Method Client', {
                alias: generateAlias('Default Method Client'),
                redirectUris: [REDIRECT_URI],
                allowedScopes: 'openid profile email',
                isPublic: true,
                requirePkce: false,
            });
            const clientId = created.client.clientId;

            try {
                const response = await authorizeRequest({
                    response_type: 'code',
                    client_id: clientId,
                    redirect_uri: REDIRECT_URI,
                    scope: 'openid',
                    state: 'default-method',
                    code_challenge: 'some-challenge-value',
                    // code_challenge_method intentionally omitted
                });

                expect(response.status).toEqual(302);
                const location = new URL(response.headers.location, 'http://localhost');
                expect(location.origin + location.pathname).toEqual(REDIRECT_URI);
                expect(location.searchParams.get('error')).toEqual('invalid_request');
                expect(location.searchParams.get('state')).toEqual('default-method');
            } finally {
                await clientApi.deleteClient(clientId).catch(() => {
                });
            }
        });
    });

    // ─── Scope Handling ──────────────────────────────────────────────

    describe('scope handling', () => {
        it('should forward scope as-is when provided (Req 6.1)', async () => {
            const response = await authorizeRequest({
                response_type: 'code',
                client_id: singleUriClientId,
                redirect_uri: REDIRECT_URI,
                state: 'scope-test',
                scope: 'openid profile',
                ...PKCE,
            });

            expect(response.status).toEqual(302);
            const location = new URL(response.headers.location, 'http://localhost');
            expect(location.pathname).toEqual('/authorize');
            expect(location.searchParams.get('scope')).toEqual('openid profile');
        });

    });

    // ─── Nonce Passthrough ───────────────────────────────────────────

    describe('nonce passthrough', () => {
        it('should forward nonce when provided (Req 7.1)', async () => {
            const response = await authorizeRequest({
                response_type: 'code',
                client_id: singleUriClientId,
                redirect_uri: REDIRECT_URI,
                scope: 'openid',
                state: 'nonce-test',
                ...PKCE,
                nonce: 'my-nonce-value',
            });

            expect(response.status).toEqual(302);
            const location = new URL(response.headers.location, 'http://localhost');
            expect(location.searchParams.get('nonce')).toEqual('my-nonce-value');
        });

        it('should accept nonce at 512-char boundary (Req 7.3)', async () => {
            const nonce512 = 'a'.repeat(512);
            const response = await authorizeRequest({
                response_type: 'code',
                client_id: singleUriClientId,
                redirect_uri: REDIRECT_URI,
                scope: 'openid',
                state: 'nonce-boundary',
                ...PKCE,
                nonce: nonce512,
            });

            expect(response.status).toEqual(302);
            const location = new URL(response.headers.location, 'http://localhost');
            expect(location.pathname).toEqual('/authorize');
            expect(location.searchParams.get('nonce')).toEqual(nonce512);
        });

        it('should reject nonce exceeding 512 characters (Req 7.3)', async () => {
            const nonce513 = 'a'.repeat(513);
            const response = await authorizeRequest({
                response_type: 'code',
                client_id: singleUriClientId,
                redirect_uri: REDIRECT_URI,
                scope: 'openid',
                state: 'nonce-too-long',
                ...PKCE,
                nonce: nonce513,
            });

            // OIDC Core §3.1.2.6: nonce too long is a post-redirect error
            expect(response.status).toEqual(302);
            const location = new URL(response.headers.location);
            expect(location.origin + location.pathname).toEqual(REDIRECT_URI);
            expect(location.searchParams.get('error')).toEqual('invalid_request');
            expect(location.searchParams.get('error_description')).toContain('nonce');
            expect(location.searchParams.get('state')).toEqual('nonce-too-long');
        });
    });

    // ─── State Round-Trip ────────────────────────────────────────────

    describe('state round-trip', () => {
        it('should preserve state exactly in success redirect (Req 3.2)', async () => {
            const stateValue = 'complex-state_with.special/chars=123&more';
            const response = await authorizeRequest({
                response_type: 'code',
                client_id: singleUriClientId,
                redirect_uri: REDIRECT_URI,
                scope: 'openid',
                state: stateValue,
                ...PKCE,
            });

            expect(response.status).toEqual(302);
            const location = new URL(response.headers.location, 'http://localhost');
            expect(location.pathname).toEqual('/authorize');
            expect(location.searchParams.get('state')).toEqual(stateValue);
        });

        it('should preserve state exactly in error redirect (Req 3.2, 8.1)', async () => {
            const stateValue = 'error-state_value!@#';
            // Trigger a post-redirect error (PKCE required but missing)
            const response = await authorizeRequest({
                response_type: 'code',
                client_id: pkceRequiredClientId,
                redirect_uri: REDIRECT_URI,
                scope: 'openid',
                state: stateValue,
            });

            expect(response.status).toEqual(302);
            const location = new URL(response.headers.location);
            expect(location.searchParams.get('error')).toBeDefined();
            expect(location.searchParams.get('state')).toEqual(stateValue);
        });
    });
});

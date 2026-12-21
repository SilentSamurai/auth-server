import {createPublicKey, verify as verifySignature} from "crypto";
import {SharedTestFixture} from "./shared-test.fixture";
import {TokenFixture} from "./token.fixture";
import {expect2xx, generateAlias} from "./api-client/client";
import {ClientEntityClient} from "./api-client/client-entity-client";
import {TenantClient} from "./api-client/tenant-client";
import {AdminTenantClient} from "./api-client/admin-tenant-client";

/**
 * Integration tests for opt-in ES256 / EdDSA token signing (PR 3).
 *
 * A tenant opts in by rotating its keys with an `algorithm`
 * (PUT /api/admin/tenant/:tenantId/keys). After that:
 * - it keeps a current RS256 key: ID tokens are always RS256
 *   (OIDC Core 1.0 §15.1, OIDC Discovery 1.0 §3)
 * - access tokens are signed with the opted-in key
 * - both keys are published in the JWKS and tokens verify against them
 * - the verification dispatch rejects alg swaps and tampered signatures
 * - rotating again keeps superseded keys verifying inside the overlap window
 *
 * Every tenant here is created by this suite, so nothing is shared with other suites.
 */
describe('Opt-in ES256 / EdDSA token signing', () => {
    let app: SharedTestFixture;
    let tokenFixture: TokenFixture;
    let adminAccessToken: string;
    let tenantClient: TenantClient;
    let clientEntityClient: ClientEntityClient;
    let adminTenantClient: AdminTenantClient;

    const TEST_PASSWORD = 'admin9000';
    const REDIRECT_URI = 'https://signing-opt-in.example.com/callback';
    const CODE_VERIFIER = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopq';

    beforeAll(async () => {
        app = new SharedTestFixture();
        tokenFixture = new TokenFixture(app);

        const response = await tokenFixture.fetchAccessTokenFlow(
            'admin@auth.server.com',
            'admin9000',
            'auth.server.com',
        );
        adminAccessToken = response.accessToken;
        tenantClient = new TenantClient(app, adminAccessToken);
        clientEntityClient = new ClientEntityClient(app, adminAccessToken);
        adminTenantClient = new AdminTenantClient(app, adminAccessToken);
    });

    afterAll(async () => {
        await app.close();
    });

    // ─── Helpers ───

    interface TestTenant {
        id: string;
        domain: string;
        clientId: string;
        clientSecret: string;
    }

    /** Create a tenant with a confidential client_credentials client */
    async function createTenantWithClient(suffix: string): Promise<TestTenant> {
        const ts = Date.now().toString(36);
        const domain = `sao-${suffix}-${ts}.com`;
        const tenant = await tenantClient.createTenant(`sao-${suffix}`.substring(0, 20), domain);
        const result = await clientEntityClient.createClient(tenant.id, 'sao-cc', {
            alias: generateAlias('sao-cc'),
            grantTypes: 'client_credentials',
            allowedScopes: 'openid profile email',
            isPublic: false,
        });
        return {
            id: tenant.id,
            domain,
            clientId: result.client.clientId,
            clientSecret: result.clientSecret,
        };
    }

    /** Rotate a tenant's keys via the admin API, optionally choosing the algorithm */
    async function rotateKeys(tenantId: string, body?: Record<string, unknown>) {
        const request = app.getHttpServer()
            .put(`/api/admin/tenant/${tenantId}/keys`)
            .set('Authorization', `Bearer ${adminAccessToken}`)
            .set('Accept', 'application/json');
        return body ? request.send(body) : request;
    }

    async function getKeys(tenantId: string): Promise<any[]> {
        const res = await app.getHttpServer()
            .get(`/api/admin/tenant/${tenantId}/keys`)
            .set('Authorization', `Bearer ${adminAccessToken}`)
            .set('Accept', 'application/json');
        expect2xx(res);
        return res.body.keys;
    }

    async function currentKeys(tenantId: string): Promise<any[]> {
        return (await getKeys(tenantId)).filter((key: any) => key.isCurrent);
    }

    async function fetchJwks(domain: string): Promise<{ keys: any[] }> {
        const res = await app.getHttpServer().get(`/${domain}/.well-known/jwks.json`);
        expect(res.status).toEqual(200);
        return res.body;
    }

    async function issueClientCredentialsToken(tenant: TestTenant): Promise<string> {
        const res = await app.getHttpServer()
            .post('/api/oauth/token')
            .send({
                grant_type: 'client_credentials',
                client_id: tenant.clientId,
                client_secret: tenant.clientSecret,
            })
            .set('Accept', 'application/json');
        expect2xx(res);
        return res.body.access_token;
    }

    /** Call a protected endpoint; the guard runs the full verification dispatch */
    async function callProtected(token: string): Promise<{ status: number; body: any }> {
        const res = await app.getHttpServer()
            .get('/api/tenant/my/info')
            .set('Authorization', `Bearer ${token}`)
            .set('Accept', 'application/json');
        return {status: res.status, body: res.body};
    }

    function decodeJwtHeader(token: string): Record<string, any> {
        return JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString('utf-8'));
    }

    function withHeader(token: string, header: Record<string, unknown>): string {
        const parts = token.split('.');
        return `${Buffer.from(JSON.stringify(header)).toString('base64url')}.${parts[1]}.${parts[2]}`;
    }

    /** Verify a compact JWS against a published JWK the way an external resource server would */
    function verifiesWithJwk(token: string, jwk: Record<string, any>): boolean {
        const [header, payload, signature] = token.split('.');
        const {kid: _kid, use: _use, alg: _alg, ...keyMaterial} = jwk;
        const key = createPublicKey({key: keyMaterial as any, format: 'jwk'});
        const data = Buffer.from(`${header}.${payload}`, 'ascii');
        const sig = Buffer.from(signature, 'base64url');
        switch (jwk.alg) {
            case 'RS256':
                return verifySignature('sha256', data, key, sig);
            case 'ES256':
                return verifySignature('sha256', data, {key, dsaEncoding: 'ieee-p1363'}, sig);
            case 'EdDSA':
                return verifySignature(null, data, key, sig);
            default:
                throw new Error(`Unexpected JWK alg ${jwk.alg}`);
        }
    }

    // ─── Access tokens per opted-in algorithm ───

    describe.each([
        {algorithm: 'ES256', kty: 'EC', crv: 'P-256'},
        {algorithm: 'EdDSA', kty: 'OKP', crv: 'Ed25519'},
    ])('tenant opted into $algorithm', ({algorithm, kty, crv}) => {
        let tenant: TestTenant;
        let token: string;

        beforeAll(async () => {
            tenant = await createTenantWithClient(algorithm.toLowerCase());
            expect2xx(await rotateKeys(tenant.id, {algorithm}));
            token = await issueClientCredentialsToken(tenant);
        });

        it('keeps a current RS256 key next to the opted-in key', async () => {
            const algorithms = (await currentKeys(tenant.id)).map((key: any) => key.algorithm).sort();
            expect(algorithms).toEqual(['RS256', algorithm].sort());
        });

        it('signs access tokens with the opted-in key', async () => {
            const header = decodeJwtHeader(token);
            const primary = (await currentKeys(tenant.id)).find((key: any) => key.algorithm === algorithm);
            expect(header.alg).toEqual(algorithm);
            expect(header.kid).toEqual(primary.kid);
        });

        it('publishes both keys in the JWKS and the token verifies against the published key', async () => {
            const {keys} = await fetchJwks(tenant.domain);
            const header = decodeJwtHeader(token);

            const jwk = keys.find((key: any) => key.kid === header.kid);
            expect(jwk).toMatchObject({kty, crv, alg: algorithm, use: 'sig'});
            expect(jwk.d).toBeUndefined();
            expect(verifiesWithJwk(token, jwk)).toBe(true);

            expect(keys.some((key: any) => key.alg === 'RS256' && key.kty === 'RSA')).toBe(true);
        });

        it('accepts the token on a protected endpoint', async () => {
            const res = await callProtected(token);
            expect(res.status).toEqual(200);
            expect(res.body.domain).toEqual(tenant.domain);
        });

        it('rejects the token when its header alg is swapped to RS256', async () => {
            const header = decodeJwtHeader(token);
            const swapped = withHeader(token, {...header, alg: 'RS256'});
            expect((await callProtected(swapped)).status).toEqual(401);
        });

        it('rejects the token when its header points at the RS256 key', async () => {
            const header = decodeJwtHeader(token);
            const rs256Key = (await currentKeys(tenant.id)).find((key: any) => key.algorithm === 'RS256');
            const wrongKey = withHeader(token, {...header, kid: rs256Key.kid});
            expect((await callProtected(wrongKey)).status).toEqual(401);
        });

        it('rejects the token when its signature is tampered', async () => {
            const [header, payload, signature] = token.split('.');
            const sig = Buffer.from(signature, 'base64url');
            sig[0] ^= 0x01;
            const tampered = `${header}.${payload}.${sig.toString('base64url')}`;
            expect((await callProtected(tampered)).status).toEqual(401);
        });
    });

    // ─── ID tokens stay RS256 ───

    describe('ID tokens of an opted-in tenant', () => {
        let tenant: { id: string; domain: string };
        let clientId: string;
        let tokenResponse: any;

        beforeAll(async () => {
            const domain = `sao-idt-${Date.now().toString(36)}.com`;
            tenant = await tenantClient.createTenant('sao-idt', domain);
            expect2xx(await rotateKeys(tenant.id, {algorithm: 'EdDSA'}));

            const email = `sao-idt-user-${Date.now()}@example.com`;
            const addResult = await adminTenantClient.addMembers(tenant.id, [email]);
            const userId = addResult.members.find((m: any) => m.email === email).id;
            await adminTenantClient.updateMemberRoles(tenant.id, userId, ['TENANT_VIEWER']);
            await app.getHttpServer()
                .put(`/api/users/${userId}/password`)
                .set('Authorization', `Bearer ${adminAccessToken}`)
                .set('Accept', 'application/json')
                .send({password: TEST_PASSWORD, confirmPassword: TEST_PASSWORD});
            await app.getHttpServer()
                .put('/api/users/verify-user')
                .set('Authorization', `Bearer ${adminAccessToken}`)
                .set('Accept', 'application/json')
                .send({email, verify: true});

            const created = await clientEntityClient.createClient(tenant.id, 'sao-idt-client', {
                alias: generateAlias('sao-idt-client'),
                redirectUris: [REDIRECT_URI],
                allowedScopes: 'openid profile email',
                isPublic: true,
            });
            clientId = created.client.clientId;

            const authorizeParams = {
                clientId,
                redirectUri: REDIRECT_URI,
                scope: 'openid profile email',
                state: 'sao-state',
                codeChallenge: CODE_VERIFIER,
                codeChallengeMethod: 'plain',
            };
            await tokenFixture.preGrantConsentFlow(email, TEST_PASSWORD, authorizeParams);
            const code = await tokenFixture.fetchAuthCodeWithConsentFlow(email, TEST_PASSWORD, authorizeParams);

            const res = await app.getHttpServer()
                .post('/api/oauth/token')
                .send({
                    grant_type: 'authorization_code',
                    code,
                    code_verifier: CODE_VERIFIER,
                    client_id: clientId,
                    redirect_uri: REDIRECT_URI,
                })
                .set('Accept', 'application/json');
            expect2xx(res);
            tokenResponse = res.body;
        });

        it('signs the access token with EdDSA and the ID token with the RS256 key', async () => {
            expect(tokenResponse.id_token).toBeDefined();
            const keys = await currentKeys(tenant.id);
            const rs256Key = keys.find((key: any) => key.algorithm === 'RS256');
            const eddsaKey = keys.find((key: any) => key.algorithm === 'EdDSA');

            expect(decodeJwtHeader(tokenResponse.access_token)).toMatchObject({alg: 'EdDSA', kid: eddsaKey.kid});
            expect(decodeJwtHeader(tokenResponse.id_token)).toMatchObject({alg: 'RS256', kid: rs256Key.kid});

            const {keys: jwks} = await fetchJwks(tenant.domain);
            const jwk = jwks.find((key: any) => key.kid === rs256Key.kid);
            expect(verifiesWithJwk(tokenResponse.id_token, jwk)).toBe(true);
        });

        it('accepts the RS256 ID token as id_token_hint on logout', async () => {
            const res = await app.getHttpServer()
                .get(`/api/oauth/logout?id_token_hint=${encodeURIComponent(tokenResponse.id_token)}`)
                .redirects(0);
            expect(res.status).toEqual(302);
        });

        it('advertises only RS256 as the ID token signing algorithm in discovery', async () => {
            const res = await app.getHttpServer()
                .get(`/${tenant.domain}/.well-known/openid-configuration`);
            expect(res.status).toEqual(200);
            expect(res.body.id_token_signing_alg_values_supported).toEqual(['RS256']);
        });
    });

    // ─── Rotation ───

    describe('rotation', () => {
        it('returns to the configured default (RS256) and keeps earlier tokens verifying', async () => {
            const tenant = await createTenantWithClient('back');
            expect2xx(await rotateKeys(tenant.id, {algorithm: 'ES256'}));
            const es256Token = await issueClientCredentialsToken(tenant);
            expect(decodeJwtHeader(es256Token).alg).toEqual('ES256');

            // No algorithm → TOKEN_SIGNING_ALGORITHM (RS256 in .env.testing)
            expect2xx(await rotateKeys(tenant.id));
            const algorithms = (await currentKeys(tenant.id)).map((key: any) => key.algorithm);
            expect(algorithms).toEqual(['RS256']);

            const rs256Token = await issueClientCredentialsToken(tenant);
            expect(decodeJwtHeader(rs256Token).alg).toEqual('RS256');

            // The superseded ES256 key stays published and keeps verifying
            const {keys} = await fetchJwks(tenant.domain);
            expect(keys.map((key: any) => key.kid)).toContain(decodeJwtHeader(es256Token).kid);
            expect((await callProtected(es256Token)).status).toEqual(200);
            expect((await callProtected(rs256Token)).status).toEqual(200);
        });

        it('does not deactivate keys inside the overlap window when an opted-in tenant rotates again', async () => {
            const tenant = await createTenantWithClient('again');
            expect2xx(await rotateKeys(tenant.id, {algorithm: 'EdDSA'}));
            const firstToken = await issueClientCredentialsToken(tenant);
            const previouslyCurrentKids = (await currentKeys(tenant.id)).map((key: any) => key.kid);
            expect(previouslyCurrentKids.length).toEqual(2);

            // Each rotation of an opted-in tenant creates two keys (RS256 + EdDSA);
            // the max-active-keys cap applies per algorithm, so nothing in the
            // overlap window is dropped.
            expect2xx(await rotateKeys(tenant.id, {algorithm: 'EdDSA'}));
            const secondToken = await issueClientCredentialsToken(tenant);
            expect(decodeJwtHeader(secondToken).kid).not.toEqual(decodeJwtHeader(firstToken).kid);

            // Both superseded keys (RS256 for ID tokens, EdDSA for access tokens)
            // are still published.
            const publishedKids = (await fetchJwks(tenant.domain)).keys.map((key: any) => key.kid);
            for (const kid of previouslyCurrentKids) {
                expect(publishedKids).toContain(kid);
            }
            expect((await callProtected(firstToken)).status).toEqual(200);
            expect((await callProtected(secondToken)).status).toEqual(200);
        });

        it('rejects unsupported algorithms without changing the keys', async () => {
            const tenant = await createTenantWithClient('bad');
            const before = (await currentKeys(tenant.id)).map((key: any) => key.kid);

            for (const algorithm of ['HS256', 'none', 'PS256', 'ML-DSA-65', 'rs256', 256]) {
                const res = await rotateKeys(tenant.id, {algorithm});
                expect(res.status).toEqual(400);
            }

            const after = (await currentKeys(tenant.id)).map((key: any) => key.kid);
            expect(after).toEqual(before);
        });
    });
});

import {createPublicKey, verify as verifySignature} from "crypto";
import {SharedTestFixture} from "./shared-test.fixture";
import {TokenFixture, pkceChallenge} from "./token.fixture";
import {expect2xx, generateAlias} from "./api-client/client";
import {ClientEntityClient} from "./api-client/client-entity-client";
import {TenantClient} from "./api-client/tenant-client";
import {AdminTenantClient} from "./api-client/admin-tenant-client";

/**
 * Integration tests for opt-in access-token signing algorithms:
 * ES256 / Ed25519 (classical, PR 3) and ML-DSA-44 / ML-DSA-65 / ML-DSA-87
 * (post-quantum, FIPS 204 / RFC 9964, PR 4).
 *
 * A tenant opts in by rotating its keys with an `algorithm`
 * (PUT /api/admin/tenant/:tenantId/keys). After that:
 * - it keeps a current RS256 key: ID tokens are RS256 for clients that
 *   register nothing else (OIDC Core 1.0 §15.1, OIDC Discovery 1.0 §3)
 * - access tokens are signed with the opted-in key
 * - both keys are published in the JWKS (ML-DSA as RFC 9964 AKP keys) and
 *   tokens verify against them offline
 * - the verification dispatch rejects alg swaps and tampered signatures
 * - access tokens fit one 8 KB request header line (nginx default)
 * - rotating again keeps superseded keys verifying inside the overlap window
 * - the tenant stores the algorithm: a rotation without one keeps it (PR 5)
 *
 * Every tenant here is created by this suite, so nothing is shared with other suites.
 */
describe('Opt-in ES256 / Ed25519 / ML-DSA token signing', () => {
    let app: SharedTestFixture;
    let tokenFixture: TokenFixture;
    let adminAccessToken: string;
    let tenantClient: TenantClient;
    let clientEntityClient: ClientEntityClient;
    let adminTenantClient: AdminTenantClient;

    const TEST_PASSWORD = 'admin9000';
    const REDIRECT_URI = 'https://signing-opt-in.example.com/callback';
    const CODE_VERIFIER = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopq';

    const ALL_ALGORITHMS = ['RS256', 'ES256', 'Ed25519', 'EdDSA', 'ML-DSA-44', 'ML-DSA-65', 'ML-DSA-87'];

    /**
     * nginx / ingress-nginx `large_client_header_buffers` defaults to `4 8k`:
     * a single request header line — `Authorization: Bearer <token>` — must
     * fit one 8 KB buffer or the request is rejected (400/494).
     */
    const HEADER_LINE_LIMIT_BYTES = 8 * 1024;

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

    function decodeJwtPayload(token: string): Record<string, any> {
        return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf-8'));
    }

    /** Size of the request header line that carries the token, CRLF included */
    function authorizationHeaderLineBytes(token: string): number {
        return Buffer.byteLength(`Authorization: Bearer ${token}\r\n`, 'ascii');
    }

    function withHeader(token: string, header: Record<string, unknown>): string {
        const parts = token.split('.');
        return `${Buffer.from(JSON.stringify(header)).toString('base64url')}.${parts[1]}.${parts[2]}`;
    }

    /** Verify a compact JWS against a published JWK the way an external resource server would */
    function verifiesWithJwk(token: string, jwk: Record<string, any>): boolean {
        const [header, payload, signature] = token.split('.');
        const {kid: _kid, use: _use, alg: _alg, ...keyMaterial} = jwk;
        // An AKP key needs its `alg`: it names the ML-DSA parameter set (RFC 9964)
        const importable = jwk.kty === 'AKP' ? {...keyMaterial, alg: jwk.alg} : keyMaterial;
        const key = createPublicKey({key: importable as any, format: 'jwk'});
        const data = Buffer.from(`${header}.${payload}`, 'ascii');
        const sig = Buffer.from(signature, 'base64url');
        switch (jwk.alg) {
            case 'RS256':
                return verifySignature('sha256', data, key, sig);
            case 'ES256':
                return verifySignature('sha256', data, {key, dsaEncoding: 'ieee-p1363'}, sig);
            case 'Ed25519':
            case 'ML-DSA-44':
            case 'ML-DSA-65':
            case 'ML-DSA-87':
                // Ed25519 and pure ML-DSA (empty context, RFC 9964) sign the input itself
                return verifySignature(null, data, key, sig);
            default:
                throw new Error(`Unexpected JWK alg ${jwk.alg}`);
        }
    }

    // ─── Access tokens per opted-in algorithm ───

    /**
     * maxTokenLength: client_credentials access token budget. ML-DSA signatures
     * alone are 3227 / 4412 / 6170 base64url characters (FIPS 204: 2420 /
     * 3309 / 4627 bytes); header + claims add ~700 characters today, so the
     * tokens measure ~3.9 / ~5.1 / ~6.9 KB. ML-DSA-87 leaves only ~1.2 KB below
     * the 8 KB header line (docs/resource-server-verification.md#token-size).
     */
    describe.each([
        {algorithm: 'ES256', jwk: {kty: 'EC', crv: 'P-256'}, maxTokenLength: 2 * 1024},
        {algorithm: 'Ed25519', jwk: {kty: 'OKP', crv: 'Ed25519'}, maxTokenLength: 2 * 1024},
        // RFC 9964 AKP keys: raw public key in `pub` (FIPS 204 sizes), `alg` required
        {algorithm: 'ML-DSA-44', jwk: {kty: 'AKP'}, publicKeyBytes: 1312, maxTokenLength: 5 * 1024},
        {algorithm: 'ML-DSA-65', jwk: {kty: 'AKP'}, publicKeyBytes: 1952, maxTokenLength: 6 * 1024},
        {algorithm: 'ML-DSA-87', jwk: {kty: 'AKP'}, publicKeyBytes: 2592, maxTokenLength: 7.5 * 1024},
    ])('tenant opted into $algorithm', ({algorithm, jwk: expectedJwk, publicKeyBytes, maxTokenLength}) => {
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
            expect(jwk).toMatchObject({...expectedJwk, alg: algorithm, use: 'sig'});
            // No private key material: `d` (RSA/EC/OKP), `priv` (AKP, RFC 9964)
            expect(jwk.d).toBeUndefined();
            expect(jwk.priv).toBeUndefined();
            if (publicKeyBytes !== undefined) {
                expect(Buffer.from(jwk.pub, 'base64url').length).toEqual(publicKeyBytes);
            }
            expect(verifiesWithJwk(token, jwk)).toBe(true);

            expect(keys.some((key: any) => key.alg === 'RS256' && key.kty === 'RSA')).toBe(true);
        });

        it('keeps the access token inside its size budget and one 8 KB header line', () => {
            expect(token.length).toBeLessThanOrEqual(maxTokenLength);
            expect(authorizationHeaderLineBytes(token)).toBeLessThanOrEqual(HEADER_LINE_LIMIT_BYTES);
        });

        it('accepts the token on a protected endpoint', async () => {
            const res = await callProtected(token);
            expect(res.status).toEqual(200);
            expect(res.body.domain).toEqual(tenant.domain);
        });

        it('reports the token active on introspection', async () => {
            const res = await app.getHttpServer()
                .post('/api/oauth/introspect')
                .send({token, client_id: tenant.clientId, client_secret: tenant.clientSecret})
                .set('Accept', 'application/json');
            expect(res.status).toEqual(200);
            expect(res.body.active).toBe(true);
            const claims = decodeJwtPayload(token);
            expect(res.body.exp).toEqual(claims.exp);
            expect(res.body.iat).toEqual(claims.iat);
        });

        it('rejects the token when its header alg is swapped to any other algorithm', async () => {
            const header = decodeJwtHeader(token);
            for (const other of ALL_ALGORITHMS.filter((candidate) => candidate !== algorithm)) {
                const swapped = withHeader(token, {...header, alg: other});
                expect((await callProtected(swapped)).status).toEqual(401);
            }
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

    // ─── ID tokens stay RS256 for clients that register nothing ───

    describe.each([
        {algorithm: 'Ed25519', suffix: 'ed'},
        // ML-DSA-87: the largest signature, so also the worst case for the size budget
        {algorithm: 'ML-DSA-87', suffix: 'pq'},
    ])('ID tokens of a tenant opted into $algorithm', ({algorithm, suffix}) => {
        let tenant: { id: string; domain: string };
        let clientId: string;
        let tokenResponse: any;

        beforeAll(async () => {
            const domain = `sao-idt-${suffix}-${Date.now().toString(36)}.com`;
            tenant = await tenantClient.createTenant(`sao-idt-${suffix}`, domain);
            expect2xx(await rotateKeys(tenant.id, {algorithm}));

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
                codeChallenge: pkceChallenge(CODE_VERIFIER),
                codeChallengeMethod: 'S256',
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

        it('signs the access token with the opted-in key and the ID token with the RS256 key', async () => {
            expect(tokenResponse.id_token).toBeDefined();
            const keys = await currentKeys(tenant.id);
            const rs256Key = keys.find((key: any) => key.algorithm === 'RS256');
            const optedInKey = keys.find((key: any) => key.algorithm === algorithm);

            expect(decodeJwtHeader(tokenResponse.access_token)).toMatchObject({alg: algorithm, kid: optedInKey.kid});
            expect(decodeJwtHeader(tokenResponse.id_token)).toMatchObject({alg: 'RS256', kid: rs256Key.kid});

            const {keys: jwks} = await fetchJwks(tenant.domain);
            const jwk = jwks.find((key: any) => key.kid === rs256Key.kid);
            expect(verifiesWithJwk(tokenResponse.id_token, jwk)).toBe(true);
        });

        it('accepts the user access token at the UserInfo endpoint', async () => {
            const res = await app.getHttpServer()
                .get('/api/oauth/userinfo')
                .set('Authorization', `Bearer ${tokenResponse.access_token}`)
                .set('Accept', 'application/json');
            expect(res.status).toEqual(200);
            expect(res.body.sub).toEqual(decodeJwtPayload(tokenResponse.access_token).sub);
        });

        it('keeps the user access token inside one 8 KB header line', () => {
            expect(authorizationHeaderLineBytes(tokenResponse.access_token))
                .toBeLessThanOrEqual(HEADER_LINE_LIMIT_BYTES);
        });

        it('accepts the RS256 ID token as id_token_hint on logout', async () => {
            const res = await app.getHttpServer()
                .get(`/api/oauth/logout?id_token_hint=${encodeURIComponent(tokenResponse.id_token)}`)
                .redirects(0);
            expect(res.status).toEqual(302);
        });

        // PR 5: clients of the tenant may register its algorithm for their ID tokens
        it('advertises RS256 and the tenant algorithm as ID token signing algorithms in discovery', async () => {
            const res = await app.getHttpServer()
                .get(`/${tenant.domain}/.well-known/openid-configuration`);
            expect(res.status).toEqual(200);
            expect(res.body.id_token_signing_alg_values_supported).toEqual(['RS256', algorithm]);
        });
    });

    // ─── Rotation ───

    describe('rotation', () => {
        it('keeps the stored algorithm on a plain rotation, returns to RS256 when asked, and keeps earlier tokens verifying', async () => {
            const tenant = await createTenantWithClient('back');
            expect2xx(await rotateKeys(tenant.id, {algorithm: 'ES256'}));
            const es256Token = await issueClientCredentialsToken(tenant);
            expect(decodeJwtHeader(es256Token).alg).toEqual('ES256');

            // No algorithm → the tenant's stored algorithm (PR 5), not TOKEN_SIGNING_ALGORITHM
            expect2xx(await rotateKeys(tenant.id));
            expect((await currentKeys(tenant.id)).map((key: any) => key.algorithm).sort()).toEqual(['ES256', 'RS256']);
            expect(decodeJwtHeader(await issueClientCredentialsToken(tenant)).alg).toEqual('ES256');

            expect2xx(await rotateKeys(tenant.id, {algorithm: 'RS256'}));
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

        it('moves an RS256 tenant to ML-DSA-65 and keeps its earlier RS256 tokens verifying', async () => {
            const tenant = await createTenantWithClient('pq');
            const rs256Token = await issueClientCredentialsToken(tenant);
            expect(decodeJwtHeader(rs256Token).alg).toEqual('RS256');

            expect2xx(await rotateKeys(tenant.id, {algorithm: 'ML-DSA-65'}));
            const algorithms = (await currentKeys(tenant.id)).map((key: any) => key.algorithm).sort();
            expect(algorithms).toEqual(['ML-DSA-65', 'RS256']);

            const mlDsaToken = await issueClientCredentialsToken(tenant);
            expect(decodeJwtHeader(mlDsaToken).alg).toEqual('ML-DSA-65');

            // The superseded RS256 key stays published next to the new keys
            const {keys} = await fetchJwks(tenant.domain);
            const oldKid = decodeJwtHeader(rs256Token).kid;
            expect(keys.find((key: any) => key.kid === oldKid)).toMatchObject({kty: 'RSA', alg: 'RS256'});
            const akp = keys.find((key: any) => key.kid === decodeJwtHeader(mlDsaToken).kid);
            expect(akp).toMatchObject({kty: 'AKP', alg: 'ML-DSA-65'});
            expect(verifiesWithJwk(mlDsaToken, akp)).toBe(true);

            expect((await callProtected(rs256Token)).status).toEqual(200);
            expect((await callProtected(mlDsaToken)).status).toEqual(200);
        });

        it('does not deactivate keys inside the overlap window when an opted-in tenant rotates again', async () => {
            const tenant = await createTenantWithClient('again');
            expect2xx(await rotateKeys(tenant.id, {algorithm: 'Ed25519'}));
            const firstToken = await issueClientCredentialsToken(tenant);
            const previouslyCurrentKids = (await currentKeys(tenant.id)).map((key: any) => key.kid);
            expect(previouslyCurrentKids.length).toEqual(2);

            // Each rotation of an opted-in tenant creates two keys (RS256 + Ed25519);
            // the max-active-keys cap applies per algorithm, so nothing in the
            // overlap window is dropped.
            expect2xx(await rotateKeys(tenant.id, {algorithm: 'Ed25519'}));
            const secondToken = await issueClientCredentialsToken(tenant);
            expect(decodeJwtHeader(secondToken).kid).not.toEqual(decodeJwtHeader(firstToken).kid);

            // Both superseded keys (RS256 for ID tokens, Ed25519 for access tokens)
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

            for (const algorithm of ['HS256', 'none', 'EdDSA', 'PS256', 'ml-dsa-65', 'ML-DSA-128', 'SLH-DSA-SHA2-128s', 'rs256', 256]) {
                const res = await rotateKeys(tenant.id, {algorithm});
                expect(res.status).toEqual(400);
            }

            const after = (await currentKeys(tenant.id)).map((key: any) => key.kid);
            expect(after).toEqual(before);
        });
    });
});

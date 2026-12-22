import {createHash, createPublicKey, randomBytes, verify as verifySignature} from "node:crypto";
import {SharedTestFixture} from "./shared-test.fixture";
import {AuthorizeParams, TokenFixture} from "./token.fixture";
import {expect2xx, generateAlias} from "./api-client/client";
import {ClientEntityClient} from "./api-client/client-entity-client";
import {TenantClient} from "./api-client/tenant-client";
import {AdminTenantClient} from "./api-client/admin-tenant-client";

/**
 * Persisted per-tenant signing algorithm and per-client ID token algorithm
 * (specs/post-quantum-signing.md, PR 5).
 *
 * Black-box, against the real server: HTTP and `node:crypto` only.
 *
 * 1. A tenant stores its signing algorithm (`signingAlgorithm` in the admin
 *    tenant API). New tenants get TOKEN_SIGNING_ALGORITHM (RS256 in
 *    .env.testing). A rotation that names an algorithm switches to it and
 *    stores it; a rotation that names none keeps the stored algorithm.
 * 2. A client can register `idTokenSignedResponseAlg` (OIDC Registration 1.0
 *    §2 `id_token_signed_response_alg`): RS256 (the default) or its tenant's
 *    algorithm, the only ones the tenant has current keys for. Its ID tokens
 *    are signed with the tenant's current key of that algorithm, `at_hash` is
 *    hashed per the algorithm (SHA-256 for RS256/ES256, SHA-512 for Ed25519,
 *    absent for ML-DSA, which has no defined hash), and `id_token_hint` is
 *    accepted only in the algorithms that client's ID tokens use.
 * 3. Discovery advertises the ID token algorithms a client of the tenant can
 *    get: ["RS256"] or ["RS256", <tenant algorithm>].
 * 4. A rotation to another algorithm is refused (409) while a client of the
 *    tenant registered the current one for its ID tokens.
 * 5. "EdDSA" is the deprecated name of Ed25519 (RFC 9864). No tenant can switch
 *    to it; a tenant already on it keeps working until it switches to Ed25519.
 */

const PASSWORD = 'admin9000';
const REDIRECT_URI = 'https://tenant-signing-algorithm.example.com/callback';

interface TestTenant {
    id: string;
    domain: string;
}

interface TestRp {
    email: string;
    clientId: string;
    authorizeParams: AuthorizeParams;
    codeVerifier: string;
}

interface TokenResponse {
    access_token: string;
    id_token?: string;
    refresh_token?: string;
}

interface AdminKey {
    kid: string;
    algorithm: string;
    keyVersion: number;
    isCurrent: boolean;
    deactivatedAt: string | null;
}

interface Jwk {
    kid: string;
    kty: string;
    alg: string;

    [member: string]: unknown;
}

function decodeHeader(token: string): Record<string, any> {
    return JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString('utf-8'));
}

function decodePayload(token: string): Record<string, any> {
    return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf-8'));
}

function sorted(values: string[]): string[] {
    return [...values].sort();
}

/** Verify a compact JWS with a published JWK, the way a relying party would */
function verifiesOffline(token: string, jwk: Jwk): boolean {
    const [header, payload, signature] = token.split('.');
    if (decodeHeader(token).alg !== jwk.alg) {
        return false;
    }
    const key = createPublicKey({key: jwk as any, format: 'jwk'});
    const data = Buffer.from(`${header}.${payload}`, 'ascii');
    const sig = Buffer.from(signature, 'base64url');
    switch (jwk.alg) {
        case 'RS256':
            return verifySignature('sha256', data, key, sig);
        case 'ES256':
            return verifySignature('sha256', data, {key, dsaEncoding: 'ieee-p1363'}, sig);
        case 'Ed25519':
        case 'EdDSA':
        case 'ML-DSA-44':
        case 'ML-DSA-65':
        case 'ML-DSA-87':
            return verifySignature(null, data, key, sig);
        default:
            throw new Error(`Unexpected JWK alg ${jwk.alg}`);
    }
}

/** at_hash: left-most half of the access token's hash, base64url (OIDC Core 1.0 §3.1.3.6) */
function atHash(accessToken: string, hash: 'sha256' | 'sha512'): string {
    const digest = createHash(hash).update(accessToken, 'ascii').digest();
    return digest.subarray(0, digest.length / 2).toString('base64url');
}

/**
 * Each algorithm a client can register, with the hash its at_hash uses:
 * SHA-256 for ES256 (RFC 7518 §3.4), SHA-512 for Ed25519 (it hashes with
 * SHA-512; what RP libraries such as oauth4webapi use), none for ML-DSA (no
 * specification defines one; at_hash is OPTIONAL from the token endpoint).
 */
const CLIENT_ID_TOKEN_ALGORITHMS: Array<{ algorithm: string; atHash: 'sha256' | 'sha512' | null }> = [
    {algorithm: 'ES256', atHash: 'sha256'},
    {algorithm: 'Ed25519', atHash: 'sha512'},
    {algorithm: 'ML-DSA-65', atHash: null},
];

describe('Tenant signing algorithm and client ID token algorithm', () => {
    let app: SharedTestFixture;
    let tokenFixture: TokenFixture;
    let adminAccessToken: string;
    let tenantClient: TenantClient;
    let clientApi: ClientEntityClient;
    let adminTenantClient: AdminTenantClient;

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
        clientApi = new ClientEntityClient(app, adminAccessToken);
        adminTenantClient = new AdminTenantClient(app, adminAccessToken);
    });

    afterAll(async () => {
        await app.close();
    });

    // ─── Setup helpers (super-admin API) ───

    async function createTenant(prefix: string): Promise<TestTenant> {
        const name = `tsa-${prefix}`.substring(0, 20);
        const domain = `tsa-${prefix}-${Date.now().toString(36)}${randomBytes(3).toString('hex')}.com`;
        const tenant = await tenantClient.createTenant(name, domain);
        return {id: tenant.id, domain};
    }

    /** A public PKCE client of the tenant with a member who already consented to it */
    async function addRp(tenant: TestTenant, idTokenSignedResponseAlg?: string): Promise<TestRp> {
        const email = `tsa-user-${Date.now().toString(36)}${randomBytes(3).toString('hex')}@example.com`;
        const added = await adminTenantClient.addMembers(tenant.id, [email]);
        const userId = added.members.find((member: any) => member.email === email).id;
        await adminTenantClient.updateMemberRoles(tenant.id, userId, ['TENANT_VIEWER']);
        expect2xx(await app.getHttpServer()
            .put(`/api/users/${userId}/password`)
            .set('Authorization', `Bearer ${adminAccessToken}`)
            .set('Accept', 'application/json')
            .send({password: PASSWORD, confirmPassword: PASSWORD}));
        expect2xx(await app.getHttpServer()
            .put('/api/users/verify-user')
            .set('Authorization', `Bearer ${adminAccessToken}`)
            .set('Accept', 'application/json')
            .send({email, verify: true}));

        const created = await createClient(tenant, idTokenSignedResponseAlg === undefined ? {} : {idTokenSignedResponseAlg});
        expect2xx(created);
        const clientId = created.body.client.clientId;

        const codeVerifier = randomBytes(32).toString('base64url');
        const authorizeParams: AuthorizeParams = {
            clientId,
            redirectUri: REDIRECT_URI,
            scope: 'openid profile email',
            state: 'tsa-state',
            codeChallenge: createHash('sha256').update(codeVerifier).digest('base64url'),
            codeChallengeMethod: 'S256',
        };
        await tokenFixture.preGrantConsentFlow(email, PASSWORD, authorizeParams);
        return {email, clientId, authorizeParams, codeVerifier};
    }

    /** POST /api/clients/create, returning the raw response */
    function createClient(tenant: TestTenant, extra: Record<string, unknown>) {
        return app.getHttpServer()
            .post('/api/clients/create')
            .set('Authorization', `Bearer ${adminAccessToken}`)
            .set('Accept', 'application/json')
            .send({
                tenantId: tenant.id,
                name: 'tsa-rp',
                alias: generateAlias('tsa-rp'),
                redirectUris: [REDIRECT_URI],
                allowedScopes: 'openid profile email',
                isPublic: true,
                ...extra,
            });
    }

    function updateClient(clientId: string, body: Record<string, unknown>) {
        return app.getHttpServer()
            .patch(`/api/clients/${clientId}`)
            .set('Authorization', `Bearer ${adminAccessToken}`)
            .set('Accept', 'application/json')
            .send(body);
    }

    // ─── API helpers ───

    function rotateKeys(tenantId: string, body?: unknown) {
        const request = app.getHttpServer()
            .put(`/api/admin/tenant/${tenantId}/keys`)
            .set('Authorization', `Bearer ${adminAccessToken}`)
            .set('Accept', 'application/json');
        return body === undefined ? request : request.send(body as any);
    }

    async function storedAlgorithm(tenantId: string): Promise<string> {
        const tenant = await adminTenantClient.getTenant(tenantId);
        return tenant.signingAlgorithm;
    }

    async function currentKeys(tenantId: string): Promise<AdminKey[]> {
        const res = await app.getHttpServer()
            .get(`/api/admin/tenant/${tenantId}/keys`)
            .set('Authorization', `Bearer ${adminAccessToken}`)
            .set('Accept', 'application/json');
        expect2xx(res);
        return (res.body.keys as AdminKey[]).filter((key) => key.isCurrent);
    }

    async function currentKey(tenantId: string, algorithm: string): Promise<AdminKey> {
        const keys = (await currentKeys(tenantId)).filter((key) => key.algorithm === algorithm);
        expect(keys).toHaveLength(1);
        return keys[0];
    }

    async function fetchJwks(domain: string): Promise<Jwk[]> {
        const res = await app.getHttpServer().get(`/${domain}/.well-known/jwks.json`);
        expect(res.status).toEqual(200);
        return res.body.keys;
    }

    async function jwkFor(domain: string, kid: string): Promise<Jwk> {
        const matches = (await fetchJwks(domain)).filter((jwk) => jwk.kid === kid);
        expect(matches).toHaveLength(1);
        return matches[0];
    }

    async function discoveredIdTokenAlgorithms(domain: string): Promise<string[]> {
        const res = await app.getHttpServer().get(`/${domain}/.well-known/openid-configuration`);
        expect(res.status).toEqual(200);
        return res.body.id_token_signing_alg_values_supported;
    }

    async function codeFlowTokens(rp: TestRp): Promise<TokenResponse> {
        const code = await tokenFixture.fetchAuthCodeWithConsentFlow(rp.email, PASSWORD, rp.authorizeParams);
        const res = await app.getHttpServer()
            .post('/api/oauth/token')
            .send({
                grant_type: 'authorization_code',
                code,
                code_verifier: rp.codeVerifier,
                client_id: rp.clientId,
                redirect_uri: REDIRECT_URI,
            })
            .set('Accept', 'application/json');
        expect2xx(res);
        expect(res.body.id_token).toBeDefined();
        return res.body;
    }

    async function refreshTokens(rp: TestRp, refreshToken: string): Promise<TokenResponse> {
        const res = await app.getHttpServer()
            .post('/api/oauth/token')
            .send({grant_type: 'refresh_token', refresh_token: refreshToken, client_id: rp.clientId})
            .set('Accept', 'application/json');
        expect2xx(res);
        expect(res.body.id_token).toBeDefined();
        return res.body;
    }

    function logout(idToken: string) {
        return app.getHttpServer()
            .get(`/api/oauth/logout?id_token_hint=${encodeURIComponent(idToken)}`)
            .redirects(0);
    }

    // ─── 1. Persisted tenant signing algorithm ───

    describe('persisted tenant signing algorithm', () => {
        let tenant: TestTenant;

        beforeAll(async () => {
            tenant = await createTenant('persist');
        });

        it('starts a new tenant on TOKEN_SIGNING_ALGORITHM (RS256) and lists it', async () => {
            expect(await storedAlgorithm(tenant.id)).toEqual('RS256');
            expect((await currentKeys(tenant.id)).map((key) => key.algorithm)).toEqual(['RS256']);

            const all = await adminTenantClient.getAllTenants();
            expect(all.find((t: any) => t.id === tenant.id).signingAlgorithm).toEqual('RS256');
        });

        it('stores the algorithm a rotation names', async () => {
            const res = await rotateKeys(tenant.id, {algorithm: 'ES256'});
            expect2xx(res);
            expect(res.body.signingAlgorithm).toEqual('ES256');

            expect(await storedAlgorithm(tenant.id)).toEqual('ES256');
            expect(sorted((await currentKeys(tenant.id)).map((key) => key.algorithm))).toEqual(['ES256', 'RS256']);
        });

        it.each([
            ['without a body', undefined],
            ['with an empty body', {}],
        ])('keeps the stored algorithm on a rotation %s', async (_label, body) => {
            const before = (await currentKeys(tenant.id)).map((key) => key.kid);

            const res = await rotateKeys(tenant.id, body);
            expect2xx(res);
            expect(res.body.signingAlgorithm).toEqual('ES256');

            const after = await currentKeys(tenant.id);
            expect(sorted(after.map((key) => key.algorithm))).toEqual(['ES256', 'RS256']);
            // A real rotation: both current keys are new
            for (const key of after) {
                expect(before).not.toContain(key.kid);
            }
            expect(await storedAlgorithm(tenant.id)).toEqual('ES256');
        });

        it('returns to RS256 only when a rotation names it, and stays there', async () => {
            expect2xx(await rotateKeys(tenant.id, {algorithm: 'RS256'}));
            expect(await storedAlgorithm(tenant.id)).toEqual('RS256');
            expect((await currentKeys(tenant.id)).map((key) => key.algorithm)).toEqual(['RS256']);

            expect2xx(await rotateKeys(tenant.id));
            expect(await storedAlgorithm(tenant.id)).toEqual('RS256');
            expect((await currentKeys(tenant.id)).map((key) => key.algorithm)).toEqual(['RS256']);
        });

        it('keeps the stored algorithm when a rotation is rejected', async () => {
            expect2xx(await rotateKeys(tenant.id, {algorithm: 'Ed25519'}));
            for (const algorithm of ['HS256', 'none', 'EdDSA', 'ml-dsa-65', '', null, 256]) {
                expect((await rotateKeys(tenant.id, {algorithm})).status).toEqual(400);
            }
            expect(await storedAlgorithm(tenant.id)).toEqual('Ed25519');
        });

        it('cannot be changed by a tenant update', async () => {
            expect2xx(await app.getHttpServer()
                .patch(`/api/admin/tenant/${tenant.id}`)
                .set('Authorization', `Bearer ${adminAccessToken}`)
                .set('Accept', 'application/json')
                .send({name: 'tsa-persist-2', signingAlgorithm: 'ML-DSA-87'}));
            expect(await storedAlgorithm(tenant.id)).toEqual('Ed25519');
            expect(sorted((await currentKeys(tenant.id)).map((key) => key.algorithm))).toEqual(['Ed25519', 'RS256']);
        });
    });

    // ─── 2 + 3. Clients that register the tenant's algorithm for ID tokens ───

    describe.each(CLIENT_ID_TOKEN_ALGORITHMS)('client registered for $algorithm ID tokens', ({algorithm, atHash: hash}) => {
        let tenant: TestTenant;
        let rp: TestRp;
        let defaultRp: TestRp;
        let tokens: TokenResponse;

        beforeAll(async () => {
            tenant = await createTenant(`cl-${algorithm.toLowerCase()}`);
            expect2xx(await rotateKeys(tenant.id, {algorithm}));
            rp = await addRp(tenant, algorithm);
            defaultRp = await addRp(tenant);
            tokens = await codeFlowTokens(rp);
        });

        it('stores the registration on the client', async () => {
            expect((await clientApi.getClient(rp.clientId)).idTokenSignedResponseAlg).toEqual(algorithm);
            expect((await clientApi.getClient(defaultRp.clientId)).idTokenSignedResponseAlg).toEqual('RS256');
        });

        it(`advertises ["RS256", "${algorithm}"] in discovery`, async () => {
            expect(await discoveredIdTokenAlgorithms(tenant.domain)).toEqual(['RS256', algorithm]);
        });

        it(`signs the ID token with the tenant's current ${algorithm} key`, async () => {
            const key = await currentKey(tenant.id, algorithm);
            expect(decodeHeader(tokens.id_token!)).toMatchObject({alg: algorithm, kid: key.kid});
            expect(verifiesOffline(tokens.id_token!, await jwkFor(tenant.domain, key.kid))).toBe(true);

            const claims = decodePayload(tokens.id_token!);
            expect(claims.aud).toEqual([rp.clientId]);
            expect(claims.sub).toEqual(decodePayload(tokens.access_token).sub);
        });

        it(hash ? `binds the ID token to the access token with a ${hash} at_hash` : 'leaves out at_hash, which has no defined hash for this algorithm', () => {
            const claims = decodePayload(tokens.id_token!);
            if (hash) {
                expect(claims.at_hash).toEqual(atHash(tokens.access_token, hash));
                // left half of a SHA-256 / SHA-512 digest, base64url: 22 / 43 characters
                expect(claims.at_hash).toHaveLength(hash === 'sha256' ? 22 : 43);
            } else {
                expect(claims).not.toHaveProperty('at_hash');
            }
        });

        it(`signs the ID token of a refresh_token grant with ${algorithm} too`, async () => {
            expect(tokens.refresh_token).toBeDefined();
            const refreshed = await refreshTokens(rp, tokens.refresh_token!);
            const key = await currentKey(tenant.id, algorithm);
            expect(decodeHeader(refreshed.id_token!)).toMatchObject({alg: algorithm, kid: key.kid});
            expect(verifiesOffline(refreshed.id_token!, await jwkFor(tenant.domain, key.kid))).toBe(true);
            if (hash) {
                expect(decodePayload(refreshed.id_token!).at_hash).toEqual(atHash(refreshed.access_token, hash));
            }
        });

        it('accepts the ID token as id_token_hint on logout', async () => {
            expect((await logout(tokens.id_token!)).status).toEqual(302);
        });

        it('keeps RS256 ID tokens for a client of the same tenant that registered nothing', async () => {
            const defaultTokens = await codeFlowTokens(defaultRp);
            const rs256 = await currentKey(tenant.id, 'RS256');
            expect(decodeHeader(defaultTokens.id_token!)).toMatchObject({alg: 'RS256', kid: rs256.kid});
            expect(decodePayload(defaultTokens.id_token!).at_hash).toEqual(atHash(defaultTokens.access_token, 'sha256'));
            // Access tokens follow the tenant's algorithm whatever the client registered
            expect(decodeHeader(defaultTokens.access_token).alg).toEqual(algorithm);
            expect((await logout(defaultTokens.id_token!)).status).toEqual(302);
        });
    });

    // ─── 2. Registration validation ───

    describe('client registration validation', () => {
        let rs256Tenant: TestTenant;
        let es256Tenant: TestTenant;

        beforeAll(async () => {
            rs256Tenant = await createTenant('val-rs');
            es256Tenant = await createTenant('val-es');
            expect2xx(await rotateKeys(es256Tenant.id, {algorithm: 'ES256'}));
        });

        it('defaults to RS256 and advertises only RS256 for an RS256 tenant', async () => {
            const res = await createClient(rs256Tenant, {});
            expect2xx(res);
            expect(res.body.client.idTokenSignedResponseAlg).toEqual('RS256');
            expect(await discoveredIdTokenAlgorithms(rs256Tenant.domain)).toEqual(['RS256']);
        });

        it.each(['ES256', 'Ed25519', 'ML-DSA-65'])('rejects %s for a tenant without a current key of it', async (algorithm) => {
            const res = await createClient(rs256Tenant, {idTokenSignedResponseAlg: algorithm});
            expect(res.status).toEqual(400);
            expect(res.body.message).toContain(algorithm);
        });

        it.each([
            ['none', 'none'],
            ['HS256 (symmetric)', 'HS256'],
            ['PS256', 'PS256'],
            ['lowercase rs256', 'rs256'],
            ['empty string', ''],
            ['number', 256],
            ['null', null],
        ])('rejects %s', async (_label, value) => {
            expect((await createClient(es256Tenant, {idTokenSignedResponseAlg: value})).status).toEqual(400);
        });

        it('allows RS256 or the tenant algorithm on update, nothing else', async () => {
            const res = await createClient(es256Tenant, {});
            expect2xx(res);
            const clientId = res.body.client.clientId;

            expect2xx(await updateClient(clientId, {idTokenSignedResponseAlg: 'ES256'}));
            expect((await clientApi.getClient(clientId)).idTokenSignedResponseAlg).toEqual('ES256');

            for (const algorithm of ['Ed25519', 'ML-DSA-44', 'none', 'HS256']) {
                expect((await updateClient(clientId, {idTokenSignedResponseAlg: algorithm})).status).toEqual(400);
            }
            expect((await clientApi.getClient(clientId)).idTokenSignedResponseAlg).toEqual('ES256');

            expect2xx(await updateClient(clientId, {idTokenSignedResponseAlg: 'RS256'}));
            expect((await clientApi.getClient(clientId)).idTokenSignedResponseAlg).toEqual('RS256');
        });
    });

    // ─── 4. Rotation guard ───

    describe('rotation while a client uses the tenant algorithm for ID tokens', () => {
        let tenant: TestTenant;
        let rp: TestRp;

        beforeAll(async () => {
            tenant = await createTenant('guard');
            expect2xx(await rotateKeys(tenant.id, {algorithm: 'ES256'}));
            rp = await addRp(tenant, 'ES256');
        });

        it.each(['ML-DSA-65', 'RS256'])('refuses to switch the tenant to %s and changes nothing', async (algorithm) => {
            const before = sorted((await currentKeys(tenant.id)).map((key) => key.kid));

            const res = await rotateKeys(tenant.id, {algorithm});
            expect(res.status).toEqual(409);
            expect(res.body.message).toContain('ES256');
            expect(res.body.message).toContain('id_token_signed_response_alg');

            expect(sorted((await currentKeys(tenant.id)).map((key) => key.kid))).toEqual(before);
            expect(await storedAlgorithm(tenant.id)).toEqual('ES256');
        });

        it('allows a rotation that keeps the algorithm; the client gets ID tokens from the new key', async () => {
            const previous = await currentKey(tenant.id, 'ES256');
            expect2xx(await rotateKeys(tenant.id));

            const key = await currentKey(tenant.id, 'ES256');
            expect(key.kid).not.toEqual(previous.kid);
            const tokens = await codeFlowTokens(rp);
            expect(decodeHeader(tokens.id_token!)).toMatchObject({alg: 'ES256', kid: key.kid});
        });

        it('switches once the client is back on RS256', async () => {
            expect2xx(await updateClient(rp.clientId, {idTokenSignedResponseAlg: 'RS256'}));
            expect2xx(await rotateKeys(tenant.id, {algorithm: 'ML-DSA-65'}));
            expect(await storedAlgorithm(tenant.id)).toEqual('ML-DSA-65');
            expect(await discoveredIdTokenAlgorithms(tenant.domain)).toEqual(['RS256', 'ML-DSA-65']);

            const tokens = await codeFlowTokens(rp);
            expect(decodeHeader(tokens.id_token!).alg).toEqual('RS256');
            expect(decodeHeader(tokens.access_token).alg).toEqual('ML-DSA-65');
        });
    });

    // ─── 2. id_token_hint algorithms ───

    describe('id_token_hint accepts the algorithms the client\'s ID tokens use', () => {
        let tenant: TestTenant;
        let rp: TestRp;
        let rs256IdToken: string;
        let es256IdToken: string;

        beforeAll(async () => {
            tenant = await createTenant('hint');
            expect2xx(await rotateKeys(tenant.id, {algorithm: 'ES256'}));
            rp = await addRp(tenant);
            rs256IdToken = (await codeFlowTokens(rp)).id_token!;
            expect2xx(await updateClient(rp.clientId, {idTokenSignedResponseAlg: 'ES256'}));
            es256IdToken = (await codeFlowTokens(rp)).id_token!;
            expect(decodeHeader(rs256IdToken).alg).toEqual('RS256');
            expect(decodeHeader(es256IdToken).alg).toEqual('ES256');
        });

        it('accepts the registered algorithm and the RS256 default', async () => {
            expect((await logout(es256IdToken)).status).toEqual(302);
            // Issued before the client registered ES256
            expect((await logout(rs256IdToken)).status).toEqual(302);
        });

        it('rejects a hint in an algorithm the client no longer uses', async () => {
            expect2xx(await updateClient(rp.clientId, {idTokenSignedResponseAlg: 'RS256'}));

            const res = await logout(es256IdToken);
            expect(res.status).toEqual(400);
            expect(res.body.error).toEqual('invalid_request');
            expect((await logout(rs256IdToken)).status).toEqual(302);
        });

        it('rejects an access token signed with the tenant algorithm as a hint', async () => {
            const tokens = await codeFlowTokens(rp);
            expect(decodeHeader(tokens.access_token).alg).toEqual('ES256');
            const res = await app.getHttpServer()
                .get(`/api/oauth/logout?client_id=${rp.clientId}&id_token_hint=${encodeURIComponent(tokens.access_token)}`)
                .redirects(0);
            expect(res.status).toEqual(400);
        });
    });

    // ─── 5. Tenants already on the deprecated EdDSA name ───

    describe('tenant already on the deprecated EdDSA name', () => {
        let tenant: TestTenant;
        let rp: TestRp;
        let eddsaAccessToken: string;

        async function protectedStatus(accessToken: string): Promise<number> {
            return (await app.getHttpServer()
                .get('/api/tenant/my/info')
                .set('Authorization', `Bearer ${accessToken}`)
                .set('Accept', 'application/json')).status;
        }

        beforeAll(async () => {
            tenant = await createTenant('legacy');
            expect2xx(await app.getHttpServer()
                .post(`/api/test-utils/tenants/${tenant.id}/signing-algorithm`)
                .send({algorithm: 'EdDSA'}));
            expect2xx(await rotateKeys(tenant.id));
            rp = await addRp(tenant, 'EdDSA');
        });

        it('keeps signing and publishing with EdDSA', async () => {
            const key = await currentKey(tenant.id, 'EdDSA');
            const jwk = await jwkFor(tenant.domain, key.kid);
            expect(jwk).toMatchObject({kty: 'OKP', crv: 'Ed25519', alg: 'EdDSA'});
            expect(await discoveredIdTokenAlgorithms(tenant.domain)).toEqual(['RS256', 'EdDSA']);

            const tokens = await codeFlowTokens(rp);
            eddsaAccessToken = tokens.access_token;
            for (const token of [tokens.access_token, tokens.id_token!]) {
                expect(decodeHeader(token)).toMatchObject({alg: 'EdDSA', kid: key.kid});
                expect(verifiesOffline(token, jwk)).toBe(true);
            }
            expect(decodePayload(tokens.id_token!).at_hash).toEqual(atHash(tokens.access_token, 'sha512'));
            expect(await protectedStatus(eddsaAccessToken)).toEqual(200);
        });

        it.each([
            ['without an algorithm', undefined],
            ['naming EdDSA', {algorithm: 'EdDSA'}],
        ])('stays on EdDSA after a rotation %s', async (_label, body) => {
            expect2xx(await rotateKeys(tenant.id, body));
            expect(await storedAlgorithm(tenant.id)).toEqual('EdDSA');
            expect(sorted((await currentKeys(tenant.id)).map((key) => key.algorithm))).toEqual(['EdDSA', 'RS256']);
        });

        it('switches to Ed25519 once no client uses EdDSA; EdDSA tokens keep verifying', async () => {
            expect((await rotateKeys(tenant.id, {algorithm: 'Ed25519'})).status).toEqual(409);
            expect2xx(await updateClient(rp.clientId, {idTokenSignedResponseAlg: 'RS256'}));
            expect2xx(await rotateKeys(tenant.id, {algorithm: 'Ed25519'}));
            expect2xx(await updateClient(rp.clientId, {idTokenSignedResponseAlg: 'Ed25519'}));

            const key = await currentKey(tenant.id, 'Ed25519');
            const jwk = await jwkFor(tenant.domain, key.kid);
            expect(jwk).toMatchObject({kty: 'OKP', crv: 'Ed25519', alg: 'Ed25519'});
            const tokens = await codeFlowTokens(rp);
            for (const token of [tokens.access_token, tokens.id_token!]) {
                expect(decodeHeader(token)).toMatchObject({alg: 'Ed25519', kid: key.kid});
                expect(verifiesOffline(token, jwk)).toBe(true);
            }

            // The superseded key keeps its own name, so its tokens stay valid
            expect(await protectedStatus(eddsaAccessToken)).toEqual(200);
            expect(await protectedStatus(tokens.access_token)).toEqual(200);
        });

        it('cannot go back to EdDSA', async () => {
            const res = await rotateKeys(tenant.id, {algorithm: 'EdDSA'});
            expect(res.status).toEqual(400);
            expect(res.body.message).toContain('Ed25519');
            expect(await storedAlgorithm(tenant.id)).toEqual('Ed25519');
            expect((await updateClient(rp.clientId, {idTokenSignedResponseAlg: 'EdDSA'})).status).toEqual(400);
        });
    });
});

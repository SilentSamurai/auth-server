import {createHash, createHmac, createPublicKey, randomBytes, verify as verifySignature} from "node:crypto";
import {SharedTestFixture} from "./shared-test.fixture";
import {AuthorizeParams, TokenFixture} from "./token.fixture";
import {expect2xx, generateAlias} from "./api-client/client";
import {ClientEntityClient} from "./api-client/client-entity-client";
import {TenantClient} from "./api-client/tenant-client";
import {AdminTenantClient} from "./api-client/admin-tenant-client";

/**
 * Acceptance tests for algorithm-agile token signing.
 *
 * Black-box: these tests only use the HTTP API and `node:crypto`, the way an
 * external relying party or resource server would. They encode the agreed
 * design (specs/post-quantum-signing.md, "Decisions"):
 *
 * 1. Signing algorithms are RS256, ES256, Ed25519, ML-DSA-44, ML-DSA-65 and
 *    ML-DSA-87 (JOSE names; ML-DSA per RFC 9964). A super admin opts a tenant
 *    into one with PUT /api/admin/tenant/:tenantId/keys {"algorithm": X};
 *    anything else is a 400 and leaves the keys untouched. The tenant stores
 *    X: a rotation without an algorithm keeps it (PR 5).
 * 2. Default tenants (TOKEN_SIGNING_ALGORITHM=RS256 in .env.testing) have one
 *    current key, RS256, and publish only RSA keys.
 * 3. An opted-in tenant has exactly two current keys, {RS256, X}. Access and
 *    technical tokens are signed with the X key, published as a public JWK
 *    and verifiable offline; the verifier binds `alg` to the key behind `kid`
 *    (RFC 8725 §3.1) and rejects everything else.
 * 4. ID tokens of a client that registered no id_token_signed_response_alg
 *    are RS256 (OIDC Core 1.0 §15.1 / §3.1.3.7, OIDC Discovery 1.0 §3):
 *    signed with the current RS256 key, `at_hash` per OIDC Core §3.1.3.6,
 *    usable as `id_token_hint`. Discovery advertises the algorithms a client
 *    of the tenant can register: ["RS256"], or ["RS256", X] for an opted-in
 *    tenant (PR 5; clients that register X are covered by
 *    tenant-signing-algorithm.integration.spec.ts).
 * 5. Rotation across algorithms keeps superseded keys published and their
 *    tokens verifying inside the overlap window. JWKS_MAX_ACTIVE_KEYS_PER_TENANT
 *    applies per algorithm and never drops a current key.
 * 6. Access tokens, ML-DSA-87 included, fit in one 8 KB header line
 *    (nginx `large_client_header_buffers 4 8k`).
 *
 * Every describe block creates its own tenants through the super-admin API.
 */

// ─── Design constants ───

const ID_TOKEN_ALGORITHM = 'RS256';

const ALL_ALGORITHMS = ['RS256', 'ES256', 'Ed25519', 'EdDSA', 'ML-DSA-44', 'ML-DSA-65', 'ML-DSA-87'];

interface OptInAlgorithm {
    algorithm: string;
    /** Members the published JWK must carry (RFC 7518 §6, RFC 8037 §2, RFC 9964) */
    jwk: Record<string, string>;
    /** Public key members and their decoded length in bytes */
    publicMembers: Record<string, number>;
}

const OPT_IN_ALGORITHMS: OptInAlgorithm[] = [
    {algorithm: 'ES256', jwk: {kty: 'EC', crv: 'P-256'}, publicMembers: {x: 32, y: 32}},
    {algorithm: 'Ed25519', jwk: {kty: 'OKP', crv: 'Ed25519'}, publicMembers: {x: 32}},
    // FIPS 204 Table 2: public key sizes 1312 / 1952 / 2592 bytes
    {algorithm: 'ML-DSA-44', jwk: {kty: 'AKP'}, publicMembers: {pub: 1312}},
    {algorithm: 'ML-DSA-65', jwk: {kty: 'AKP'}, publicMembers: {pub: 1952}},
    {algorithm: 'ML-DSA-87', jwk: {kty: 'AKP'}, publicMembers: {pub: 2592}},
];

const KTY_BY_ALGORITHM: Record<string, string> = {
    'RS256': 'RSA',
    'ES256': 'EC',
    'Ed25519': 'OKP',
    'ML-DSA-44': 'AKP',
    'ML-DSA-65': 'AKP',
    'ML-DSA-87': 'AKP',
};

/** Private or symmetric key members that must never appear in a JWKS */
const SECRET_JWK_MEMBERS = ['d', 'p', 'q', 'dp', 'dq', 'qi', 'oth', 'priv', 'seed', 'k'];

/** One header line, `Authorization: Bearer <token>`, must fit in an 8 KB buffer */
const MAX_HEADER_LINE_BYTES = 8192;

const INVALID_ALGORITHM_VALUES: Array<[string, unknown]> = [
    ['HS256 (symmetric)', 'HS256'],
    ['HS512 (symmetric)', 'HS512'],
    ['none', 'none'],
    ['None', 'None'],
    ['PS256', 'PS256'],
    ['RS512', 'RS512'],
    ['ES384', 'ES384'],
    ['ES256K', 'ES256K'],
    ['lowercase rs256', 'rs256'],
    ['lowercase es256', 'es256'],
    ['lowercase eddsa', 'eddsa'],
    ['lowercase ml-dsa-44', 'ml-dsa-44'],
    ['lowercase ml-dsa-65', 'ml-dsa-65'],
    ['lowercase ml-dsa-87', 'ml-dsa-87'],
    ['ML-DSA without a level', 'ML-DSA'],
    ['SLH-DSA-SHA2-128s', 'SLH-DSA-SHA2-128s'],
    ['SLH-DSA-SHA2-128f', 'SLH-DSA-SHA2-128f'],
    ['SLH-DSA-SHAKE-256f', 'SLH-DSA-SHAKE-256f'],
    ['ML-KEM-768 (key encapsulation, not signing)', 'ML-KEM-768'],
    ['empty string', ''],
    ['padded with whitespace', ' ES256'],
    ['number', 256],
    ['boolean', true],
    ['array', ['ES256']],
    ['object', {name: 'ES256'}],
    ['null', null],
];

// ─── Types ───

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
    use: string;

    [member: string]: unknown;
}

interface TestTenant {
    id: string;
    domain: string;
}

interface ServiceClient {
    clientId: string;
    clientSecret: string;
}

interface TestUser {
    email: string;
    authorizeParams: AuthorizeParams;
}

interface TokenResponse {
    access_token: string;
    id_token?: string;

    [field: string]: unknown;
}

// ─── Token helpers (pure) ───

function decodeHeader(token: string): Record<string, any> {
    return JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString('utf-8'));
}

function decodePayload(token: string): Record<string, any> {
    return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf-8'));
}

function encodeSegment(value: Record<string, unknown>): string {
    return Buffer.from(JSON.stringify(value)).toString('base64url');
}

function withHeader(token: string, header: Record<string, unknown>): string {
    const [, payload, signature] = token.split('.');
    return `${encodeSegment(header)}.${payload}.${signature}`;
}

function withPayload(token: string, payload: Record<string, unknown>): string {
    const [header, , signature] = token.split('.');
    return `${header}.${encodeSegment(payload)}.${signature}`;
}

function withFlippedSignatureBit(token: string): string {
    const [header, payload, signature] = token.split('.');
    const sig = Buffer.from(signature, 'base64url');
    sig[Math.floor(sig.length / 2)] ^= 0x01;
    return `${header}.${payload}.${sig.toString('base64url')}`;
}

/** An Unsecured JWS (RFC 7515 Appendix A.5): alg "none", empty signature */
function unsecured(token: string, keepKid: boolean): string {
    const {kid, ...header} = decodeHeader(token);
    const forged = keepKid ? {...header, kid, alg: 'none'} : {...header, alg: 'none'};
    return `${encodeSegment(forged)}.${token.split('.')[1]}.`;
}

/** HS256 token MACed with the published public key as the secret (RFC 8725 §2.1, key confusion) */
function keyConfusionToken(token: string, jwk: Jwk): string {
    const publicPem = createPublicKey({key: jwk as any, format: 'jwk'})
        .export({type: 'spki', format: 'pem'})
        .toString();
    const header = encodeSegment({...decodeHeader(token), alg: 'HS256'});
    const payload = token.split('.')[1];
    const mac = createHmac('sha256', publicPem).update(`${header}.${payload}`).digest('base64url');
    return `${header}.${payload}.${mac}`;
}

/**
 * Verify a compact JWS with a published JWK, as an external resource server
 * would: the header `alg` must equal the JWK `alg`, then the signature is
 * checked with the algorithm the JWK declares.
 */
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
        case 'ML-DSA-44':
        case 'ML-DSA-65':
        case 'ML-DSA-87':
            return verifySignature(null, data, key, sig);
        default:
            throw new Error(`Unexpected JWK alg ${jwk.alg}`);
    }
}

/** OIDC Core 1.0 §3.1.3.6: left-most half of the hash (SHA-256 for RS256) of the access token */
function expectedAtHash(accessToken: string): string {
    const digest = createHash('sha256').update(accessToken, 'ascii').digest();
    return digest.subarray(0, digest.length / 2).toString('base64url');
}

function headerLineBytes(token: string): number {
    return Buffer.byteLength(`Authorization: Bearer ${token}`, 'utf-8');
}

function sorted(values: string[]): string[] {
    return [...values].sort();
}

function expectNoSecretMembers(jwk: Jwk): void {
    for (const member of SECRET_JWK_MEMBERS) {
        expect({kid: jwk.kid, member, present: member in jwk}).toEqual({kid: jwk.kid, member, present: false});
    }
}

describe('Algorithm-agile token signing (design acceptance)', () => {
    const PASSWORD = 'admin9000';
    const REDIRECT_URI = 'https://signing-design-acceptance.example.com/callback';
    const CODE_VERIFIER = randomBytes(32).toString('base64url');
    const CODE_CHALLENGE = createHash('sha256').update(CODE_VERIFIER).digest('base64url');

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
        const name = `sda-${prefix}`.substring(0, 20);
        const domain = `sda-${prefix}-${Date.now().toString(36)}${randomBytes(3).toString('hex')}.com`;
        const tenant = await tenantClient.createTenant(name, domain);
        return {id: tenant.id, domain};
    }

    async function addServiceClient(tenant: TestTenant): Promise<ServiceClient> {
        const result = await clientApi.createClient(tenant.id, 'sda-service', {
            alias: generateAlias('sda-service'),
            grantTypes: 'client_credentials',
            allowedScopes: 'openid profile email',
            isPublic: false,
        });
        return {clientId: result.client.clientId, clientSecret: result.clientSecret};
    }

    /** A verified tenant member and a public PKCE client that already has consent */
    async function addUserWithPublicClient(tenant: TestTenant): Promise<TestUser> {
        const email = `sda-user-${Date.now().toString(36)}${randomBytes(3).toString('hex')}@example.com`;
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

        const created = await clientApi.createClient(tenant.id, 'sda-rp', {
            alias: generateAlias('sda-rp'),
            redirectUris: [REDIRECT_URI],
            allowedScopes: 'openid profile email',
            isPublic: true,
        });
        const authorizeParams: AuthorizeParams = {
            clientId: created.client.clientId,
            redirectUri: REDIRECT_URI,
            scope: 'openid profile email',
            state: 'sda-state',
            codeChallenge: CODE_CHALLENGE,
            codeChallengeMethod: 'S256',
        };
        await tokenFixture.preGrantConsentFlow(email, PASSWORD, authorizeParams);
        return {email, authorizeParams};
    }

    // ─── API helpers ───

    function rotateKeys(tenantId: string, body?: unknown) {
        const request = app.getHttpServer()
            .put(`/api/admin/tenant/${tenantId}/keys`)
            .set('Authorization', `Bearer ${adminAccessToken}`)
            .set('Accept', 'application/json');
        return body === undefined ? request : request.send(body as any);
    }

    async function listKeys(tenantId: string): Promise<{ keys: AdminKey[]; maxActiveKeys: number }> {
        const res = await app.getHttpServer()
            .get(`/api/admin/tenant/${tenantId}/keys`)
            .set('Authorization', `Bearer ${adminAccessToken}`)
            .set('Accept', 'application/json');
        expect2xx(res);
        return {keys: res.body.keys, maxActiveKeys: Number(res.body.maxActiveKeys)};
    }

    async function currentKeys(tenantId: string): Promise<AdminKey[]> {
        return (await listKeys(tenantId)).keys.filter((key) => key.isCurrent);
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

    async function fetchDiscovery(domain: string): Promise<Record<string, any>> {
        const res = await app.getHttpServer().get(`/${domain}/.well-known/openid-configuration`);
        expect(res.status).toEqual(200);
        return res.body;
    }

    async function clientCredentialsToken(client: ServiceClient): Promise<string> {
        const res = await app.getHttpServer()
            .post('/api/oauth/token')
            .send({
                grant_type: 'client_credentials',
                client_id: client.clientId,
                client_secret: client.clientSecret,
            })
            .set('Accept', 'application/json');
        expect2xx(res);
        return res.body.access_token;
    }

    async function authorizationCodeTokens(user: TestUser): Promise<TokenResponse> {
        const code = await tokenFixture.fetchAuthCodeWithConsentFlow(user.email, PASSWORD, user.authorizeParams);
        const res = await app.getHttpServer()
            .post('/api/oauth/token')
            .send({
                grant_type: 'authorization_code',
                code,
                code_verifier: CODE_VERIFIER,
                client_id: user.authorizeParams.clientId,
                redirect_uri: REDIRECT_URI,
            })
            .set('Accept', 'application/json');
        expect2xx(res);
        expect(res.body.access_token).toBeDefined();
        expect(res.body.id_token).toBeDefined();
        return res.body;
    }

    /** GET /api/tenant/my/info: the bearer guard runs the full verification dispatch */
    async function tenantInfoStatus(token: string): Promise<number> {
        const res = await app.getHttpServer()
            .get('/api/tenant/my/info')
            .set('Authorization', `Bearer ${token}`)
            .set('Accept', 'application/json');
        return res.status;
    }

    /** GET /api/oauth/userinfo (OIDC Core 1.0 §5.3) with a user access token */
    async function userinfoStatus(token: string): Promise<number> {
        const res = await app.getHttpServer()
            .get('/api/oauth/userinfo')
            .set('Authorization', `Bearer ${token}`)
            .set('Accept', 'application/json');
        return res.status;
    }

    async function logoutStatus(idToken: string): Promise<number> {
        const res = await app.getHttpServer()
            .get(`/api/oauth/logout?id_token_hint=${encodeURIComponent(idToken)}`)
            .redirects(0);
        return res.status;
    }

    function jwkFor(jwks: Jwk[], kid: string): Jwk {
        const matches = jwks.filter((jwk) => jwk.kid === kid);
        expect({kid, published: matches.length}).toEqual({kid, published: 1});
        return matches[0];
    }

    function publishedCountByAlgorithm(jwks: Jwk[]): Record<string, number> {
        const counts: Record<string, number> = {};
        for (const jwk of jwks) {
            counts[jwk.alg] = (counts[jwk.alg] ?? 0) + 1;
        }
        return counts;
    }

    // ─── 1. Rotation request validation ───

    describe('rotation request validation', () => {
        let tenant: TestTenant;
        let keysBefore: AdminKey[];

        beforeAll(async () => {
            tenant = await createTenant('validation');
            keysBefore = (await listKeys(tenant.id)).keys;
        });

        it.each(INVALID_ALGORITHM_VALUES)('rejects algorithm %s with 400 and leaves the keys unchanged', async (_label, algorithm) => {
            const res = await rotateKeys(tenant.id, {algorithm});
            expect(res.status).toEqual(400);

            const keysAfter = (await listKeys(tenant.id)).keys;
            expect(keysAfter).toEqual(keysBefore);
        });
    });

    // ─── 2 + 4. Default tenant: RS256 everywhere ───

    describe('default tenant (TOKEN_SIGNING_ALGORITHM=RS256)', () => {
        let tenant: TestTenant;
        let service: ServiceClient;
        let user: TestUser;
        let serviceToken: string;
        let userTokens: TokenResponse;

        beforeAll(async () => {
            tenant = await createTenant('default');
            service = await addServiceClient(tenant);
            user = await addUserWithPublicClient(tenant);
            serviceToken = await clientCredentialsToken(service);
            userTokens = await authorizationCodeTokens(user);
        });

        it('has exactly one current key, RS256', async () => {
            const keys = await currentKeys(tenant.id);
            expect(keys.map((key) => key.algorithm)).toEqual(['RS256']);
        });

        it('publishes only public RSA keys for RS256', async () => {
            const jwks = await fetchJwks(tenant.domain);
            expect(jwks.length).toBeGreaterThan(0);
            for (const jwk of jwks) {
                expect(jwk).toMatchObject({kty: 'RSA', alg: 'RS256', use: 'sig'});
                expectNoSecretMembers(jwk);
            }
            const rs256 = await currentKey(tenant.id, 'RS256');
            jwkFor(jwks, rs256.kid);
        });

        it('signs client_credentials and authorization-code access tokens with the current RS256 key', async () => {
            const rs256 = await currentKey(tenant.id, 'RS256');
            const jwk = jwkFor(await fetchJwks(tenant.domain), rs256.kid);
            for (const token of [serviceToken, userTokens.access_token]) {
                expect(decodeHeader(token)).toMatchObject({alg: 'RS256', kid: rs256.kid});
                expect(verifiesOffline(token, jwk)).toBe(true);
            }
        });

        it('accepts the access tokens on protected endpoints', async () => {
            expect(await tenantInfoStatus(serviceToken)).toEqual(200);
            expect(await tenantInfoStatus(userTokens.access_token)).toEqual(200);
            expect(await userinfoStatus(userTokens.access_token)).toEqual(200);
        });

        it('rejects an HS256 token MACed with the published RSA key (key confusion)', async () => {
            const rs256 = await currentKey(tenant.id, 'RS256');
            const jwk = jwkFor(await fetchJwks(tenant.domain), rs256.kid);
            expect(await tenantInfoStatus(keyConfusionToken(serviceToken, jwk))).toEqual(401);
        });

        it('signs the ID token with the current RS256 key and binds it to the access token (at_hash)', async () => {
            const rs256 = await currentKey(tenant.id, 'RS256');
            const idToken = userTokens.id_token!;
            expect(decodeHeader(idToken)).toMatchObject({alg: ID_TOKEN_ALGORITHM, kid: rs256.kid});
            expect(verifiesOffline(idToken, jwkFor(await fetchJwks(tenant.domain), rs256.kid))).toBe(true);
            expect(decodePayload(idToken).at_hash).toEqual(expectedAtHash(userTokens.access_token));
        });

        it('advertises exactly ["RS256"] as id_token_signing_alg_values_supported', async () => {
            const discovery = await fetchDiscovery(tenant.domain);
            expect(discovery.id_token_signing_alg_values_supported).toEqual([ID_TOKEN_ALGORITHM]);
        });

        it('accepts the ID token as id_token_hint on logout', async () => {
            expect(await logoutStatus(userTokens.id_token!)).toEqual(302);
        });

        it.each([
            ['without a body', undefined],
            ['with an empty body', {}],
            ['with an explicit RS256', {algorithm: 'RS256'}],
        ])('stays on a single RS256 key when rotated %s', async (_label, body) => {
            const before = await currentKey(tenant.id, 'RS256');
            const tokenBefore = await clientCredentialsToken(service);

            expect2xx(await rotateKeys(tenant.id, body));

            const keys = await currentKeys(tenant.id);
            expect(keys.map((key) => key.algorithm)).toEqual(['RS256']);
            expect(keys[0].kid).not.toEqual(before.kid);

            const tokenAfter = await clientCredentialsToken(service);
            expect(decodeHeader(tokenAfter)).toMatchObject({alg: 'RS256', kid: keys[0].kid});

            const jwks = await fetchJwks(tenant.domain);
            expect(jwks.every((jwk) => jwk.kty === 'RSA' && jwk.alg === 'RS256')).toBe(true);
            // The superseded key stays published and its tokens keep verifying
            expect(verifiesOffline(tokenBefore, jwkFor(jwks, before.kid))).toBe(true);
            expect(await tenantInfoStatus(tokenBefore)).toEqual(200);
            expect(await tenantInfoStatus(tokenAfter)).toEqual(200);
        });
    });

    // ─── 3 + 4 + 6. Opted-in tenants ───

    describe.each(OPT_IN_ALGORITHMS)('tenant opted into $algorithm', ({algorithm, jwk: expectedJwk, publicMembers}) => {
        let tenant: TestTenant;
        let service: ServiceClient;
        let user: TestUser;
        let serviceToken: string;
        let userTokens: TokenResponse;

        beforeAll(async () => {
            tenant = await createTenant(algorithm.toLowerCase());
            service = await addServiceClient(tenant);
            user = await addUserWithPublicClient(tenant);
            expect2xx(await rotateKeys(tenant.id, {algorithm}));
            serviceToken = await clientCredentialsToken(service);
            userTokens = await authorizationCodeTokens(user);
        });

        it('has exactly two current keys: RS256 (ID tokens) and the opted-in key', async () => {
            const keys = await currentKeys(tenant.id);
            expect(sorted(keys.map((key) => key.algorithm))).toEqual(sorted(['RS256', algorithm]));
        });

        it('signs client_credentials access tokens with the opted-in key', async () => {
            const primary = await currentKey(tenant.id, algorithm);
            expect(decodeHeader(serviceToken)).toMatchObject({alg: algorithm, kid: primary.kid});
        });

        it('signs authorization-code access tokens with the opted-in key', async () => {
            const primary = await currentKey(tenant.id, algorithm);
            expect(decodeHeader(userTokens.access_token)).toMatchObject({alg: algorithm, kid: primary.kid});
        });

        it(`publishes the opted-in key as a public ${expectedJwk.kty} JWK`, async () => {
            const primary = await currentKey(tenant.id, algorithm);
            const jwk = jwkFor(await fetchJwks(tenant.domain), primary.kid);

            expect(jwk).toMatchObject({...expectedJwk, alg: algorithm, use: 'sig', kid: primary.kid});
            for (const [member, bytes] of Object.entries(publicMembers)) {
                expect(typeof jwk[member]).toEqual('string');
                expect({member, bytes: Buffer.from(jwk[member] as string, 'base64url').length})
                    .toEqual({member, bytes});
            }
            expectNoSecretMembers(jwk);
        });

        it('publishes every key with a matching kty/alg, use "sig" and no private members', async () => {
            const jwks = await fetchJwks(tenant.domain);
            for (const jwk of jwks) {
                expect(ALL_ALGORITHMS).toContain(jwk.alg);
                expect({kid: jwk.kid, kty: jwk.kty}).toEqual({kid: jwk.kid, kty: KTY_BY_ALGORITHM[jwk.alg]});
                expect(jwk.use).toEqual('sig');
                expectNoSecretMembers(jwk);
            }
            const rs256 = await currentKey(tenant.id, 'RS256');
            expect(jwkFor(jwks, rs256.kid)).toMatchObject({kty: 'RSA', alg: 'RS256'});
        });

        it('access tokens verify offline against the published JWK', async () => {
            const primary = await currentKey(tenant.id, algorithm);
            const jwk = jwkFor(await fetchJwks(tenant.domain), primary.kid);
            expect(verifiesOffline(serviceToken, jwk)).toBe(true);
            expect(verifiesOffline(userTokens.access_token, jwk)).toBe(true);
        });

        it('accepts the access tokens on protected endpoints', async () => {
            expect(await tenantInfoStatus(serviceToken)).toEqual(200);
            expect(await tenantInfoStatus(userTokens.access_token)).toEqual(200);
            expect(await userinfoStatus(userTokens.access_token)).toEqual(200);
        });

        it('rejects the access token when its header alg is swapped to any other algorithm', async () => {
            const header = decodeHeader(serviceToken);
            for (const other of ALL_ALGORITHMS.filter((candidate) => candidate !== algorithm)) {
                const swapped = withHeader(serviceToken, {...header, alg: other});
                expect({alg: other, status: await tenantInfoStatus(swapped)}).toEqual({alg: other, status: 401});
            }
        });

        it('rejects the access token when its kid points at the current RS256 key', async () => {
            const header = decodeHeader(serviceToken);
            const rs256 = await currentKey(tenant.id, 'RS256');
            expect(await tenantInfoStatus(withHeader(serviceToken, {...header, kid: rs256.kid}))).toEqual(401);
            expect(await tenantInfoStatus(withHeader(serviceToken, {...header, kid: rs256.kid, alg: 'RS256'})))
                .toEqual(401);
        });

        it('rejects the access token when its signature or payload is tampered', async () => {
            expect(await tenantInfoStatus(withFlippedSignatureBit(serviceToken))).toEqual(401);
            const payload = decodePayload(serviceToken);
            expect(await tenantInfoStatus(withPayload(serviceToken, {...payload, exp: payload.exp + 3600})))
                .toEqual(401);
        });

        it('rejects an unsecured token (alg "none", empty signature)', async () => {
            expect(await tenantInfoStatus(unsecured(serviceToken, true))).toEqual(401);
            expect(await tenantInfoStatus(unsecured(serviceToken, false))).toEqual(401);
        });

        it('rejects an HS256 token MACed with the published key (key confusion)', async () => {
            const primary = await currentKey(tenant.id, algorithm);
            const jwk = jwkFor(await fetchJwks(tenant.domain), primary.kid);
            expect(await tenantInfoStatus(keyConfusionToken(serviceToken, jwk))).toEqual(401);
        });

        it('fits each access token in one 8 KB header line', () => {
            // Measure tokens actually signed with the opted-in algorithm
            expect(decodeHeader(serviceToken).alg).toEqual(algorithm);
            expect(decodeHeader(userTokens.access_token).alg).toEqual(algorithm);
            const sizes = {
                client_credentials: headerLineBytes(serviceToken),
                authorization_code: headerLineBytes(userTokens.access_token),
            };
            console.log(`[signing-design-acceptance] ${algorithm} "Authorization: Bearer <token>" bytes`, sizes);
            expect(sizes.client_credentials).toBeLessThan(MAX_HEADER_LINE_BYTES);
            expect(sizes.authorization_code).toBeLessThan(MAX_HEADER_LINE_BYTES);
        });

        it('signs the ID token with the current RS256 key and binds it to the access token (at_hash)', async () => {
            const rs256 = await currentKey(tenant.id, 'RS256');
            const idToken = userTokens.id_token!;
            expect(decodeHeader(idToken)).toMatchObject({alg: ID_TOKEN_ALGORITHM, kid: rs256.kid});
            expect(verifiesOffline(idToken, jwkFor(await fetchJwks(tenant.domain), rs256.kid))).toBe(true);
            expect(decodePayload(idToken).at_hash).toEqual(expectedAtHash(userTokens.access_token));
        });

        // PR 5: a client of an opted-in tenant can register the tenant's algorithm
        // for its ID tokens, so discovery lists it after the mandatory RS256.
        it(`advertises ["RS256", "${algorithm}"] as id_token_signing_alg_values_supported`, async () => {
            const discovery = await fetchDiscovery(tenant.domain);
            expect(discovery.id_token_signing_alg_values_supported).toEqual([ID_TOKEN_ALGORITHM, algorithm]);
        });

        // Last: logout ends the user's session
        it('accepts the RS256 ID token as id_token_hint on logout', async () => {
            expect(await logoutStatus(userTokens.id_token!)).toEqual(302);
        });
    });

    // ─── 5. Rotation across algorithms ───

    describe.each([
        {first: 'ML-DSA-65', second: 'ES256'},
        {first: 'ES256', second: 'Ed25519'},
    ])('rotation RS256 → $first → $second → RS256', ({first, second}) => {
        let tenant: TestTenant;
        let service: ServiceClient;
        let maxActiveKeys: number;
        /** Every access token issued so far, with the key that signed it */
        const issued: Array<{ algorithm: string; kid: string; token: string }> = [];

        async function issue(expectedAlgorithm: string): Promise<void> {
            const token = await clientCredentialsToken(service);
            const primary = await currentKey(tenant.id, expectedAlgorithm);
            expect(decodeHeader(token)).toMatchObject({alg: expectedAlgorithm, kid: primary.kid});
            issued.push({algorithm: expectedAlgorithm, kid: primary.kid, token});
        }

        async function expectIssuedTokensVerify(tokens = issued): Promise<void> {
            const jwks = await fetchJwks(tenant.domain);
            for (const {algorithm, kid, token} of tokens) {
                expect(verifiesOffline(token, jwkFor(jwks, kid))).toBe(true);
                expect({algorithm, status: await tenantInfoStatus(token)}).toEqual({algorithm, status: 200});
            }
        }

        beforeAll(async () => {
            tenant = await createTenant(`rot-${first.toLowerCase()}`);
            service = await addServiceClient(tenant);
            maxActiveKeys = (await listKeys(tenant.id)).maxActiveKeys;
            await issue('RS256');
        });

        it(`opts into ${first}; the RS256 token keeps verifying`, async () => {
            expect2xx(await rotateKeys(tenant.id, {algorithm: first}));
            expect(sorted((await currentKeys(tenant.id)).map((key) => key.algorithm))).toEqual(sorted(['RS256', first]));
            await issue(first);
            await expectIssuedTokensVerify();
        });

        it(`switches to ${second}; the RS256 and ${first} tokens keep verifying`, async () => {
            expect2xx(await rotateKeys(tenant.id, {algorithm: second}));
            expect(sorted((await currentKeys(tenant.id)).map((key) => key.algorithm))).toEqual(sorted(['RS256', second]));
            await issue(second);
            await expectIssuedTokensVerify();
        });

        // PR 5: the tenant stores its algorithm, so a plain rotation no longer
        // returns it to TOKEN_SIGNING_ALGORITHM.
        it(`keeps ${second} on a plain rotation; earlier tokens keep verifying`, async () => {
            const supersededKids = (await currentKeys(tenant.id)).map((key) => key.kid);

            expect2xx(await rotateKeys(tenant.id));
            const current = await currentKeys(tenant.id);
            expect(sorted(current.map((key) => key.algorithm))).toEqual(sorted(['RS256', second]));
            for (const key of current) {
                expect(supersededKids).not.toContain(key.kid);
            }
            await issue(second);
            await expectIssuedTokensVerify(issued.filter(({algorithm}) => algorithm !== 'RS256'));

            const jwks = await fetchJwks(tenant.domain);
            for (const kid of supersededKids) {
                jwkFor(jwks, kid);
            }
        });

        it(`returns to RS256 when a rotation names it; the ${first} and ${second} tokens keep verifying`, async () => {
            const supersededKids = (await currentKeys(tenant.id)).map((key) => key.kid);

            expect2xx(await rotateKeys(tenant.id, {algorithm: 'RS256'}));
            expect((await currentKeys(tenant.id)).map((key) => key.algorithm)).toEqual(['RS256']);
            await issue('RS256');

            // Opted-in tokens and the new RS256 token verify; the keys that were
            // current until this rotation (RS256 + the second algorithm) stay published.
            await expectIssuedTokensVerify(issued.filter(({algorithm}) => algorithm !== 'RS256'));
            await expectIssuedTokensVerify(issued.slice(-1));
            const jwks = await fetchJwks(tenant.domain);
            for (const kid of supersededKids) {
                jwkFor(jwks, kid);
            }

            // Five RS256 keys have been created by now; the cap may have dropped
            // the oldest. A token is accepted exactly when its key is published.
            const counts = publishedCountByAlgorithm(jwks);
            expect(counts['RS256']).toBeLessThanOrEqual(maxActiveKeys);
            const publishedKids = jwks.map((jwk) => jwk.kid);
            for (const {kid, token} of issued) {
                const accepted = (await tenantInfoStatus(token)) === 200;
                expect({kid, accepted}).toEqual({kid, accepted: publishedKids.includes(kid)});
            }
        });
    });

    // ─── 5. Per-algorithm key cap ───

    describe.each(['Ed25519', 'ML-DSA-44'])('key cap with repeated %s rotations', (algorithm) => {
        let tenant: TestTenant;
        let service: ServiceClient;

        beforeAll(async () => {
            tenant = await createTenant(`cap-${algorithm.toLowerCase()}`);
            service = await addServiceClient(tenant);
        });

        it('keeps at most maxActiveKeys published keys per algorithm, all current keys, and the latest superseded keys', async () => {
            const {maxActiveKeys} = await listKeys(tenant.id);
            // The cap must leave room for a current and a superseded key per algorithm
            expect(maxActiveKeys).toBeGreaterThanOrEqual(2);

            const rotations = maxActiveKeys + 1;
            const created: Record<string, number> = {RS256: 1, [algorithm]: 0};
            for (let i = 0; i < rotations; i++) {
                const previousKids = (await currentKeys(tenant.id)).map((key) => key.kid);
                const previousToken = await clientCredentialsToken(service);

                expect2xx(await rotateKeys(tenant.id, {algorithm}));
                created['RS256'] += 1;
                created[algorithm] += 1;

                const current = await currentKeys(tenant.id);
                expect(sorted(current.map((key) => key.algorithm))).toEqual(sorted(['RS256', algorithm]));

                const jwks = await fetchJwks(tenant.domain);
                // Every current key is published
                for (const key of current) {
                    jwkFor(jwks, key.kid);
                }
                // The keys superseded by this rotation are still published and still verify
                for (const kid of previousKids) {
                    jwkFor(jwks, kid);
                }
                expect(verifiesOffline(previousToken, jwkFor(jwks, decodeHeader(previousToken).kid))).toBe(true);
                expect(await tenantInfoStatus(previousToken)).toEqual(200);

                // The cap applies per algorithm; inside the overlap window it drops
                // nothing beyond what the cap requires.
                const counts = publishedCountByAlgorithm(jwks);
                for (const [alg, total] of Object.entries(created)) {
                    expect({alg, published: counts[alg] ?? 0})
                        .toEqual({alg, published: Math.min(total, maxActiveKeys)});
                }
            }

            // JWKS and the admin key list agree on which keys are active
            const {keys} = await listKeys(tenant.id);
            const activeKids = keys.filter((key) => !key.deactivatedAt).map((key) => key.kid);
            expect(sorted((await fetchJwks(tenant.domain)).map((jwk) => jwk.kid))).toEqual(sorted(activeKids));
        });
    });
});

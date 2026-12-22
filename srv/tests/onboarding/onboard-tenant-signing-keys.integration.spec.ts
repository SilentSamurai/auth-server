import {createHash, createPublicKey, randomBytes, verify as verifySignature} from "node:crypto";
import {SharedTestFixture} from "../shared-test.fixture";
import {AuthorizeParams, TokenFixture} from "../token.fixture";
import {expect2xx, generateAlias} from "../api-client/client";
import {TenantClient} from "../api-client/tenant-client";
import {AdminTenantClient} from "../api-client/admin-tenant-client";
import {ClientEntityClient} from "../api-client/client-entity-client";
import {AppClient} from "../api-client/app-client";

/**
 * Signing keys of tenants created by app onboarding
 * (POST /api/apps/:appId/onboard-customer).
 *
 * Every tenant must hold a current key set from the moment it exists
 * (specs/post-quantum-signing.md, Decisions 1–2 and 7): an RS256 key, plus a
 * key for its stored algorithm (`signingAlgorithm`, TOKEN_SIGNING_ALGORITHM
 * for new tenants) when that is not RS256, the newest current key being of
 * the stored algorithm. TOKEN_SIGNING_ALGORITHM is RS256 in .env.testing, so
 * the set is {RS256}. Onboarding without a user
 * used to create the tenant row only: no keys (empty JWKS, "No current key
 * found" on every token request and rotation), no default client, no roles.
 *
 * Black-box: HTTP API plus `node:crypto`, the way a relying party or resource
 * server verifies tokens (RFC 7515, RFC 7517, OIDC Discovery 1.0 §3).
 * The suite creates its own owner tenant and onboarded tenants; the super
 * tenant is used for setup only.
 */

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

/** Private key members that must never appear in a JWKS */
const SECRET_JWK_MEMBERS = ['d', 'p', 'q', 'dp', 'dq', 'qi', 'oth'];

function decodeHeader(token: string): Record<string, any> {
    return JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString('utf-8'));
}

function decodePayload(token: string): Record<string, any> {
    return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf-8'));
}

/**
 * Verify an RS256 compact JWS against a tenant's published JWKS, as an
 * external resource server would: pick the JWK by `kid`, require the header
 * `alg` to equal the JWK `alg` (RFC 8725 §3.1), check the signature.
 */
function verifiesAgainstJwks(token: string, jwks: Jwk[]): boolean {
    const header = decodeHeader(token);
    const jwk = jwks.find((key) => key.kid === header.kid);
    if (!jwk || header.alg !== jwk.alg || jwk.alg !== 'RS256') {
        return false;
    }
    const [encodedHeader, encodedPayload, signature] = token.split('.');
    return verifySignature(
        'sha256',
        Buffer.from(`${encodedHeader}.${encodedPayload}`, 'ascii'),
        createPublicKey({key: jwk as any, format: 'jwk'}),
        Buffer.from(signature, 'base64url'),
    );
}

describe('Onboarded tenant signing keys', () => {
    const PASSWORD = 'Onboarded9000';
    const CODE_VERIFIER = randomBytes(32).toString('base64url');
    const CODE_CHALLENGE = createHash('sha256').update(CODE_VERIFIER).digest('base64url');

    let app: SharedTestFixture;
    let tokenFixture: TokenFixture;
    let superAdminToken: string;
    let adminTenantClient: AdminTenantClient;
    let clientApi: ClientEntityClient;

    let appId: string;
    let ownerTechnicalToken: string;

    function uniqueDomain(prefix: string): string {
        return `${prefix}-${Date.now().toString(36)}${randomBytes(3).toString('hex')}.test`;
    }

    beforeAll(async () => {
        app = new SharedTestFixture();
        tokenFixture = new TokenFixture(app);

        const superAdmin = await tokenFixture.fetchAccessTokenFlow(
            'admin@auth.server.com',
            'admin9000',
            'auth.server.com',
        );
        superAdminToken = superAdmin.accessToken;
        adminTenantClient = new AdminTenantClient(app, superAdminToken);
        clientApi = new ClientEntityClient(app, superAdminToken);

        // Owner tenant with a published app and a client_credentials client:
        // onboarding takes a technical token of the app owner.
        const ownerDomain = uniqueDomain('onboard-keys-owner');
        const owner = await new TenantClient(app, superAdminToken).createTenant('onboard-keys-owner', ownerDomain);

        const appName = `onboard-keys-app-${Date.now().toString(36)}`;
        const appClient = new AppClient(app, superAdminToken);
        const createdApp = await appClient.createApp(
            owner.id, appName, 'http://localhost:9996', generateAlias(appName), 'Onboarding signing keys',
        );
        appId = createdApp.id;
        await appClient.publishApp(appId);

        const service = await tokenFixture.createConfidentialClient(superAdminToken, owner.id, 'onboard-keys-owner-cc');
        ownerTechnicalToken = (await tokenFixture.fetchClientCredentialsTokenFlow(
            service.clientId, service.clientSecret,
        )).accessToken;
    });

    afterAll(async () => {
        await app.close();
    });

    // ─── API helpers ───

    async function onboard(body: Record<string, unknown>): Promise<string> {
        const res = await app.getHttpServer()
            .post(`/api/apps/${appId}/onboard-customer`)
            .send(body)
            .set('Authorization', `Bearer ${ownerTechnicalToken}`)
            .set('Accept', 'application/json');
        expect2xx(res);
        expect(res.body.tenantId).toBeDefined();
        return res.body.tenantId;
    }

    /**
     * The tenant's current keys match its stored algorithm: {RS256} for RS256,
     * else {RS256, stored}, and the primary key (newest current key) is of the
     * stored algorithm.
     */
    async function expectCurrentKeysMatchStoredAlgorithm(tenantId: string): Promise<string> {
        const stored: string = (await adminTenantClient.getTenant(tenantId)).signingAlgorithm;
        const current = (await listKeys(tenantId))
            .filter((key) => key.isCurrent)
            .sort((a, b) => a.keyVersion - b.keyVersion);

        expect(current.map((key) => key.algorithm).sort())
            .toEqual(stored === 'RS256' ? ['RS256'] : ['RS256', stored].sort());
        expect(current[current.length - 1].algorithm).toEqual(stored);
        return stored;
    }

    async function listKeys(tenantId: string): Promise<AdminKey[]> {
        const res = await app.getHttpServer()
            .get(`/api/admin/tenant/${tenantId}/keys`)
            .set('Authorization', `Bearer ${superAdminToken}`)
            .set('Accept', 'application/json');
        expect2xx(res);
        return res.body.keys;
    }

    async function fetchJwksByPath(path: string): Promise<Jwk[]> {
        const res = await app.getHttpServer().get(path);
        expect(res.status).toEqual(200);
        return res.body.keys;
    }

    async function fetchJwks(domain: string): Promise<Jwk[]> {
        return fetchJwksByPath(`/${domain}/.well-known/jwks.json`);
    }

    async function fetchDiscovery(domain: string): Promise<Record<string, any>> {
        const res = await app.getHttpServer().get(`/${domain}/.well-known/openid-configuration`);
        expect(res.status).toEqual(200);
        return res.body;
    }

    async function clientCredentialsToken(tenantId: string, name: string): Promise<string> {
        const service = await tokenFixture.createConfidentialClient(superAdminToken, tenantId, name);
        return (await tokenFixture.fetchClientCredentialsTokenFlow(service.clientId, service.clientSecret)).accessToken;
    }

    function rotateKeys(tenantId: string) {
        return app.getHttpServer()
            .put(`/api/admin/tenant/${tenantId}/keys`)
            .set('Authorization', `Bearer ${superAdminToken}`)
            .set('Accept', 'application/json');
    }

    // ─── Onboarding without a user ───

    describe('a tenant onboarded without a user', () => {
        let tenantId: string;
        let domain: string;

        beforeAll(async () => {
            domain = uniqueDomain('onboard-keys-no-user');
            tenantId = await onboard({tenantName: 'Onboarded Without User', tenantDomain: domain});
        });

        it('has exactly one current key set: one RS256 key, version 1', async () => {
            const keys = await listKeys(tenantId);

            expect(keys.map(({algorithm, keyVersion, isCurrent, deactivatedAt}) => (
                {algorithm, keyVersion, isCurrent, deactivatedAt}
            ))).toEqual([
                {algorithm: 'RS256', keyVersion: 1, isCurrent: true, deactivatedAt: null},
            ]);
        });

        it('stores the configured default algorithm, and its current keys match it', async () => {
            expect(await expectCurrentKeysMatchStoredAlgorithm(tenantId)).toEqual('RS256');
        });

        it('publishes that key, and only its public part, in the tenant JWKS', async () => {
            const [key] = await listKeys(tenantId);
            const jwks = await fetchJwks(domain);

            expect(jwks).toHaveLength(1);
            expect(jwks[0]).toMatchObject({kid: key.kid, kty: 'RSA', alg: 'RS256', use: 'sig'});
            for (const member of SECRET_JWK_MEMBERS) {
                expect(jwks[0]).not.toHaveProperty(member);
            }
        });

        it('points discovery at that JWKS and advertises RS256 ID tokens', async () => {
            const discovery = await fetchDiscovery(domain);

            expect(discovery.issuer).toBeDefined();
            expect(discovery.id_token_signing_alg_values_supported).toEqual(['RS256']);
            const jwksUri = new URL(discovery.jwks_uri);
            expect(jwksUri.pathname).toEqual(`/${domain}/.well-known/jwks.json`);
            expect(await fetchJwksByPath(jwksUri.pathname)).toEqual(await fetchJwks(domain));
        });

        it('has the default client and the TENANT_ADMIN / TENANT_VIEWER roles, and no members', async () => {
            const clients = await adminTenantClient.getTenantClients(tenantId);
            const roles = await adminTenantClient.getTenantRoles(tenantId);
            const members = await adminTenantClient.getTenantMembers(tenantId);

            expect(clients.filter((client: any) => client.alias === domain)).toHaveLength(1);
            expect(roles.map((role: any) => role.name)).toEqual(expect.arrayContaining(['TENANT_ADMIN', 'TENANT_VIEWER']));
            expect(members.members ?? members).toHaveLength(0);
        });

        it('issues technical tokens that verify against its JWKS', async () => {
            const [key] = await listKeys(tenantId);
            const discovery = await fetchDiscovery(domain);

            const accessToken = await clientCredentialsToken(tenantId, 'onboard-keys-cc');

            expect(decodeHeader(accessToken)).toMatchObject({alg: 'RS256', kid: key.kid});
            expect(decodePayload(accessToken).iss).toEqual(discovery.issuer);
            expect(verifiesAgainstJwks(accessToken, await fetchJwks(domain))).toBe(true);
        });

        it('issues ID and access tokens through its default client that verify against its JWKS', async () => {
            const [key] = await listKeys(tenantId);
            const discovery = await fetchDiscovery(domain);
            const defaultClient = (await adminTenantClient.getTenantClients(tenantId))
                .find((client: any) => client.alias === domain);

            // A verified member with a known password (super-admin setup).
            const email = `onboard-keys-${Date.now().toString(36)}${randomBytes(3).toString('hex')}@example.com`;
            const added = await adminTenantClient.addMembers(tenantId, [email]);
            const userId = added.members.find((member: any) => member.email === email).id;
            await adminTenantClient.updateMemberRoles(tenantId, userId, ['TENANT_VIEWER']);
            expect2xx(await app.getHttpServer()
                .put(`/api/users/${userId}/password`)
                .set('Authorization', `Bearer ${superAdminToken}`)
                .set('Accept', 'application/json')
                .send({password: PASSWORD, confirmPassword: PASSWORD}));
            expect2xx(await app.getHttpServer()
                .put('/api/users/verify-user')
                .set('Authorization', `Bearer ${superAdminToken}`)
                .set('Accept', 'application/json')
                .send({email, verify: true}));

            // Authorization code + PKCE (RFC 7636) with the default client.
            const authorizeParams: AuthorizeParams = {
                clientId: domain,
                redirectUri: defaultClient.redirectUris[0],
                scope: 'openid profile email',
                state: 'onboard-keys',
                codeChallenge: CODE_CHALLENGE,
                codeChallengeMethod: 'S256',
            };
            const code = await tokenFixture.fetchAuthCodeWithConsentFlow(email, PASSWORD, authorizeParams);
            const res = await app.getHttpServer()
                .post('/api/oauth/token')
                .send({
                    grant_type: 'authorization_code',
                    code,
                    code_verifier: CODE_VERIFIER,
                    client_id: domain,
                    redirect_uri: authorizeParams.redirectUri,
                })
                .set('Accept', 'application/json');
            expect2xx(res);
            const {access_token: accessToken, id_token: idToken} = res.body;
            expect(accessToken).toBeDefined();
            expect(idToken).toBeDefined();

            const jwks = await fetchJwks(domain);
            for (const token of [accessToken, idToken]) {
                expect(decodeHeader(token)).toMatchObject({alg: 'RS256', kid: key.kid});
                expect(verifiesAgainstJwks(token, jwks)).toBe(true);
            }
            // OIDC Core 1.0 §3.1.3.7: iss matches the discovery issuer
            expect(decodePayload(idToken).iss).toEqual(discovery.issuer);
        });

        it('rotates its keys and keeps the superseded key published', async () => {
            const [before] = await listKeys(tenantId);

            expect2xx(await rotateKeys(tenantId));

            const current = (await listKeys(tenantId)).filter((key) => key.isCurrent);
            expect(current.map(({algorithm, keyVersion}) => ({algorithm, keyVersion}))).toEqual([
                {algorithm: 'RS256', keyVersion: 2},
            ]);
            await expectCurrentKeysMatchStoredAlgorithm(tenantId);
            const jwks = await fetchJwks(domain);
            expect(jwks.map((jwk) => jwk.kid).sort()).toEqual([before.kid, current[0].kid].sort());

            const accessToken = await clientCredentialsToken(tenantId, 'onboard-keys-cc-rotated');
            expect(decodeHeader(accessToken).kid).toEqual(current[0].kid);
            expect(verifiesAgainstJwks(accessToken, jwks)).toBe(true);
        });
    });

    // ─── Onboarding with a user ───

    describe('a tenant onboarded with a user', () => {
        it('has exactly one current key set: one RS256 key, version 1', async () => {
            const domain = uniqueDomain('onboard-keys-with-user');
            const tenantId = await onboard({
                tenantName: 'Onboarded With User',
                tenantDomain: domain,
                userEmail: `onboard-keys-owner-${Date.now().toString(36)}${randomBytes(3).toString('hex')}@example.com`,
                userName: 'Onboarded Owner',
            });

            const keys = await listKeys(tenantId);
            expect(keys.map(({algorithm, keyVersion, isCurrent}) => ({algorithm, keyVersion, isCurrent}))).toEqual([
                {algorithm: 'RS256', keyVersion: 1, isCurrent: true},
            ]);
            const jwks = await fetchJwks(domain);
            expect(jwks.map((jwk) => jwk.kid)).toEqual([keys[0].kid]);
            expect(await expectCurrentKeysMatchStoredAlgorithm(tenantId)).toEqual('RS256');
        });
    });
});

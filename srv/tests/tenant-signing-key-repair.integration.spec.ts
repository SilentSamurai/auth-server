import {createPublicKey, randomBytes, verify as verifySignature} from "node:crypto";
import {SharedTestFixture} from "./shared-test.fixture";
import {TokenFixture} from "./token.fixture";
import {expect2xx} from "./api-client/client";
import {AdminTenantClient} from "./api-client/admin-tenant-client";

/**
 * Startup repair of tenants created without signing keys.
 *
 * App onboarding without a user used to save only the tenant row, so those
 * tenants have no keys, default client or default roles: an empty JWKS, no
 * discovery document, and "No current key found" for every token request and
 * rotation. StartUpService runs TenantService.completeTenantsWithoutSigningKeys
 * on every boot to complete them; this suite runs the same method through the
 * test-only /api/test-utils endpoints, against tenant rows saved the way the
 * old onboarding path saved them.
 *
 * Expected after the repair (specs/post-quantum-signing.md, Decisions 1–2;
 * TOKEN_SIGNING_ALGORITHM is RS256 in .env.testing): one current key set,
 * {RS256}, published in the JWKS; discovery served with RS256 ID tokens; the
 * default client and the TENANT_ADMIN / TENANT_VIEWER roles; tokens that
 * verify against the JWKS. Running it again changes nothing.
 */

interface AdminKey {
    kid: string;
    algorithm: string;
    keyVersion: number;
    isCurrent: boolean;
}

interface Jwk {
    kid: string;
    kty: string;
    alg: string;

    [member: string]: unknown;
}

interface TestTenant {
    id: string;
    domain: string;
}

function decodeHeader(token: string): Record<string, any> {
    return JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString('utf-8'));
}

/** RS256 compact JWS checked against the JWK its `kid` names (RFC 7515, RFC 8725 §3.1) */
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

describe('Repair of tenants without signing keys', () => {
    let app: SharedTestFixture;
    let tokenFixture: TokenFixture;
    let superAdminToken: string;
    let adminTenantClient: AdminTenantClient;

    /** Created an hour ago: past the repair's grace period */
    let legacy: TestTenant;
    /** Created just now: inside the grace period, as if still being provisioned elsewhere */
    let recent: TestTenant;

    function uniqueDomain(prefix: string): string {
        return `${prefix}-${Date.now().toString(36)}${randomBytes(3).toString('hex')}.test`;
    }

    async function createTenantWithoutSigningKeys(prefix: string, createdAt?: Date): Promise<TestTenant> {
        const res = await app.getHttpServer()
            .post('/api/test-utils/tenants/without-signing-keys')
            .send({name: prefix, domain: uniqueDomain(prefix), createdAt: createdAt?.toISOString()})
            .set('Accept', 'application/json');
        expect2xx(res);
        return res.body;
    }

    async function runRepair(): Promise<string[]> {
        const res = await app.getHttpServer()
            .post('/api/test-utils/tenants/complete-without-signing-keys')
            .set('Accept', 'application/json');
        expect2xx(res);
        return res.body.completed.map((tenant: TestTenant) => tenant.id);
    }

    async function listKeys(tenantId: string): Promise<AdminKey[]> {
        const res = await app.getHttpServer()
            .get(`/api/admin/tenant/${tenantId}/keys`)
            .set('Authorization', `Bearer ${superAdminToken}`)
            .set('Accept', 'application/json');
        expect2xx(res);
        return res.body.keys;
    }

    async function fetchJwks(domain: string): Promise<Jwk[]> {
        const res = await app.getHttpServer().get(`/${domain}/.well-known/jwks.json`);
        expect(res.status).toEqual(200);
        return res.body.keys;
    }

    function discovery(domain: string) {
        return app.getHttpServer().get(`/${domain}/.well-known/openid-configuration`);
    }

    function rotateKeys(tenantId: string) {
        return app.getHttpServer()
            .put(`/api/admin/tenant/${tenantId}/keys`)
            .set('Authorization', `Bearer ${superAdminToken}`)
            .set('Accept', 'application/json');
    }

    async function baseline(tenant: TestTenant) {
        const keys = await listKeys(tenant.id);
        const clients = await adminTenantClient.getTenantClients(tenant.id);
        const roles = await adminTenantClient.getTenantRoles(tenant.id);
        return {
            keys: keys.map(({kid, algorithm, keyVersion, isCurrent}) => ({kid, algorithm, keyVersion, isCurrent})),
            defaultClients: clients.filter((client: any) => client.alias === tenant.domain).map((client: any) => client.clientId),
            roles: roles.map((role: any) => role.name).sort(),
        };
    }

    beforeAll(async () => {
        app = new SharedTestFixture();
        tokenFixture = new TokenFixture(app);
        superAdminToken = (await tokenFixture.fetchAccessTokenFlow(
            'admin@auth.server.com',
            'admin9000',
            'auth.server.com',
        )).accessToken;
        adminTenantClient = new AdminTenantClient(app, superAdminToken);

        legacy = await createTenantWithoutSigningKeys('key-repair-legacy', new Date(Date.now() - 60 * 60 * 1000));
        recent = await createTenantWithoutSigningKeys('key-repair-recent');
    });

    afterAll(async () => {
        await adminTenantClient.deleteTenant(recent.id);
        await app.close();
    });

    it('starts from the broken state: empty JWKS, no discovery, rotation fails', async () => {
        expect(await fetchJwks(legacy.domain)).toEqual([]);
        expect((await discovery(legacy.domain)).status).toEqual(404);

        const rotation = await rotateKeys(legacy.id);
        expect(rotation.status).toEqual(404);
        expect(rotation.body.message).toContain('No current key found');
    });

    it('completes the tenant past the grace period and leaves the recent one alone', async () => {
        const completed = await runRepair();

        expect(completed).toContain(legacy.id);
        expect(completed).not.toContain(recent.id);
        expect(await fetchJwks(recent.domain)).toEqual([]);
    });

    it('gives it exactly one current key set, {RS256}, published in its JWKS', async () => {
        const keys = await listKeys(legacy.id);

        expect(keys.map(({algorithm, keyVersion, isCurrent}) => ({algorithm, keyVersion, isCurrent}))).toEqual([
            {algorithm: 'RS256', keyVersion: 1, isCurrent: true},
        ]);
        const jwks = await fetchJwks(legacy.domain);
        expect(jwks).toHaveLength(1);
        expect(jwks[0]).toMatchObject({kid: keys[0].kid, kty: 'RSA', alg: 'RS256', use: 'sig'});
    });

    it('gives it the default client, so discovery is served and points at its JWKS', async () => {
        const res = await discovery(legacy.domain);

        expect(res.status).toEqual(200);
        expect(res.body.id_token_signing_alg_values_supported).toEqual(['RS256']);
        expect(new URL(res.body.jwks_uri).pathname).toEqual(`/${legacy.domain}/.well-known/jwks.json`);
    });

    it('gives it the TENANT_ADMIN and TENANT_VIEWER roles', async () => {
        expect((await baseline(legacy)).roles).toEqual(['TENANT_ADMIN', 'TENANT_VIEWER']);
    });

    it('lets it issue tokens that verify against its JWKS, and rotate its keys', async () => {
        const [key] = await listKeys(legacy.id);
        const service = await tokenFixture.createConfidentialClient(superAdminToken, legacy.id, 'key-repair-cc');
        const {accessToken} = await tokenFixture.fetchClientCredentialsTokenFlow(service.clientId, service.clientSecret);

        expect(decodeHeader(accessToken)).toMatchObject({alg: 'RS256', kid: key.kid});
        expect(verifiesAgainstJwks(accessToken, await fetchJwks(legacy.domain))).toBe(true);

        expect2xx(await rotateKeys(legacy.id));
        expect((await listKeys(legacy.id)).filter((k) => k.isCurrent).map((k) => k.keyVersion)).toEqual([2]);
    });

    it('changes nothing when it runs again', async () => {
        const before = await baseline(legacy);

        expect(await runRepair()).not.toContain(legacy.id);

        expect(await baseline(legacy)).toEqual(before);
        expect(before.defaultClients).toHaveLength(1);
    });
});

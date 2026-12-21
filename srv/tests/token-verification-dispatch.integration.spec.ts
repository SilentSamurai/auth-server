import {SharedTestFixture} from "./shared-test.fixture";
import {TokenFixture} from "./token.fixture";
import {TenantClient} from "./api-client/tenant-client";
import {ClientEntityClient} from "./api-client/client-entity-client";
import {expect2xx, generateAlias} from "./api-client/client";

/**
 * Integration tests for algorithm-aware token verification (PR 2).
 *
 * POST /api/oauth/verify must:
 * - accept tokens signed with the tenant's current key (alg matches key record)
 * - reject tokens whose header alg was tampered with
 * - reject tokens without a kid header
 *
 * Each rejection test first verifies the untampered token through the same
 * endpoint with the same client, so the rejection can only come from the
 * header change and not from the token type or the calling client.
 */
describe('Token verification dispatch', () => {
    let app: SharedTestFixture;
    let adminAccessToken: string;
    let tenantClient: TenantClient;
    let clientEntityClient: ClientEntityClient;

    beforeAll(async () => {
        app = new SharedTestFixture();
        const tokenFixture = new TokenFixture(app);

        const response = await tokenFixture.fetchAccessTokenFlow(
            "admin@auth.server.com",
            "admin9000",
            "auth.server.com",
        );
        adminAccessToken = response.accessToken;
        tenantClient = new TenantClient(app, adminAccessToken);
        clientEntityClient = new ClientEntityClient(app, adminAccessToken);
    });

    afterAll(async () => {
        await app.close();
    });

    /** Helper: create a tenant with a confidential client for client_credentials */
    async function createTenantWithClient(suffix: string): Promise<{
        id: string;
        domain: string;
        clientId: string;
        clientSecret: string;
    }> {
        const ts = Date.now().toString(36);
        const domain = `tvd-${suffix}-${ts}.com`;
        const name = `tvd-${suffix}`.substring(0, 20);

        const tenant = await tenantClient.createTenant(name, domain);
        const result = await clientEntityClient.createClient(tenant.id, 'tvd-cc', {
            alias: generateAlias('tvd-cc'),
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

    /** Helper: issue a client_credentials token for the given client */
    async function issueClientCredentialsToken(clientId: string, clientSecret: string): Promise<string> {
        const res = await app.getHttpServer()
            .post('/api/oauth/token')
            .send({
                grant_type: 'client_credentials',
                client_id: clientId,
                client_secret: clientSecret,
            })
            .set('Accept', 'application/json');
        expect2xx(res);
        return res.body.access_token;
    }

    /** Helper: replace the JWT header with a modified one */
    function withHeader(token: string, header: Record<string, unknown>): string {
        const parts = token.split('.');
        const encoded = Buffer.from(JSON.stringify(header)).toString('base64url');
        return `${encoded}.${parts[1]}.${parts[2]}`;
    }

    /** Helper: decode the JWT header */
    function decodeJwtHeader(token: string): { kid?: string; alg?: string; [key: string]: any } {
        return JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString('utf-8'));
    }

    async function verifyToken(
        accessToken: string,
        clientId: string,
        clientSecret: string,
    ): Promise<{ status: number; body: any }> {
        return app.getHttpServer()
            .post('/api/oauth/verify')
            .send({
                access_token: accessToken,
                client_id: clientId,
                client_secret: clientSecret,
            })
            .set('Accept', 'application/json');
    }

    function expectInvalidToken(res: { status: number; body: any }) {
        expect(res.status).toEqual(401);
        expect(res.body.error).toEqual('invalid_token');
    }

    it('should accept tokens whose header alg matches the key algorithm', async () => {
        const tenant = await createTenantWithClient('valid');

        const token = await issueClientCredentialsToken(tenant.clientId, tenant.clientSecret);
        expect(decodeJwtHeader(token).alg).toEqual('RS256');

        // Use the token against a protected endpoint — the guard runs the full
        // algorithm-aware verification dispatch (header alg ↔ key record).
        const res = await app.getHttpServer()
            .get('/api/tenant/my/info')
            .set('Authorization', `Bearer ${token}`)
            .set('Accept', 'application/json');
        expect(res.status).toEqual(200);
        expect(res.body.domain).toEqual(tenant.domain);

        // The verify endpoint runs the same dispatch and accepts the token.
        const verifyRes = await verifyToken(token, tenant.clientId, tenant.clientSecret);
        expect(verifyRes.status).toEqual(201);
        expect(verifyRes.body.tenant.id).toEqual(tenant.id);
    });

    it('should reject tokens with a tampered header alg', async () => {
        const tenant = await createTenantWithClient('tampered-alg');

        const token = await issueClientCredentialsToken(tenant.clientId, tenant.clientSecret);
        expect((await verifyToken(token, tenant.clientId, tenant.clientSecret)).status).toEqual(201);

        const header = decodeJwtHeader(token);
        header.alg = 'PS256';
        const tampered = withHeader(token, header);

        expectInvalidToken(await verifyToken(tampered, tenant.clientId, tenant.clientSecret));
    });

    it('should reject tokens without a kid header', async () => {
        const tenant = await createTenantWithClient('missing-kid');

        const token = await issueClientCredentialsToken(tenant.clientId, tenant.clientSecret);
        expect((await verifyToken(token, tenant.clientId, tenant.clientSecret)).status).toEqual(201);

        const header = decodeJwtHeader(token);
        delete header.kid;
        const noKid = withHeader(token, header);

        expectInvalidToken(await verifyToken(noKid, tenant.clientId, tenant.clientSecret));
    });
});

import {SharedTestFixture} from "../shared-test.fixture";
import {TokenFixture} from "../token.fixture";

/**
 * Integration tests for tenant binding on POST /api/oauth/verify.
 *
 * A client may only verify access tokens issued by its own tenant, for user
 * tokens and client_credentials (technical) tokens alike. Any other token is
 * rejected with 401 invalid_token, exactly like an expired or malformed token,
 * and no security context is returned.
 *
 * Uses dedicated tenants:
 *   - verify-binding-a-test.local (admin@verify-binding-a-test.local / admin9000)
 *   - verify-binding-b-test.local (admin@verify-binding-b-test.local / admin9000)
 *
 * The super tenant is used only to create a confidential client in each tenant.
 */
describe('POST /api/oauth/verify — tenant binding', () => {
    const TENANT_A_DOMAIN = 'verify-binding-a-test.local';
    const TENANT_B_DOMAIN = 'verify-binding-b-test.local';
    const PASSWORD = 'admin9000';

    interface TenantContext {
        id: string;
        domain: string;
        adminEmail: string;
        userId: string;
        userToken: string;
        clientId: string;
        clientSecret: string;
        technicalToken: string;
    }

    let app: SharedTestFixture;
    let tokenFixture: TokenFixture;
    let tenantA: TenantContext;
    let tenantB: TenantContext;

    async function setUpTenant(domain: string, superAdminToken: string): Promise<TenantContext> {
        const adminEmail = `admin@${domain}`;

        // User token issued by the tenant's default client (password grant).
        const user = await tokenFixture.fetchAccessTokenFlow(adminEmail, PASSWORD, domain);
        expect(user.jwt.tenant.domain).toEqual(domain);
        const tenantId = user.jwt.tenant.id;

        // A separate confidential client in the same tenant, acting as the
        // resource server that calls /verify.
        const client = await tokenFixture.createConfidentialClient(
            superAdminToken,
            tenantId,
            'Verify Binding Resource Server',
        );
        const technical = await tokenFixture.fetchClientCredentialsTokenFlow(
            client.clientId,
            client.clientSecret,
        );
        expect(technical.jwt.sub).toEqual('oauth');
        expect(technical.jwt.tenant.id).toEqual(tenantId);

        return {
            id: tenantId,
            domain,
            adminEmail,
            userId: user.jwt.sub,
            userToken: user.accessToken,
            clientId: client.clientId,
            clientSecret: client.clientSecret,
            technicalToken: technical.accessToken,
        };
    }

    async function verify(accessToken: string, caller: TenantContext) {
        return app.getHttpServer()
            .post('/api/oauth/verify')
            .send({
                access_token: accessToken,
                client_id: caller.clientId,
                client_secret: caller.clientSecret,
            })
            .set('Accept', 'application/json');
    }

    function expectInvalidToken(res: { status: number; body: any }) {
        expect(res.status).toEqual(401);
        expect(res.body.error).toEqual('invalid_token');
        expect(res.body.error_description).toEqual('The access token is invalid or has expired');
        // No security context from the foreign token may leak into the error.
        expect(res.body.sub).toBeUndefined();
        expect(res.body.tenant).toBeUndefined();
        expect(res.body.tenant_id).toBeUndefined();
    }

    beforeAll(async () => {
        app = new SharedTestFixture();
        tokenFixture = new TokenFixture(app);

        const superAdmin = await tokenFixture.fetchAccessTokenFlow(
            'admin@auth.server.com',
            PASSWORD,
            'auth.server.com',
        );

        tenantA = await setUpTenant(TENANT_A_DOMAIN, superAdmin.accessToken);
        tenantB = await setUpTenant(TENANT_B_DOMAIN, superAdmin.accessToken);
        expect(tenantA.id).not.toEqual(tenantB.id);
    });

    afterAll(async () => {
        await app.close();
    });

    describe('user tokens', () => {
        it('accepts a user token issued by the calling client\'s tenant', async () => {
            const res = await verify(tenantA.userToken, tenantA);

            expect(res.status).toEqual(201);
            expect(res.body.sub).toEqual(tenantA.userId);
            expect(res.body.email).toEqual(tenantA.adminEmail);
            expect(res.body.tenant.id).toEqual(tenantA.id);
            expect(res.body.tenant.domain).toEqual(TENANT_A_DOMAIN);
            expect(res.body.tenant_id).toEqual(tenantA.id);
        });

        it('rejects a user token issued by another tenant', async () => {
            expectInvalidToken(await verify(tenantB.userToken, tenantA));
            expectInvalidToken(await verify(tenantA.userToken, tenantB));
        });
    });

    describe('client_credentials tokens', () => {
        it('accepts a client_credentials token issued by the calling client\'s tenant', async () => {
            const res = await verify(tenantA.technicalToken, tenantA);

            expect(res.status).toEqual(201);
            expect(res.body.sub).toEqual('oauth');
            expect(res.body.grant_type).toEqual('client_credentials');
            expect(res.body.client_id).toEqual(tenantA.clientId);
            expect(res.body.tenant.id).toEqual(tenantA.id);
            expect(res.body.tenant.domain).toEqual(TENANT_A_DOMAIN);
            expect(res.body.tenant_id).toEqual(tenantA.id);
        });

        it('rejects a client_credentials token issued by another tenant', async () => {
            expectInvalidToken(await verify(tenantB.technicalToken, tenantA));
            expectInvalidToken(await verify(tenantA.technicalToken, tenantB));
        });
    });
});

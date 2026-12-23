/**
 * Who may read and change the clients and apps of a tenant.
 *
 * Two tenants (client-access-a-test.local and client-access-b-test.local), a viewer of tenant A and the
 * super admin call the same endpoints on what tenant A owns.
 */
import {SharedTestFixture} from '../shared-test.fixture';
import {TokenFixture} from '../token.fixture';
import {HelperFixture} from '../helper.fixture';
import {ClientEntityClient} from '../api-client/client-entity-client';
import {generateAlias} from '../api-client/client';

const TENANT_A = 'client-access-a-test.local';
const TENANT_B = 'client-access-b-test.local';
const PASSWORD = 'admin9000';

describe('client and app access across tenants', () => {
    let app: SharedTestFixture;
    let tokens: TokenFixture;
    let tenantAId: string;

    let adminAToken: string;
    let adminBToken: string;
    let viewerAToken: string;
    let superToken: string;

    let adminA: ClientEntityClient;
    let adminB: ClientEntityClient;
    let viewerA: ClientEntityClient;
    let superAdmin: ClientEntityClient;

    beforeAll(async () => {
        app = new SharedTestFixture();
        tokens = new TokenFixture(app);

        superToken = (await tokens.fetchAccessTokenFlow('admin@auth.server.com', PASSWORD, 'auth.server.com')).accessToken;
        const loginA = await tokens.fetchAccessTokenFlow(`admin@${TENANT_A}`, PASSWORD, TENANT_A);
        adminAToken = loginA.accessToken;
        tenantAId = loginA.jwt.tenant.id;
        adminBToken = (await tokens.fetchAccessTokenFlow(`admin@${TENANT_B}`, PASSWORD, TENANT_B)).accessToken;

        await new HelperFixture(app, superToken).addUserWithRoles(tenantAId, 'legolas@mail.com', ['TENANT_VIEWER']);
        viewerAToken = (await tokens.fetchAccessTokenFlow('legolas@mail.com', 'legolas9000', TENANT_A)).accessToken;

        adminA = new ClientEntityClient(app, adminAToken);
        adminB = new ClientEntityClient(app, adminBToken);
        viewerA = new ClientEntityClient(app, viewerAToken);
        superAdmin = new ClientEntityClient(app, superToken);
    });

    afterAll(async () => {
        await app.close();
    });

    /** Status of a client_credentials token request, the way a confidential client proves it knows its secret. */
    async function authenticate(clientId: string, clientSecret: string): Promise<number> {
        const response = await app.getHttpServer()
            .post('/api/oauth/token')
            .send({grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret});
        return response.status;
    }

    async function createConfidentialClient(name: string) {
        return adminA.createClient(tenantAId, name, {
            alias: generateAlias(name),
            allowedScopes: 'openid profile email',
            grantTypes: 'client_credentials',
        });
    }

    describe('POST /api/clients/:clientId/rotate-secret', () => {
        it.each([
            ['an admin of another tenant', () => adminB],
            ['a viewer of the same tenant', () => viewerA],
        ])('refuses %s and leaves the client as it was', async (_who, caller) => {
            const {client, clientSecret} = await createConfidentialClient('rotate refused');

            const response = await caller().post(`/api/clients/${client.clientId}/rotate-secret`).send({});

            expect(response.status).toBe(403);
            expect(response.body.clientSecret).toBeUndefined();
            expect(response.body.client).toBeUndefined();
            expect(await authenticate(client.clientId, clientSecret)).toBe(200);
        });

        it('does not turn a public client of another tenant into a confidential one', async () => {
            const {client} = await adminA.createClient(tenantAId, 'rotate public', {
                alias: generateAlias('rotate public'),
                isPublic: true,
                tokenEndpointAuthMethod: 'none',
            });

            const response = await adminB.post(`/api/clients/${client.clientId}/rotate-secret`).send({});

            expect(response.status).toBe(403);
            const after = await adminA.getClient(client.clientId);
            expect(after.isPublic).toBe(true);
            expect(after.tokenEndpointAuthMethod).toBe('none');
        });

        it.each([
            ['an admin of the tenant', () => adminA],
            ['the super admin', () => superAdmin],
        ])('gives %s a working secret and keeps the old one for the overlap', async (_who, caller) => {
            const {client, clientSecret} = await createConfidentialClient('rotate allowed');

            const rotated = await caller().rotateSecret(client.clientId);

            expect(rotated.clientSecret).not.toBe(clientSecret);
            expect(await authenticate(client.clientId, rotated.clientSecret)).toBe(200);
            expect(await authenticate(client.clientId, clientSecret)).toBe(200);
            expect(await authenticate(client.clientId, 'not-the-secret')).toBe(401);
        });

        it('answers 404 for a client that does not exist', async () => {
            const response = await adminA.post('/api/clients/00000000-0000-4000-8000-000000000000/rotate-secret').send({});
            expect(response.status).toBe(404);
        });
    });
});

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
import {AppClient} from '../api-client/app-client';
import {expect2xx, generateAlias, HttpClient} from '../api-client/client';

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

    // An app of tenant A that tenant B subscribes to. Its onboarding webhook is off: nothing has to listen.
    async function createPublishedApp(name: string) {
        const appA = new AppClient(app, adminAToken);
        const created = await appA.createApp(
            tenantAId, `${name} ${generateAlias('app')}`, 'https://app.client-access-a-test.local/', generateAlias(name), name, false,
        );
        await appA.publishApp(created.id);
        return created;
    }

    describe('token of a user who came through a subscription', () => {
        let subscriber: HttpClient;

        beforeAll(async () => {
            const subscribed = await createPublishedApp('subscriber token');
            await new AppClient(app, adminBToken).subscribeApp(subscribed.id, '');

            // The admin of B signs in to a client of A: the token is for A and carries the roles held in B.
            const login = await tokens.fetchAccessTokenFlow(`admin@${TENANT_B}`, PASSWORD, TENANT_A);
            expect(login.jwt.tenant.domain).toBe(TENANT_A);
            expect(login.jwt.roles).toContain('TENANT_ADMIN');
            subscriber = new HttpClient(app, login.accessToken);
        });

        it.each([
            '/api/tenant/my/info',
            '/api/tenant/my/members',
            '/api/tenant/my/roles',
            '/api/tenant/my/groups',
            '/api/tenant/my/credentials',
        ])('gives no access to GET %s of the app owner', async (url) => {
            expect((await subscriber.get(url)).status).toBe(403);
        });

        it('gives no right to change the app owner\'s tenant or its clients', async () => {
            expect((await subscriber.patch('/api/tenant/my').send({name: 'renamed'})).status).toBe(403);

            const {client} = await createConfidentialClient('not for subscribers');
            expect((await subscriber.patch(`/api/clients/${client.clientId}`).send({name: 'renamed'})).status).toBe(403);
            expect((await subscriber.post(`/api/clients/${client.clientId}/rotate-secret`).send({})).status).toBe(403);
        });

        it('still gives access to the user\'s own profile, claims and permissions', async () => {
            expect((await subscriber.get('/api/users/me')).body.email).toBe(`admin@${TENANT_B}`);
            expect((await subscriber.get('/api/oauth/userinfo')).status).toBe(200);
            expect((await subscriber.get('/api/v1/my/permissions')).body).toEqual([]);
        });
    });

    describe('roles that apps read from a token', () => {
        let roleOfB: { id: string };
        let asAdminB: HttpClient;

        beforeAll(async () => {
            asAdminB = new HttpClient(app, adminBToken);
            const response = await asAdminB.post('/api/tenant/my/role/own-role');
            expect2xx(response);
            roleOfB = response.body;
        });

        it('cannot be attached to an app of another tenant', async () => {
            const foreign = await createPublishedApp('role owner');

            const response = await asAdminB.patch(`/api/role/${roleOfB.id}`).send({appId: foreign.id});

            expect(response.status).toBe(400);
            expect((await asAdminB.get(`/api/role/${roleOfB.id}`)).body.role.app).toBeNull();
        });

        it.each(['some-app.other-tenant:editor', 'SUPER_ADMIN', 'TENANT_ADMIN'])(
            'cannot be created or renamed as %s by a tenant', async (name) => {
                expect((await asAdminB.post(`/api/tenant/my/role/${encodeURIComponent(name)}`)).status).toBe(400);
                expect((await asAdminB.patch(`/api/role/${roleOfB.id}`).send({name})).status).toBe(400);
                expect((await asAdminB.get(`/api/role/${roleOfB.id}`)).body.role.name).toBe('own-role');
            },
        );
    });
});

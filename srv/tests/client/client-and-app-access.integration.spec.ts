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

    describe('GET /api/clients/:clientId', () => {
        let clientId: string;

        beforeAll(async () => {
            clientId = (await createConfidentialClient('read me')).client.clientId;
        });

        it('refuses an admin of another tenant', async () => {
            const response = await adminB.getClientRaw(clientId);
            expect(response.status).toBe(403);
            expect(response.body.clientId).toBeUndefined();
        });

        it.each([
            ['an admin of the tenant', () => adminA],
            ['a viewer of the tenant', () => viewerA],
            ['the super admin', () => superAdmin],
        ])('shows the client to %s', async (_who, caller) => {
            const client = await caller().getClient(clientId);
            expect(client.clientId).toBe(clientId);
            expect(client.tenant.domain).toBe(TENANT_A);
        });

        it('lists the clients of the tenant to its viewers', async () => {
            const clients = await viewerA.getClientsByTenant('');
            expect(clients.map((c: any) => c.clientId)).toContain(clientId);
        });
    });

    describe('stored secrets of a client', () => {
        it('are in no response that contains the client', async () => {
            const created = await createConfidentialClient('no secrets');
            const clientId = created.client.clientId;
            const ownedApp = await createPublishedApp('no secrets app');
            await adminA.rotateSecret(ownedApp.clientId);
            const byDomain = [{field: 'tenantId', label: 'tenantId', operator: 'equals', value: tenantAId}];
            const asAdmin = new HttpClient(app, superToken);
            const asOwner = new HttpClient(app, adminAToken);

            const responses: Record<string, any> = {
                create: created,
                get: await adminA.getClient(clientId),
                list: await adminA.getClientsByTenant(''),
                update: await adminA.updateClient(clientId, {name: 'renamed'}),
                rotate: await adminA.rotateSecret(clientId),
                'list for the super admin': (await asAdmin.get(`/api/admin/tenant/${tenantAId}/clients`)).body,
                'search clients': (await asAdmin.post('/api/search/Clients').send({where: byDomain, expand: ['tenant']})).body,
                'search apps': (await asAdmin.post('/api/search/Apps').send({expand: ['client', 'owner'], pageSize: 1000})).body,
                'app details': (await asOwner.get(`/api/apps/${ownedApp.id}`)).body,
                'own apps': (await asOwner.get('/api/apps/my/created')).body,
                'publish app': (await asOwner.patch(`/api/apps/${ownedApp.id}/publish`)).body,
                'apps for the super admin': (await asAdmin.get(`/api/admin/tenant/${tenantAId}/apps/created`)).body,
            };

            for (const [name, body] of Object.entries(responses)) {
                const text = JSON.stringify(body);
                expect({name, mentionsClient: text.includes(clientId) || text.includes(ownedApp.id)})
                    .toEqual({name, mentionsClient: true});
                expect({name, hasSecrets: /clientSecrets|"salt"/.test(text)}).toEqual({name, hasSecrets: false});
            }
            // The new secret itself is shown once, to whoever rotates it
            expect(await authenticate(clientId, responses.rotate.clientSecret)).toBe(200);
        });
    });

    describe('GET /api/apps/:appId', () => {
        let publishedApp: any;
        let privateApp: any;

        beforeAll(async () => {
            publishedApp = await createPublishedApp('published');
            privateApp = await new AppClient(app, adminAToken).createApp(
                tenantAId, generateAlias('private'), 'https://private.client-access-a-test.local/', generateAlias('private'),
            );
        });

        it('refuses an app of another tenant that is not published', async () => {
            const response = await new HttpClient(app, adminBToken).get(`/api/apps/${privateApp.id}`);
            expect(response.status).toBe(403);
            expect(response.body.appUrl).toBeUndefined();
        });

        it('shows other tenants a published app without its configuration', async () => {
            const asB = new HttpClient(app, adminBToken);
            const fromDetails = (await asB.get(`/api/apps/${publishedApp.id}`)).body;
            const fromList = (await asB.get('/api/apps/my/available')).body.find((a: any) => a.id === publishedApp.id);

            for (const shown of [fromDetails, fromList]) {
                expect(shown).toMatchObject({id: publishedApp.id, name: publishedApp.name, appUrl: publishedApp.appUrl, isPublic: true});
                expect(Object.keys(shown)).not.toEqual(expect.arrayContaining([expect.stringMatching(/^client$|onboarding/)]));
            }
        });

        it.each([
            ['an admin of the owner', () => adminAToken],
            ['a viewer of the owner', () => viewerAToken],
            ['the super admin', () => superToken],
        ])('shows %s both apps with their client', async (_who, token) => {
            for (const {id} of [publishedApp, privateApp]) {
                expect((await new AppClient(app, token()).getAppDetails(id)).client.redirectUris).toHaveLength(1);
            }
        });

        it('answers 404 for an app that does not exist', async () => {
            const response = await new HttpClient(app, adminAToken).get('/api/apps/00000000-0000-4000-8000-000000000000');
            expect(response.status).toBe(404);
        });
    });

    describe('subscriptions of an app', () => {
        let subscribedApp: any;

        beforeAll(async () => {
            subscribedApp = await createPublishedApp('subscriptions');
            await new AppClient(app, adminBToken).subscribeApp(subscribedApp.id, '');
        });

        it('are listed to the owner of the app and the super admin', async () => {
            for (const token of [adminAToken, viewerAToken, superToken]) {
                const subscriptions = await new AppClient(app, token).getAppSubscriptions(subscribedApp.id);
                expect(subscriptions.map((s: any) => s.subscriber.domain)).toEqual([TENANT_B]);
            }
        });

        it('are not listed to a subscriber', async () => {
            const response = await new HttpClient(app, adminBToken).get(`/api/apps/subscriptions/${subscribedApp.id}`);
            expect(response.status).toBe(403);
        });

        it('stop the app from being deleted, with a clear answer', async () => {
            const appA = new AppClient(app, adminAToken);

            await expect(appA.deleteApp(subscribedApp.id)).rejects.toMatchObject({
                status: 409, body: {message: expect.stringContaining('Cannot delete app with subscriptions')},
            });

            await new AppClient(app, adminBToken).unsubscribeApp(subscribedApp.id, '');
            expect(await appA.deleteApp(subscribedApp.id)).toEqual({status: 'success'});
        });

        it('can be made and ended by an admin only, not by a viewer', async () => {
            // A viewer of A, and an app of B
            const loginB = new AppClient(app, adminBToken);
            const {tenant} = app.jwtService().decode(adminBToken) as any;
            const appOfB = await loginB.createApp(
                tenant.id, generateAlias('of-b'), 'https://app.client-access-b-test.local/', generateAlias('of-b'), 'b', false,
            );
            await loginB.publishApp(appOfB.id);

            const viewer = new HttpClient(app, viewerAToken);
            expect((await viewer.post(`/api/apps/${appOfB.id}/my/subscribe`)).status).toBe(403);

            await new AppClient(app, adminAToken).subscribeApp(appOfB.id, '');
            expect((await viewer.post(`/api/apps/${appOfB.id}/my/unsubscribe`)).status).toBe(403);
            const own = await new AppClient(app, viewerAToken).getTenantSubscriptions('');
            expect(own.map((s: any) => s.app.id)).toContain(appOfB.id);
        });

        it('cannot be made to an app that is not published', async () => {
            const unpublished = await new AppClient(app, adminAToken).createApp(
                tenantAId, generateAlias('unpublished'), 'https://unpublished.client-access-a-test.local/', generateAlias('unpublished'),
            );
            const response = await new HttpClient(app, adminBToken).post(`/api/apps/${unpublished.id}/my/subscribe`);
            expect(response.status).toBe(403);
        });

        it('fail with the reason if the app cannot be reached', async () => {
            const appA = new AppClient(app, adminAToken);
            const unreachable = await appA.createApp(
                tenantAId, generateAlias('unreachable'), 'http://localhost:1/', generateAlias('unreachable'), 'x', true,
            );
            await appA.publishApp(unreachable.id);
            const response = await new HttpClient(app, adminBToken).post(`/api/apps/${unreachable.id}/my/subscribe`);
            expect(response.status).toBe(502);
            expect(response.body.message).toContain('Onboarding request failed for app');
        });
    });

    describe('errors of the database', () => {
        it('are a 409 that names the value if it is already in use', async () => {
            const name = generateAlias('taken');
            const create = () => new HttpClient(app, adminAToken).post('/api/apps/create').send({
                tenantId: tenantAId, name, alias: generateAlias('taken'), appUrl: 'https://taken.client-access-a-test.local/',
            });
            expect((await create()).status).toBe(201);

            const response = await create();

            expect(response.status).toBe(409);
            expect(response.body.message).toBe('This name is already in use');
        });

        it('are not shown to the caller', async () => {
            // The super admin may name any column, so this one reaches the database layer and fails there
            const response = await new HttpClient(app, superToken).post('/api/search/Clients')
                .send({where: [{field: 'noSuchColumn', label: '', operator: 'equals', value: 'x'}]});

            expect(response.status).toBe(500);
            expect(response.body.message).toBe('An unexpected error occurred. Please try again later.');
            expect(JSON.stringify(response.body)).not.toContain('noSuchColumn');
        });
    });

    describe('redirect URIs of a client', () => {
        const create = (redirectUri: string) => adminA.post('/api/clients/create').send({
            tenantId: tenantAId, name: 'redirect uri', alias: generateAlias('redirect-uri'), redirectUris: [redirectUri],
        });

        it.each([
            'https://app.example.com/callback',
            'http://localhost:3000/callback',
            'http://127.0.0.1:51004/callback',
            'http://[::1]:51004/callback',
            'com.example.app:/oauth2redirect/example-provider',
        ])('can be %s', async (redirectUri) => {
            const response = await create(redirectUri);
            expect(response.status).toBe(201);
            expect(response.body.client.redirectUris).toEqual([redirectUri]);

            const updated = await adminA.updateClient(response.body.client.clientId, {redirectUris: [redirectUri]});
            expect(updated.redirectUris).toEqual([redirectUri]);
        });

        it.each([
            'javascript:void(0)',
            'JaVaScRiPt:void(0)',
            'java\nscript:void(0)',
            ' javascript:void(0)',
            'data:text/html,x',
            'vbscript:x',
            'file:///etc/hosts',
            'myapp://callback',
            'http://app.example.com/callback',
            'http://localhost.example.com/callback',
            '//app.example.com/callback',
            'app.example.com:8080/callback',
            'https://app.example.com/callback#fragment',
            'not a url',
            '',
        ])('cannot be %j', async (redirectUri) => {
            const response = await create(redirectUri);
            expect(response.status).toBe(400);
            expect(response.body.message).toContain('redirectUri');

            const {client} = (await create('https://app.example.com/callback')).body;
            const update = await adminA.patch(`/api/clients/${client.clientId}`).send({redirectUris: [redirectUri]});
            expect(update.status).toBe(400);
        });
    });

    describe('a member who had no account before', () => {
        it('gets in with a password set through the reset-password mail', async () => {
            const email = `new-member-${Date.now()}@client-access-a-test.local`;
            const helper = new HelperFixture(app, superToken);
            await helper.addUserWithRoles(tenantAId, email, ['TENANT_VIEWER']);

            const forgot = await app.getHttpServer().post('/api/oauth/forgot-password').send({email});
            expect(forgot.body).toEqual({status: true});
            const mail = await app.smtp.waitForEmail({to: email, containsLink: true, sort: 'newest', limit: 1}, 25000, 250);
            const resetToken = /\/reset-password\/([^\/?#\]\)>\s"]+)/.exec(app.smtp.extractLinks(mail).join(' '))![1];

            const reset = await app.getHttpServer().post(`/api/oauth/reset-password/${resetToken}`).send({password: 'member9000'});
            expect(reset.body).toEqual({status: true});

            const login = await tokens.fetchAccessTokenFlow(email, 'member9000', TENANT_A);
            expect(login.jwt.roles).toEqual(['TENANT_VIEWER']);
        });
    });
});

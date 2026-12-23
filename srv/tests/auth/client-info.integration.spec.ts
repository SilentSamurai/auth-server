/**
 * GET /api/oauth/client-info: how the login, consent and sign-up pages name the app of a client_id.
 */
import {SharedTestFixture} from '../shared-test.fixture';
import {TokenFixture} from '../token.fixture';
import {ClientEntityClient} from '../api-client/client-entity-client';
import {AppClient} from '../api-client/app-client';
import {generateAlias} from '../api-client/client';

describe('client-info', () => {
    const DOMAIN = 'session-renewal-test.local';

    let app: SharedTestFixture;
    let accessToken: string;
    let tenantId: string;

    beforeAll(async () => {
        app = new SharedTestFixture();
        accessToken = (await new TokenFixture(app).fetchAccessTokenFlow(`admin@${DOMAIN}`, 'admin9000', DOMAIN)).accessToken;
        tenantId = (app.jwtService().decode(accessToken) as any).tenant.id;
    });

    afterAll(async () => {
        await app.close();
    });

    const clientInfo = (clientId?: string) => app.getHttpServer()
        .get('/api/oauth/client-info')
        .query(clientId === undefined ? {} : {client_id: clientId});

    it("names a tenant's own client after the tenant", async () => {
        const res = await clientInfo(DOMAIN);

        expect(res.status).toBe(200);
        expect(res.headers['cache-control']).toBe('no-store');
        expect(res.body).toEqual({client_id: DOMAIN, name: 'Session Renewal Test Tenant', login_here: true});
    });

    it('gives the name and the alias of another client, and nothing else', async () => {
        const {client} = await new ClientEntityClient(app, accessToken).createClient(tenantId, 'Client Info Test', {
            alias: generateAlias('client-info-test'),
            redirectUris: ['https://client-info.example.com/callback'],
        });
        const expected = {client_id: client.alias, name: 'Client Info Test', login_here: false};

        expect((await clientInfo(client.clientId)).body).toEqual(expected);
        expect((await clientInfo(client.alias)).body).toEqual(expected);
    });

    it('gives the address of an app', async () => {
        const created = await new AppClient(app, accessToken)
            .createApp(tenantId, 'Client Info App', 'https://client-info-app.example.com', generateAlias('client-info-app'));

        const res = await clientInfo(created.clientId);
        expect(res.body.name).toBe('Client Info App');
        expect(res.body.app_url).toBe('https://client-info-app.example.com');
    });

    it.each([['an unknown client', 'no-such-client'], ['no client', undefined]])('refuses %s', async (_name, clientId) => {
        const res = await clientInfo(clientId);

        expect(res.status).toBe(400);
        expect(res.body.error).toBe('invalid_request');
    });
});

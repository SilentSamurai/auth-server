/**
 * Every new tenant can be used with auth-idp, the command line in cli/, however the tenant is created. The sign-in
 * itself is tested in tests/cli.
 */
import {SharedTestFixture} from '../shared-test.fixture';
import {TokenFixture} from '../token.fixture';
import {HttpClient} from '../api-client/client';
import {TenantClient} from '../api-client/tenant-client';
import {AdminTenantClient} from '../api-client/admin-tenant-client';
import {ClientEntityClient} from '../api-client/client-entity-client';

const suffix = Date.now();

// No other suite may delete this client: the last test here gives it back to every tenant that has none.
describe('the client of auth-idp', () => {
    let app: SharedTestFixture;
    let superToken: string;
    let superAdmin: AdminTenantClient;

    beforeAll(async () => {
        app = new SharedTestFixture();
        superToken = (await new TokenFixture(app).fetchAccessTokenFlow('admin@auth.server.com', 'admin9000', 'auth.server.com')).accessToken;
        superAdmin = new AdminTenantClient(app, superToken);
    });

    afterAll(() => app.close());

    async function cliClientOf(domain: string) {
        const {id} = (await superAdmin.getAllTenants()).find((tenant: any) => tenant.domain === domain);
        return (await superAdmin.getTenantClients(id)).find(({alias}: any) => alias === `${domain}.auth-idp`);
    }

    const SETTINGS = {
        name: 'auth-idp',
        redirectUris: ['http://127.0.0.1/callback'],
        allowedScopes: 'openid profile email offline_access',
        grantTypes: 'authorization_code',
        responseTypes: 'code',
        isPublic: true,
        tokenEndpointAuthMethod: 'none',
        requirePkce: true,
        allowPasswordGrant: false,
        allowRefreshToken: true,
        allowedResources: null,
        idTokenSignedResponseAlg: 'RS256',
    };

    const deleteClient = async (clientId: string) => {
        const deleted = await app.getHttpServer().delete(`/api/clients/${clientId}`).set('Authorization', `Bearer ${superToken}`);
        expect(deleted.status).toEqual(200);
    };

    it('is there when a super admin creates a tenant', async () => {
        const domain = `cli-created-${suffix}.com`;
        await new TenantClient(app, superToken).createTenant('CLI created', domain);
        expect(await cliClientOf(domain)).toMatchObject(SETTINGS);
    });

    it('is there when someone registers an organization', async () => {
        const domain = `cli-registered-${suffix}.com`;
        const response = await app.getHttpServer().post('/api/register-domain').send({
            name: 'Cli Admin', password: 'cliAdmin99', email: `admin@${domain}`, orgName: 'CLI registered', domain,
        });
        expect(response.status).toEqual(201);
        expect(await cliClientOf(domain)).toMatchObject({name: 'auth-idp', isPublic: true});
    });

    it('stays away once an admin has deleted it', async () => {
        const domain = `cli-deleted-${suffix}.com`;
        await new TenantClient(app, superToken).createTenant('CLI deleted', domain);
        await deleteClient((await cliClientOf(domain)).clientId);
        expect(await cliClientOf(domain)).toBeUndefined();
        const info = await new HttpClient(app, superToken).get(`/api/oauth/client-info?client_id=${domain}.auth-idp`);
        expect(info.status).toEqual(400);
    });

    it('does not keep a tenant from being created when its name is taken', async () => {
        const domain = `cli-taken-${suffix}.com`;
        const tenants = new TenantClient(app, superToken);
        await tenants.createTenant('Taken', `${domain}.auth-idp`);
        await tenants.createTenant('Not taken', domain);
        // The name belongs to the other tenant's own client
        expect(await cliClientOf(domain)).toBeUndefined();
    });

    it('comes to tenants from before there was one, and leaves a client of the same name alone', async () => {
        const [without, byHand] = [`cli-without-${suffix}.com`, `cli-by-hand-${suffix}.com`];
        const tenants = new TenantClient(app, superToken);
        await tenants.createTenant('Without', without);
        const {id} = await tenants.createTenant('By hand', byHand);
        for (const domain of [without, byHand]) await deleteClient((await cliClientOf(domain)).clientId);
        const {client} = await new ClientEntityClient(app, superToken).createClient(id, 'By hand', {
            alias: 'auth-idp', redirectUris: ['http://127.0.0.1/other'], allowedScopes: 'openid', isPublic: true,
        });

        for (let run = 1; run <= 2; run++) {
            expect((await app.getHttpServer().post('/api/test-utils/migrations/cli-client-for-every-tenant')).status).toEqual(204);
        }
        expect(await cliClientOf(without)).toMatchObject(SETTINGS);
        expect((await cliClientOf(without)).clientId).toMatch(/^[0-9a-f-]{36}$/);
        expect(await cliClientOf(byHand)).toMatchObject({clientId: client.clientId, name: 'By hand', allowedScopes: 'openid'});
    });
});

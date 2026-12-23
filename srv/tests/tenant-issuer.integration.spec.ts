/**
 * Every tenant is its own issuer: `{ISSUER}/{tenantDomain}`.
 *
 * - The issuer in a discovery document is identical to the URL the document was fetched
 *   from, without /.well-known/openid-configuration (OIDC Discovery 1.0 §4.3, RFC 8414 §3.3).
 * - `iss` in every token the tenant signs is that same issuer (OIDC Discovery 1.0 §3,
 *   OIDC Core 1.0 §3.1.3.7, RFC 9068 §4), also after a refresh (OIDC Core 1.0 §12.2).
 * - A user who logs in through a subscriber tenant gets tokens of the app owner: that is
 *   the tenant the client discovered, and whose keys sign them.
 */
import {createPublicKey} from 'crypto';
import {v4 as uuid} from 'uuid';
import {SharedTestFixture} from './shared-test.fixture';
import {TokenFixture} from './token.fixture';
import {HelperFixture} from './helper.fixture';
import {AppClient} from './api-client/app-client';
import {AdminTenantClient} from './api-client/admin-tenant-client';
import {TenantClient} from './api-client/tenant-client';
import {UsersClient} from './api-client/user-client';
import {generateAlias} from './api-client/client';

describe('Tenant issuer', () => {
    const PASSWORD = 'TestPassword123!';

    let fixture: SharedTestFixture;
    let tokenFixture: TokenFixture;
    let adminTenantClient: AdminTenantClient;
    let usersClient: UsersClient;
    let superAdminToken: string;

    let owner: any;       // owns the app
    let subscriber: any;  // subscribed to the app

    beforeAll(async () => {
        fixture = new SharedTestFixture();
        tokenFixture = new TokenFixture(fixture);

        superAdminToken = (await tokenFixture.fetchAccessTokenFlow(
            'admin@auth.server.com', 'admin9000', 'auth.server.com',
        )).accessToken;
        const tenantClient = new TenantClient(fixture, superAdminToken);
        const appClient = new AppClient(fixture, superAdminToken);
        adminTenantClient = new AdminTenantClient(fixture, superAdminToken);
        usersClient = new UsersClient(fixture, superAdminToken);

        const createTenant = (name: string) => tenantClient.createTenant(name, `${name}-${uuid().slice(0, 8)}.test`);
        owner = await createTenant('issuer-owner');
        subscriber = await createTenant('issuer-subscr');
        await new HelperFixture(fixture, superAdminToken).enablePasswordGrant(owner.id, owner.domain);

        const appName = `issuer-app-${uuid()}`;
        const app = await appClient.createApp(
            owner.id, appName, `http://localhost:${fixture.webhook.boundPort}`, generateAlias(appName),
        );
        await appClient.publishApp(app.id);
        await adminTenantClient.subscribeToApp(subscriber.id, app.id);
    });

    afterAll(async () => {
        await fixture.close();
    });

    async function fetchDiscovery(domain: string): Promise<any> {
        const response = await fixture.getHttpServer().get(`/${domain}/.well-known/openid-configuration`);
        expect(response.status).toBe(200);
        return response.body;
    }

    async function loginAsMemberOf(tenant: any): Promise<any> {
        const email = `issuer-user-${uuid()}@test.com`;
        await usersClient.createUser('Issuer User', email, PASSWORD);
        await adminTenantClient.addMembers(tenant.id, [email]);

        const response = await fixture.getHttpServer()
            .post('/api/oauth/token')
            .send({grant_type: 'password', username: email, password: PASSWORD, client_id: owner.domain})
            .set('Accept', 'application/json');
        expect(response.status).toBe(200);
        return response.body;
    }

    async function refresh(refreshToken: string): Promise<any> {
        const response = await fixture.getHttpServer()
            .post('/api/oauth/token')
            .send({grant_type: 'refresh_token', refresh_token: refreshToken, client_id: owner.domain})
            .set('Accept', 'application/json');
        expect(response.status).toBe(200);
        return response.body;
    }

    /** Verifies a token like a relying party that knows only the tenant's discovery document. */
    async function verifyWithDiscovery(token: string, domain: string): Promise<any> {
        const discovery = await fetchDiscovery(domain);
        const jwks = await fixture.getHttpServer().get(new URL(discovery.jwks_uri).pathname);
        const {kid} = JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString());
        const jwk = jwks.body.keys.find((key: any) => key.kid === kid);
        expect(jwk).toBeDefined();

        return fixture.jwtService().verifyAsync(token, {
            publicKey: createPublicKey({key: jwk, format: 'jwk'}).export({type: 'spki', format: 'pem'}),
            algorithms: ['RS256'],
            issuer: discovery.issuer,
        });
    }

    describe('discovery', () => {
        it('names the address the document is served from', async () => {
            for (const domain of [owner.domain, subscriber.domain, 'auth.server.com']) {
                const {issuer, token_endpoint: tokenEndpoint} = await fetchDiscovery(domain);
                expect(issuer).toBe(`${new URL(tokenEndpoint).origin}/${domain}`);

                // The way back: a client that only knows the issuer finds the same document
                const response = await fixture.getHttpServer()
                    .get(`${new URL(issuer).pathname}/.well-known/openid-configuration`);
                expect(response.status).toBe(200);
                expect(response.body.issuer).toBe(issuer);
            }
        });

        it('keeps the key set of the tenant under its issuer', async () => {
            const {issuer, jwks_uri: jwksUri} = await fetchDiscovery(owner.domain);
            expect(jwksUri).toBe(`${issuer}/.well-known/jwks.json`);
        });

        it('answers 404 for well-known addresses without a tenant', async () => {
            for (const path of [
                '/.well-known/openid-configuration',
                `/.well-known/openid-configuration/${owner.domain}`,
                '/.well-known/oauth-authorization-server',
                `/.well-known/oauth-authorization-server/${owner.domain}`,
                '/.well-known/jwks.json',
            ]) {
                const response = await fixture.getHttpServer().get(path);
                expect(response.status).toBe(404);
                expect(response.headers['content-type']).toMatch(/application\/json/);
            }
        });
    });

    describe('tokens', () => {
        it('carry the issuer of the tenant, before and after a refresh', async () => {
            const {issuer} = await fetchDiscovery(owner.domain);
            const loginTokens = await loginAsMemberOf(owner);
            const refreshedTokens = await refresh(loginTokens.refresh_token);

            for (const tokens of [loginTokens, refreshedTokens]) {
                expect((await verifyWithDiscovery(tokens.access_token, owner.domain)).iss).toBe(issuer);
                expect((await verifyWithDiscovery(tokens.id_token, owner.domain)).iss).toBe(issuer);
            }
        });

        it('carry the issuer of the tenant for client credentials', async () => {
            const {issuer} = await fetchDiscovery(subscriber.domain);
            const service = await tokenFixture.createConfidentialClient(superAdminToken, subscriber.id, 'issuer-cc');
            const {accessToken} = await tokenFixture.fetchClientCredentialsTokenFlow(
                service.clientId, service.clientSecret,
            );

            expect((await verifyWithDiscovery(accessToken, subscriber.domain)).iss).toBe(issuer);
        });

        it('carry the issuer of the app owner for a subscriber tenant login', async () => {
            const {issuer} = await fetchDiscovery(owner.domain);
            const loginTokens = await loginAsMemberOf(subscriber);
            const refreshedTokens = await refresh(loginTokens.refresh_token);

            for (const tokens of [loginTokens, refreshedTokens]) {
                const accessClaims = await verifyWithDiscovery(tokens.access_token, owner.domain);
                expect(accessClaims.userTenant.domain).toBe(subscriber.domain);
                expect(accessClaims.iss).toBe(issuer);
                expect((await verifyWithDiscovery(tokens.id_token, owner.domain)).iss).toBe(issuer);
            }
        });

        it('are accepted by the server itself', async () => {
            const {access_token: accessToken, id_token: idToken} = await loginAsMemberOf(owner);

            const userinfo = await fixture.getHttpServer()
                .get('/api/oauth/userinfo')
                .set('Authorization', `Bearer ${accessToken}`);
            expect(userinfo.status).toBe(200);
            expect(userinfo.body.sub).toBe((await verifyWithDiscovery(idToken, owner.domain)).sub);
        });
    });
});

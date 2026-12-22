/**
 * client_id of a refreshed access token.
 *
 * client_id names the client that requested the token (RFC 9068 §2.2). A refresh token is bound
 * to the client it was issued to (RFC 6749 §6), so the claim must be the same after a refresh,
 * also when that client is not the default client of the tenant.
 */
import {createHash} from 'crypto';
import {v4 as uuid} from 'uuid';
import {SharedTestFixture} from '../shared-test.fixture';
import {TokenFixture} from '../token.fixture';
import {HelperFixture} from '../helper.fixture';
import {AppClient} from '../api-client/app-client';
import {AdminTenantClient} from '../api-client/admin-tenant-client';
import {TenantClient} from '../api-client/tenant-client';
import {UsersClient} from '../api-client/user-client';
import {generateAlias} from '../api-client/client';

describe('client_id of a refreshed access token', () => {
    const PASSWORD = 'TestPassword123!';

    let fixture: SharedTestFixture;
    let tokenFixture: TokenFixture;
    let redirectUri: string;

    let owner: any;                 // owns the app
    let app: any;
    let defaultClientId: string;    // the default client of the owner tenant
    let introspector: { clientId: string; clientSecret: string };
    let member: string;             // direct member of the owner tenant
    let subscriberMember: string;   // member of a tenant that is subscribed to the app

    beforeAll(async () => {
        fixture = new SharedTestFixture();
        tokenFixture = new TokenFixture(fixture);
        redirectUri = `http://localhost:${fixture.webhook.boundPort}`;

        const {accessToken} = await tokenFixture.fetchAccessTokenFlow(
            'admin@auth.server.com', 'admin9000', 'auth.server.com',
        );
        const tenantClient = new TenantClient(fixture, accessToken);
        const appClient = new AppClient(fixture, accessToken);
        const adminTenantClient = new AdminTenantClient(fixture, accessToken);
        const usersClient = new UsersClient(fixture, accessToken);

        const createTenant = (name: string) => tenantClient.createTenant(name, `${name}-${uuid().slice(0, 8)}.test`);
        owner = await createTenant('client-id-owner');
        const subscriber = await createTenant('client-id-sub');
        await new HelperFixture(fixture, accessToken).enablePasswordGrant(owner.id, owner.domain);
        const clients = await adminTenantClient.getTenantClients(owner.id);
        defaultClientId = clients.find((c: any) => c.alias === owner.domain).clientId;

        const appName = `client-id-app-${uuid()}`;
        app = await appClient.createApp(owner.id, appName, redirectUri, generateAlias(appName));
        await appClient.publishApp(app.id);
        await adminTenantClient.subscribeToApp(subscriber.id, app.id);
        introspector = await tokenFixture.createConfidentialClient(accessToken, owner.id, `introspector-${uuid()}`);

        const createMember = async (tenant: any): Promise<string> => {
            const email = `client-id-user-${uuid()}@test.com`;
            await usersClient.createUser('Client Id User', email, PASSWORD);
            await adminTenantClient.addMembers(tenant.id, [email]);
            return email;
        };
        member = await createMember(owner);
        subscriberMember = await createMember(subscriber);
    });

    afterAll(async () => {
        await fixture.close();
    });

    /** Authorization code login; clientId is the client_id the app sends, its UUID or its alias. */
    async function loginToApp(email: string, clientId: string): Promise<any> {
        const codeVerifier = `client-id-verifier-${uuid()}-${uuid()}`;
        return tokenFixture.fetchTokenWithAuthCodeFlowAndConsent(email, PASSWORD, {
            clientId,
            redirectUri,
            scope: 'openid profile email',
            state: 'client-id-state',
            codeChallenge: createHash('sha256').update(codeVerifier).digest('base64url'),
            codeChallengeMethod: 'S256',
        }, codeVerifier);
    }

    async function refresh(refreshToken: string, clientId: string): Promise<any> {
        const response = await fixture.getHttpServer()
            .post('/api/oauth/token')
            .send({grant_type: 'refresh_token', refresh_token: refreshToken, client_id: clientId})
            .set('Accept', 'application/json');
        expect(response.status).toBe(200);
        return response.body;
    }

    async function introspect(accessToken: string): Promise<any> {
        const response = await fixture.getHttpServer()
            .post('/api/oauth/introspect')
            .send({
                token: accessToken,
                client_id: introspector.clientId,
                client_secret: introspector.clientSecret,
            })
            .set('Accept', 'application/json');
        expect(response.status).toBe(200);
        return response.body;
    }

    function claims(token: string): any {
        return fixture.jwtService().decode(token, {json: true});
    }

    it('stays the app client for a direct member, through two rotations', async () => {
        const login = await loginToApp(member, app.clientId);
        expect(claims(login.access_token).client_id).toBe(app.clientId);

        const first = await refresh(login.refresh_token, app.clientId);
        const second = await refresh(first.refresh_token, app.clientId);

        expect(app.clientId).not.toBe(defaultClientId);
        expect(claims(first.access_token).client_id).toBe(app.clientId);
        expect(claims(second.access_token).client_id).toBe(app.clientId);
    });

    it('stays the app client for a member of a subscriber tenant', async () => {
        const login = await loginToApp(subscriberMember, app.clientId);
        expect(claims(login.access_token).client_id).toBe(app.clientId);

        const refreshed = await refresh(login.refresh_token, app.clientId);

        expect(claims(refreshed.access_token).client_id).toBe(app.clientId);
    });

    it('is the UUID of the app client when the app identifies itself by alias', async () => {
        const login = await loginToApp(member, app.alias);
        expect(claims(login.access_token).client_id).toBe(app.clientId);

        const refreshed = await refresh(login.refresh_token, app.alias);

        expect(claims(refreshed.access_token).client_id).toBe(app.clientId);
        // The ID token keeps the audience of the login: the client_id the app sent
        const loginIdToken = claims(login.id_token);
        const refreshedIdToken = claims(refreshed.id_token);
        expect(refreshedIdToken.aud).toEqual([app.alias]);
        expect(refreshedIdToken.aud).toEqual(loginIdToken.aud);
        expect(refreshedIdToken.azp).toBe(loginIdToken.azp);
    });

    it('stays the default client for a login with the default client', async () => {
        const response = await fixture.getHttpServer()
            .post('/api/oauth/token')
            .send({grant_type: 'password', username: member, password: PASSWORD, client_id: owner.domain})
            .set('Accept', 'application/json');
        expect(response.status).toBe(200);
        expect(claims(response.body.access_token).client_id).toBe(defaultClientId);

        const refreshed = await refresh(response.body.refresh_token, owner.domain);

        expect(claims(refreshed.access_token).client_id).toBe(defaultClientId);
    });

    it('is what introspection returns for the refreshed token (RFC 7662)', async () => {
        const login = await loginToApp(member, app.clientId);
        const refreshed = await refresh(login.refresh_token, app.clientId);

        const introspection = await introspect(refreshed.access_token);

        expect(introspection.active).toBe(true);
        expect(introspection.client_id).toBe(app.clientId);
    });
});

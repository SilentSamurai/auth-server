/**
 * refresh_token grant for a user who logged in through a subscriber tenant.
 *
 * Such a user is a member of the subscriber tenant, not of the tenant that owns the app.
 * The refreshed token must describe the same login: same userTenant, roles of that tenant.
 * When the membership or the subscription is gone, the grant is no longer valid and the
 * token endpoint answers 400 invalid_grant (RFC 6749 §5.2).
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

describe('Refresh token of a subscriber tenant login', () => {
    const PASSWORD = 'TestPassword123!';

    let fixture: SharedTestFixture;
    let tokenFixture: TokenFixture;
    let adminTenantClient: AdminTenantClient;
    let usersClient: UsersClient;
    let redirectUri: string;

    let owner: any;     // owns the app
    let gondor: any;    // subscribed, has the role "ranger"
    let rohan: any;     // subscribed, has the role "rider"
    let arnor: any;     // subscribed and unsubscribed by one test
    let app: any;

    beforeAll(async () => {
        fixture = new SharedTestFixture();
        tokenFixture = new TokenFixture(fixture);
        redirectUri = `http://localhost:${fixture.webhook.boundPort}`;

        const {accessToken} = await tokenFixture.fetchAccessTokenFlow(
            'admin@auth.server.com', 'admin9000', 'auth.server.com',
        );
        const tenantClient = new TenantClient(fixture, accessToken);
        const appClient = new AppClient(fixture, accessToken);
        adminTenantClient = new AdminTenantClient(fixture, accessToken);
        usersClient = new UsersClient(fixture, accessToken);

        const createTenant = (name: string) => tenantClient.createTenant(name, `${name}-${uuid().slice(0, 8)}.test`);
        owner = await createTenant('refresh-owner');
        gondor = await createTenant('refresh-gondor');
        rohan = await createTenant('refresh-rohan');
        arnor = await createTenant('refresh-arnor');
        await new HelperFixture(fixture, accessToken).enablePasswordGrant(owner.id, owner.domain);

        await adminTenantClient.createRole(owner.id, 'steward');
        await adminTenantClient.createRole(gondor.id, 'ranger');
        await adminTenantClient.createRole(rohan.id, 'rider');

        const appName = `refresh-app-${uuid()}`;
        app = await appClient.createApp(owner.id, appName, redirectUri, generateAlias(appName));
        await appClient.publishApp(app.id);
        await adminTenantClient.subscribeToApp(gondor.id, app.id);
        await adminTenantClient.subscribeToApp(rohan.id, app.id);
    });

    afterAll(async () => {
        await fixture.close();
    });

    /** Creates a user who is a member of the given tenants with the given roles. */
    async function createMember(memberships: { tenant: any; roles: string[] }[]): Promise<{ id: string; email: string }> {
        const email = `refresh-user-${uuid()}@test.com`;
        const user = await usersClient.createUser('Refresh User', email, PASSWORD);
        for (const {tenant, roles} of memberships) {
            await adminTenantClient.addMembers(tenant.id, [email]);
            await adminTenantClient.updateMemberRoles(tenant.id, user.id, roles);
        }
        return {id: user.id, email};
    }

    async function login(email: string, subscriberTenantHint?: string): Promise<any> {
        const response = await fixture.getHttpServer()
            .post('/api/oauth/token')
            .send({
                grant_type: 'password',
                username: email,
                password: PASSWORD,
                client_id: owner.domain,
                ...(subscriberTenantHint ? {subscriber_tenant_hint: subscriberTenantHint} : {}),
            })
            .set('Accept', 'application/json');
        expect(response.status).toBe(200);
        expect(response.body.refresh_token).toBeDefined();
        return response.body;
    }

    function refresh(refreshToken: string, clientId: string = owner.domain) {
        return fixture.getHttpServer()
            .post('/api/oauth/token')
            .send({grant_type: 'refresh_token', refresh_token: refreshToken, client_id: clientId})
            .set('Accept', 'application/json');
    }

    function claims(accessToken: string): any {
        return fixture.jwtService().decode(accessToken, {json: true});
    }

    async function expectInvalidGrant(refreshToken: string): Promise<void> {
        const response = await refresh(refreshToken);
        expect(response.status).toBe(400);
        expect(response.body.error).toBe('invalid_grant');
        expect(response.body.access_token).toBeUndefined();
        expect(response.body.refresh_token).toBeUndefined();
    }

    describe('while the access exists', () => {
        it('keeps the subscriber tenant and its roles', async () => {
            const user = await createMember([{tenant: gondor, roles: ['ranger']}]);
            const loginTokens = await login(user.email);
            const loginClaims = claims(loginTokens.access_token);
            expect(loginClaims.userTenant.id).toBe(gondor.id);
            expect(loginClaims.roles).toEqual(['ranger']);

            const response = await refresh(loginTokens.refresh_token);

            expect(response.status).toBe(200);
            const refreshed = claims(response.body.access_token);
            expect(refreshed.sub).toBe(user.id);
            expect(refreshed.grant_type).toBe('refresh_token');
            expect(refreshed.tenant).toEqual(loginClaims.tenant);
            expect(refreshed.userTenant).toEqual(loginClaims.userTenant);
            expect(refreshed.roles).toEqual(loginClaims.roles);
            expect(refreshed.scope).toBe(loginClaims.scope);

            // The server itself accepts the refreshed access token
            const userinfo = await fixture.getHttpServer()
                .get('/api/oauth/userinfo')
                .set('Authorization', `Bearer ${response.body.access_token}`);
            expect(userinfo.status).toBe(200);
            expect(userinfo.body.sub).toBe(user.id);
        });

        it('keeps the tenant picked at login through a second rotation', async () => {
            const user = await createMember([
                {tenant: gondor, roles: ['ranger']},
                {tenant: rohan, roles: ['rider']},
            ]);
            const loginTokens = await login(user.email, rohan.domain);

            const first = await refresh(loginTokens.refresh_token);
            expect(first.status).toBe(200);
            const second = await refresh(first.body.refresh_token);
            expect(second.status).toBe(200);

            for (const response of [first, second]) {
                const refreshed = claims(response.body.access_token);
                expect(refreshed.userTenant.id).toBe(rohan.id);
                expect(refreshed.roles).toEqual(['rider']);
            }
        });

        it('reads the current roles of the subscriber tenant', async () => {
            const user = await createMember([{tenant: gondor, roles: ['ranger']}]);
            const loginTokens = await login(user.email);
            await adminTenantClient.updateMemberRoles(gondor.id, user.id, []);

            const response = await refresh(loginTokens.refresh_token);

            expect(response.status).toBe(200);
            expect(claims(response.body.access_token).roles).toEqual([]);
        });

        it('keeps the picked tenant for a user who is also a member of the app owner', async () => {
            const user = await createMember([
                {tenant: owner, roles: ['steward']},
                {tenant: gondor, roles: ['ranger']},
                {tenant: rohan, roles: ['rider']},
            ]);
            const loginTokens = await login(user.email, rohan.domain);
            expect(claims(loginTokens.access_token).userTenant.id).toBe(rohan.id);

            const response = await refresh(loginTokens.refresh_token);

            expect(response.status).toBe(200);
            const refreshed = claims(response.body.access_token);
            expect(refreshed.userTenant?.id).toBe(rohan.id);
            expect(refreshed.roles).toEqual(['rider']);
        });

        it('works for a login with the authorization code flow of the app client', async () => {
            const user = await createMember([{tenant: gondor, roles: ['ranger']}]);
            const codeVerifier = `refresh-verifier-${uuid()}-${uuid()}`;
            const loginTokens = await tokenFixture.fetchTokenWithAuthCodeFlowAndConsent(user.email, PASSWORD, {
                clientId: app.clientId,
                redirectUri,
                scope: 'openid profile email',
                state: 'refresh-state',
                codeChallenge: createHash('sha256').update(codeVerifier).digest('base64url'),
                codeChallengeMethod: 'S256',
            }, codeVerifier);
            const loginClaims = claims(loginTokens.access_token);

            const response = await refresh(loginTokens.refresh_token!, app.clientId);

            expect(response.status).toBe(200);
            const refreshed = claims(response.body.access_token);
            expect(refreshed.userTenant.id).toBe(gondor.id);
            expect(refreshed.roles).toEqual(['ranger']);
            expect(refreshed.client_id).toBe(loginClaims.client_id);
        });
    });

    describe('after the access is removed', () => {
        it('returns invalid_grant when the user left the subscriber tenant', async () => {
            // Still a member of rohan: the refresh must not fall back to another tenant
            const user = await createMember([
                {tenant: gondor, roles: ['ranger']},
                {tenant: rohan, roles: ['rider']},
            ]);
            const loginTokens = await login(user.email, gondor.domain);
            await adminTenantClient.removeMembers(gondor.id, [user.email]);

            await expectInvalidGrant(loginTokens.refresh_token);

            // The grant is revoked: a new membership needs a new login
            await adminTenantClient.addMembers(gondor.id, [user.email]);
            await expectInvalidGrant(loginTokens.refresh_token);
        });

        it('returns invalid_grant when the user left the tenant after a rotation', async () => {
            const user = await createMember([{tenant: gondor, roles: ['ranger']}]);
            const loginTokens = await login(user.email);
            const first = await refresh(loginTokens.refresh_token);
            expect(first.status).toBe(200);
            await adminTenantClient.removeMembers(gondor.id, [user.email]);

            await expectInvalidGrant(first.body.refresh_token);
        });

        it('returns invalid_grant when the tenant unsubscribed', async () => {
            await adminTenantClient.subscribeToApp(arnor.id, app.id);
            const user = await createMember([{tenant: arnor, roles: []}]);
            const loginTokens = await login(user.email);
            expect(claims(loginTokens.access_token).userTenant.id).toBe(arnor.id);
            await adminTenantClient.unsubscribeFromApp(arnor.id, app.id);

            await expectInvalidGrant(loginTokens.refresh_token);
        });
    });

    describe('for a direct member of the app owner', () => {
        it('issues a token with the roles of the owner and no userTenant', async () => {
            const user = await createMember([{tenant: owner, roles: ['steward']}]);
            const loginTokens = await login(user.email);
            const loginClaims = claims(loginTokens.access_token);
            expect(loginClaims.userTenant).toBeUndefined();

            const first = await refresh(loginTokens.refresh_token);
            expect(first.status).toBe(200);
            const second = await refresh(first.body.refresh_token);
            expect(second.status).toBe(200);

            for (const response of [first, second]) {
                const refreshed = claims(response.body.access_token);
                expect(refreshed.tenant).toEqual(loginClaims.tenant);
                expect(refreshed.userTenant).toBeUndefined();
                expect(refreshed.roles).toEqual(['steward']);
            }
        });

        it('returns invalid_grant when the user left the owner tenant', async () => {
            const user = await createMember([{tenant: owner, roles: ['steward']}]);
            const loginTokens = await login(user.email);
            await adminTenantClient.removeMembers(owner.id, [user.email]);

            await expectInvalidGrant(loginTokens.refresh_token);
        });

        // Tokens from before the subscriber tenant was recorded are in the same state:
        // no recorded tenant, and the user is a member of a subscriber tenant only.
        it('returns invalid_grant when only a tenant the token was not issued for is left', async () => {
            const user = await createMember([{tenant: owner, roles: ['steward']}]);
            const loginTokens = await login(user.email);
            await adminTenantClient.addMembers(gondor.id, [user.email]);
            await adminTenantClient.removeMembers(owner.id, [user.email]);

            await expectInvalidGrant(loginTokens.refresh_token);
        });
    });
});

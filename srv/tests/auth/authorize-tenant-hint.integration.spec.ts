/**
 * subscriber_tenant_hint on the authorize request.
 *
 * A user in several subscriber tenants of an app picks one at login. The pick travels as
 * subscriber_tenant_hint: authorize → consent → authorize → authorization code → token.
 * It is a URL parameter, so the user can change it: every step that acts on it must reject
 * a tenant the user is not a member of, or that is not subscribed.
 */
import {createHash} from 'crypto';
import {v4 as uuid} from 'uuid';
import {SharedTestFixture} from '../shared-test.fixture';
import {AuthorizeParams, TokenFixture} from '../token.fixture';
import {HelperFixture} from '../helper.fixture';
import {AppClient} from '../api-client/app-client';
import {AdminTenantClient} from '../api-client/admin-tenant-client';
import {TenantClient} from '../api-client/tenant-client';
import {UsersClient} from '../api-client/user-client';
import {generateAlias} from '../api-client/client';

describe('subscriber_tenant_hint on the authorize request', () => {
    const PASSWORD = 'TestPassword123!';
    const CODE_VERIFIER = `tenant-hint-verifier-${uuid()}-${uuid()}`;
    const CODE_CHALLENGE = createHash('sha256').update(CODE_VERIFIER).digest('base64url');

    let fixture: SharedTestFixture;
    let tokenFixture: TokenFixture;
    let adminTenantClient: AdminTenantClient;
    let usersClient: UsersClient;
    let redirectUri: string;

    let owner: any;             // owns the app
    let gondor: any;            // subscribed
    let rohan: any;             // subscribed
    let mordor: any;            // subscribed, but no test user is a member
    let siblingOnly: any;       // subscribed to another app of the same owner only
    let both: any;              // subscribed to both apps; one test unsubscribes it from this app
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
        owner = await createTenant('hint-owner');
        gondor = await createTenant('hint-gondor');
        rohan = await createTenant('hint-rohan');
        mordor = await createTenant('hint-mordor');
        siblingOnly = await createTenant('hint-sibling');
        both = await createTenant('hint-both');
        await new HelperFixture(fixture, accessToken).enablePasswordGrant(owner.id, owner.domain);

        const createApp = async (name: string) => {
            const created = await appClient.createApp(owner.id, name, redirectUri, generateAlias(name));
            await appClient.publishApp(created.id);
            return created;
        };
        app = await createApp(`hint-app-${uuid()}`);
        const siblingApp = await createApp(`hint-sibling-app-${uuid()}`);

        for (const tenant of [gondor, rohan, mordor, both]) {
            await adminTenantClient.subscribeToApp(tenant.id, app.id);
        }
        for (const tenant of [siblingOnly, both]) {
            await adminTenantClient.subscribeToApp(tenant.id, siblingApp.id);
        }
    });

    afterAll(async () => {
        await fixture.close();
    });

    async function createMemberOf(...tenants: any[]): Promise<string> {
        const email = `hint-user-${uuid()}@test.com`;
        await usersClient.createUser('Hint User', email, PASSWORD);
        for (const tenant of tenants) {
            await adminTenantClient.addMembers(tenant.id, [email]);
        }
        return email;
    }

    function authorizeParams(subscriberTenantHint?: string, clientId: string = app.clientId): AuthorizeParams {
        return {
            clientId,
            redirectUri,
            scope: 'openid profile email',
            state: 'hint-state',
            codeChallenge: CODE_CHALLENGE,
            codeChallengeMethod: 'S256',
            subscriberTenantHint,
        };
    }

    /** Logs in the way the UI does when a tenant was picked. */
    async function loginPicking(email: string, tenant: any) {
        const csrf = await tokenFixture.initializeFlow(authorizeParams());
        const sid = await tokenFixture.login(email, PASSWORD, app.clientId, csrf, tenant.domain);
        return {sid, flowId: csrf.flowIdCookie};
    }

    /** Sends the authorize request, approves the consent screen if it comes up, and returns the final redirect. */
    async function authorize(session: { sid: string; flowId: string }, params: AuthorizeParams): Promise<URL> {
        const first = await tokenFixture.checkAuthorize(params, session.sid, session.flowId);
        const url = new URL(first.location);
        if (url.searchParams.get('view') !== 'consent') {
            return url;
        }
        await tokenFixture.grantConsent(params, session.sid, first.flowIdCookie, url.searchParams.get('csrf_token')!);

        // Continue with the hint the consent screen was given, as the UI does.
        const second = await tokenFixture.checkAuthorize(
            {...params, subscriberTenantHint: url.searchParams.get('subscriber_tenant_hint') ?? undefined},
            session.sid,
            first.flowIdCookie,
        );
        return new URL(second.location);
    }

    function exchange(code: string, extra: Record<string, string> = {}) {
        return fixture.getHttpServer()
            .post('/api/oauth/token')
            .send({
                grant_type: 'authorization_code',
                code,
                code_verifier: CODE_VERIFIER,
                client_id: app.clientId,
                redirect_uri: redirectUri,
                ...extra,
            })
            .set('Accept', 'application/json');
    }

    function passwordGrant(email: string, hint: string) {
        return fixture.getHttpServer()
            .post('/api/oauth/token')
            .send({
                grant_type: 'password',
                username: email,
                password: PASSWORD,
                client_id: owner.domain,
                subscriber_tenant_hint: hint,
            })
            .set('Accept', 'application/json');
    }

    function sessionTenants(sid: string, clientId?: string) {
        const request = fixture.getHttpServer()
            .get('/api/oauth/session-tenants')
            .query(clientId ? {client_id: clientId} : {});
        return sid ? request.set('Cookie', sid) : request;
    }

    /** A session of a user who logged in to the app before and approved its consent screen. */
    async function returningSession(email: string, tenant: any) {
        const session = await loginPicking(email, tenant);
        const redirect = await authorize(session, authorizeParams(tenant.domain));
        expect(redirect.searchParams.has('code')).toBe(true);
        return session;
    }

    function decode(accessToken: string): any {
        return fixture.jwtService().decode(accessToken, {json: true});
    }

    function expectTenantSelection(redirect: URL) {
        expect(redirect.searchParams.get('view')).toBe('tenant-selection');
        expect(redirect.searchParams.has('code')).toBe(false);
    }

    function expectRejectedByAuthorize(redirect: URL) {
        expect(redirect.origin).toBe(redirectUri);
        expect(redirect.searchParams.get('error')).toBe('invalid_request');
        expect(redirect.searchParams.get('error_description')).toBe('Invalid subscriber_tenant_hint');
        expect(redirect.searchParams.get('state')).toBe('hint-state');
        expect(redirect.searchParams.has('code')).toBe(false);
    }

    describe('with the tenant the user picked', () => {
        it('issues a token for that tenant, through the consent screen', async () => {
            const email = await createMemberOf(gondor, rohan);

            const csrf = await tokenFixture.initializeFlow(authorizeParams());
            const login = await fixture.getHttpServer()
                .post('/api/oauth/login')
                .send({email, password: PASSWORD, client_id: app.clientId, csrf_token: csrf.csrfToken})
                .set('Cookie', csrf.flowIdCookie);
            expect(login.body.requires_tenant_selection).toBe(true);
            expect(login.body.tenants.map((t: any) => t.domain).sort()).toEqual([gondor.domain, rohan.domain].sort());

            const session = await loginPicking(email, rohan);
            const consent = new URL((await tokenFixture.checkAuthorize(
                authorizeParams(rohan.domain), session.sid, session.flowId,
            )).location);
            expect(consent.searchParams.get('view')).toBe('consent');
            expect(consent.searchParams.get('subscriber_tenant_hint')).toBe(rohan.domain);

            const redirect = await authorize(session, authorizeParams(rohan.domain));
            expect(redirect.searchParams.get('error')).toBeNull();

            const token = await exchange(redirect.searchParams.get('code')!);
            expect(token.status).toBe(200);
            const claims = decode(token.body.access_token);
            expect(claims.tenant.domain).toBe(owner.domain);
            expect(claims.userTenant.domain).toBe(rohan.domain);
        });

        it('issues a token for the other tenant on a later login, without the consent screen', async () => {
            const email = await createMemberOf(gondor, rohan);
            await authorize(await loginPicking(email, rohan), authorizeParams(rohan.domain));

            const session = await loginPicking(email, gondor);
            const {location} = await tokenFixture.checkAuthorize(authorizeParams(gondor.domain), session.sid, session.flowId);
            const token = await exchange(new URL(location).searchParams.get('code')!);

            expect(token.status).toBe(200);
            expect(decode(token.body.access_token).userTenant.domain).toBe(gondor.domain);
        });

        it('does not let the token request switch to another tenant', async () => {
            const email = await createMemberOf(gondor, rohan);
            const redirect = await authorize(await loginPicking(email, gondor), authorizeParams(gondor.domain));

            const token = await exchange(redirect.searchParams.get('code')!, {subscriber_tenant_hint: mordor.domain});

            expect(token.status).toBe(200);
            expect(decode(token.body.access_token).userTenant.domain).toBe(gondor.domain);
        });
    });

    describe('with a tenant the user may not use', () => {
        it('rejects a subscriber tenant the user is not a member of', async () => {
            const email = await createMemberOf(gondor);
            const session = await loginPicking(email, gondor);

            expectRejectedByAuthorize(await authorize(session, authorizeParams(rohan.domain)));
        });

        it('gives the same error for a tenant that does not exist', async () => {
            const email = await createMemberOf(gondor, rohan);
            const session = await loginPicking(email, gondor);

            expectRejectedByAuthorize(await authorize(session, authorizeParams('no-such-tenant.test')));
        });

        it('rejects a tenant of the user that is not subscribed to this app', async () => {
            const email = await createMemberOf(gondor, siblingOnly);
            const session = await loginPicking(email, gondor);

            expectRejectedByAuthorize(await authorize(session, authorizeParams(siblingOnly.domain)));
        });

        it('rejects the code once the user has left the tenant', async () => {
            const email = await createMemberOf(gondor, rohan);
            const redirect = await authorize(await loginPicking(email, gondor), authorizeParams(gondor.domain));
            await adminTenantClient.removeMembers(gondor.id, [email]);

            const token = await exchange(redirect.searchParams.get('code')!);

            expect(token.status).toBe(400);
            expect(token.body.access_token).toBeUndefined();
        });
    });

    // Login asks for the tenant, but a user who is already logged in never gets there.
    describe('with a live session and no picked tenant', () => {
        it('asks for the tenant, and issues a token for the one the user picks', async () => {
            const email = await createMemberOf(gondor, rohan);
            const session = await returningSession(email, gondor);

            const selection = await authorize(session, authorizeParams());
            expectTenantSelection(selection);
            expect(selection.searchParams.get('client_id')).toBe(app.clientId);
            expect(selection.searchParams.get('state')).toBe('hint-state');
            expect(selection.searchParams.get('session_confirmed')).toBe('true');

            const choices = await sessionTenants(session.sid, app.clientId);
            expect(choices.status).toBe(200);
            expect(choices.headers['cache-control']).toBe('no-store');
            expect(choices.body.tenants).toHaveLength(2);
            expect(choices.body.tenants).toEqual(expect.arrayContaining([gondor, rohan].map(
                ({id, name, domain}) => ({id, name, domain}),
            )));

            const redirect = await authorize(session, authorizeParams(rohan.domain));
            const token = await exchange(redirect.searchParams.get('code')!);
            expect(token.status).toBe(200);
            expect(decode(token.body.access_token).userTenant.domain).toBe(rohan.domain);
        });

        it('lets the user confirm the session before it asks for the tenant', async () => {
            const email = await createMemberOf(gondor, rohan);
            const session = await returningSession(email, gondor);

            const response = await fixture.getHttpServer()
                .get('/api/oauth/authorize')
                .query({
                    response_type: 'code',
                    client_id: app.clientId,
                    redirect_uri: redirectUri,
                    scope: 'openid profile email',
                    state: 'hint-state',
                    code_challenge: CODE_CHALLENGE,
                    code_challenge_method: 'S256',
                })
                .set('Cookie', session.sid)
                .redirects(0);

            expect(new URL(response.headers['location']).searchParams.get('view')).toBe('session-confirm');
        });

        it('asks for the tenant when the session comes from another client', async () => {
            const email = await createMemberOf(gondor, rohan);
            const csrf = await tokenFixture.initializeFlow(authorizeParams());
            // The default client of the owner does not ask for a tenant at login.
            const sid = await tokenFixture.login(email, PASSWORD, owner.domain, csrf);

            expectTenantSelection(await authorize({sid, flowId: csrf.flowIdCookie}, authorizeParams()));
        });

        it('does not ask a user with one subscriber tenant', async () => {
            const email = await createMemberOf(gondor);
            const session = await returningSession(email, gondor);

            const redirect = await authorize(session, authorizeParams());

            const token = await exchange(redirect.searchParams.get('code')!);
            expect(token.status).toBe(200);
            expect(decode(token.body.access_token).userTenant.domain).toBe(gondor.domain);
        });

        // OIDC Core 1.0 §3.1.2.1: prompt=none must never show UI; §3.1.2.6 defines the error.
        describe('and prompt=none', () => {
            it('returns interaction_required to the app', async () => {
                const email = await createMemberOf(gondor, rohan);
                const session = await returningSession(email, gondor);

                const redirect = await authorize(session, {...authorizeParams(), prompt: 'none'});

                expect(redirect.origin).toBe(redirectUri);
                expect(redirect.searchParams.get('error')).toBe('interaction_required');
                expect(redirect.searchParams.get('state')).toBe('hint-state');
                expect(redirect.searchParams.has('code')).toBe(false);
            });

            it('issues a code when the app sends the tenant', async () => {
                const email = await createMemberOf(gondor, rohan);
                const session = await returningSession(email, gondor);

                const redirect = await authorize(session, {...authorizeParams(rohan.domain), prompt: 'none'});

                const token = await exchange(redirect.searchParams.get('code')!);
                expect(token.status).toBe(200);
                expect(decode(token.body.access_token).userTenant.domain).toBe(rohan.domain);
            });
        });
    });

    // Subscribing to one app of an owner must neither block nor open its other apps.
    describe('when a tenant of the user is subscribed to another app of the same owner', () => {
        /** The whole flow without a hint: login, consent, authorize, token. */
        async function loginWithoutHint(email: string) {
            const csrf = await tokenFixture.initializeFlow(authorizeParams());
            const login = await fixture.getHttpServer()
                .post('/api/oauth/login')
                .send({email, password: PASSWORD, client_id: app.clientId, csrf_token: csrf.csrfToken})
                .set('Cookie', csrf.flowIdCookie);
            expect(login.body).toEqual({success: true});
            const sid = login.headers['set-cookie'][0].split(';')[0];

            const redirect = await authorize({sid, flowId: csrf.flowIdCookie}, authorizeParams());
            return exchange(redirect.searchParams.get('code')!);
        }

        it('issues a token for the tenant that is subscribed to this app', async () => {
            const token = await loginWithoutHint(await createMemberOf(gondor, siblingOnly));

            expect(token.status).toBe(200);
            expect(decode(token.body.access_token).userTenant.domain).toBe(gondor.domain);
        });

        it('issues no token to a user whose only tenant is not subscribed to this app', async () => {
            const token = await loginWithoutHint(await createMemberOf(siblingOnly));

            expect(token.status).toBe(400);
            expect(token.body.access_token).toBeUndefined();
        });

        it('stops refreshing once the tenant is subscribed to the other app only', async () => {
            const login = await loginWithoutHint(await createMemberOf(both));
            const refresh = (refreshToken: string) => fixture.getHttpServer()
                .post('/api/oauth/token')
                .send({grant_type: 'refresh_token', refresh_token: refreshToken, client_id: app.clientId})
                .set('Accept', 'application/json');

            const first = await refresh(login.body.refresh_token);
            expect(first.status).toBe(200);
            expect(decode(first.body.access_token).userTenant.domain).toBe(both.domain);

            await adminTenantClient.unsubscribeFromApp(both.id, app.id);

            const second = await refresh(first.body.refresh_token);
            expect(second.status).toBe(400);
            expect(second.body.error).toBe('invalid_grant');
        });

        it('treats a member of the owner as such, not as a subscriber', async () => {
            const token = await loginWithoutHint(await createMemberOf(owner, siblingOnly));

            expect(token.status).toBe(200);
            const claims = decode(token.body.access_token);
            expect(claims.tenant.domain).toBe(owner.domain);
            expect(claims.userTenant?.domain).not.toBe(siblingOnly.domain);
        });
    });

    describe('GET /session-tenants', () => {
        it('requires a session', async () => {
            expect((await sessionTenants('', app.clientId)).status).toBe(401);
        });

        it.each([
            ['a missing client_id', undefined],
            ['an unknown client_id', 'no-such-client'],
        ])('rejects %s', async (_, clientId) => {
            const {sid} = await loginPicking(await createMemberOf(gondor, rohan), gondor);

            const response = await sessionTenants(sid, clientId);

            expect(response.status).toBe(400);
            expect(response.body.error).toBe('invalid_request');
        });
    });

    // The default client has no App: every tenant subscribed to any app of the owner may use it.
    describe("with the tenant's default client", () => {
        async function authorizeViaDefaultClient(email: string, hint?: string) {
            const params = {...authorizeParams(hint, owner.domain), redirectUri: undefined};
            const csrf = await tokenFixture.initializeFlow(params);
            const sid = await tokenFixture.login(email, PASSWORD, owner.domain, csrf);
            const {location} = await tokenFixture.checkAuthorize(params, sid, csrf.flowIdCookie);
            return {sid, redirect: new URL(location)};
        }

        function exchangeViaDefaultClient(redirect: URL) {
            return exchange(redirect.searchParams.get('code')!, {
                client_id: owner.domain,
                redirect_uri: redirect.origin + redirect.pathname,
            });
        }

        it.each([
            ['a tenant of the user', () => rohan],
            ['a tenant of the user that is subscribed to another app of the owner', () => siblingOnly],
        ])('issues a token for %s', async (_, tenant) => {
            const email = await createMemberOf(gondor, rohan, siblingOnly);

            const {redirect} = await authorizeViaDefaultClient(email, tenant().domain);

            const token = await exchangeViaDefaultClient(redirect);
            expect(token.status).toBe(200);
            expect(decode(token.body.access_token).userTenant.domain).toBe(tenant().domain);
        });

        it('asks for the tenant when the user has not picked one', async () => {
            const email = await createMemberOf(gondor, siblingOnly);

            const {sid, redirect} = await authorizeViaDefaultClient(email);

            expectTenantSelection(redirect);
            const choices = await sessionTenants(sid, owner.domain);
            expect(choices.body.tenants.map((t: any) => t.domain).sort()).toEqual(
                [gondor.domain, siblingOnly.domain].sort(),
            );
        });

        it('rejects a tenant the user is not a member of', async () => {
            const email = await createMemberOf(gondor, rohan);

            const {redirect} = await authorizeViaDefaultClient(email, mordor.domain);

            expect(redirect.searchParams.get('error')).toBe('invalid_request');
            expect(redirect.searchParams.has('code')).toBe(false);
        });
    });

    describe('password grant', () => {
        it('accepts a tenant of the user', async () => {
            const email = await createMemberOf(gondor, rohan);

            const token = await passwordGrant(email, rohan.domain);

            expect(token.status).toBe(200);
            expect(decode(token.body.access_token).userTenant.domain).toBe(rohan.domain);
        });

        it.each([
            ['a subscriber tenant the user is not a member of', () => rohan.domain],
            ['a tenant that does not exist', () => 'no-such-tenant.test'],
        ])('rejects %s', async (_, hint) => {
            const email = await createMemberOf(gondor);

            const token = await passwordGrant(email, hint());

            expect(token.status).toBe(400);
            expect(token.body).toEqual({
                error: 'invalid_request',
                error_description: 'Invalid subscriber_tenant_hint',
            });
        });

        it('rejects the hint of a user without any subscriber tenant', async () => {
            const email = await createMemberOf(owner);

            const token = await passwordGrant(email, mordor.domain);

            expect(token.status).toBe(400);
            expect(token.body.error).toBe('invalid_request');
        });
    });
});

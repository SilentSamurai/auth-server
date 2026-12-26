/**
 * Signing out: POST /api/oauth/logout, and GET /api/oauth/logout for logouts that an application starts
 * (OIDC RP-Initiated Logout 1.0).
 *
 * Whether the login session is really over is checked at GET /api/oauth/authorize: with a live session it asks the user
 * to continue as before, without one it shows the login form.
 */
import {SharedTestFixture} from '../shared-test.fixture';
import {AuthorizeParams, TokenFixture, pkceChallenge} from '../token.fixture';
import {ClientEntityClient} from '../api-client/client-entity-client';
import {generateAlias} from '../api-client/client';

const TENANT = 'sign-out-test.local';
const EMAIL = `admin@${TENANT}`;
const PASSWORD = 'admin9000';
const SIGNED_OUT_URI = 'https://app.sign-out-test.local/signed-out';
const VERIFIER = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopq';

describe('signing out', () => {
    let app: SharedTestFixture;
    let tokens: TokenFixture;
    let clientId: string;
    let authorizeParams: AuthorizeParams;

    beforeAll(async () => {
        app = new SharedTestFixture();
        tokens = new TokenFixture(app);
        const admin = await tokens.fetchAccessTokenFlow(EMAIL, PASSWORD, TENANT);
        const clients = new ClientEntityClient(app, admin.accessToken);
        const {client} = await clients.createClient(admin.jwt.tenant.id, 'sign-out app', {
            alias: generateAlias('sign-out-app'),
            redirectUris: [SIGNED_OUT_URI],
            allowedScopes: 'openid profile email',
            isPublic: true,
        });
        clientId = client.clientId;
        authorizeParams = {
            clientId,
            redirectUri: SIGNED_OUT_URI,
            scope: 'openid profile email',
            state: 'sign-in',
            codeChallenge: pkceChallenge(VERIFIER),
            codeChallengeMethod: 'S256',
        };
        await tokens.preGrantConsentFlow(EMAIL, PASSWORD, authorizeParams);
    });

    afterAll(async () => {
        await app.close();
    });

    /** Signs in and returns the browser's cookies and what the application received. */
    async function signIn() {
        const {flowIdCookie, csrfToken} = await tokens.initializeFlow(authorizeParams);
        const sidCookie = await tokens.login(EMAIL, PASSWORD, clientId, {flowIdCookie, csrfToken});
        const code = await tokens.getAuthorizationCode(authorizeParams, sidCookie, flowIdCookie);
        const issued = await tokens.exchangeAuthorizationCode(code, clientId, VERIFIER, SIGNED_OUT_URI);
        return {sidCookie, issued};
    }

    /** Opens a login page and leaves it: the browser keeps its flow_id cookie. */
    async function unfinishedSignIn() {
        return tokens.initializeFlow(authorizeParams);
    }

    async function hasLiveSession(sidCookie: string): Promise<boolean> {
        const response = await app.getHttpServer().get('/api/oauth/session-info').set('Cookie', sidCookie);
        return response.status === 200;
    }

    function postLogout(cookies: string[], body: Record<string, string>, accessToken?: string) {
        const request = app.getHttpServer().post('/api/oauth/logout').set('Cookie', cookies.join('; '));
        return (accessToken ? request.set('Authorization', `Bearer ${accessToken}`) : request).send(body);
    }

    /** What the end_session_endpoint tells the logout page. */
    async function openLogout(query: Record<string, string>, cookies: string[] = []) {
        const response = await app.getHttpServer()
            .get('/api/oauth/logout').query(query).set('Cookie', cookies.join('; ')).redirects(0);
        expect(response.status).toBe(302);
        const page = new URL(response.headers['location']);
        expect(page.pathname).toBe('/logout');
        const flowIdCookie = [].concat(response.headers['set-cookie'] ?? [])
            .find((cookie: string) => cookie.startsWith('flow_id='))?.split(';')[0];
        return {params: page.searchParams, flowIdCookie};
    }

    describe('with an access token', () => {
        it('works although a sign-in was started and left', async () => {
            const {sidCookie, issued} = await signIn();
            const {flowIdCookie} = await unfinishedSignIn();

            const response = await postLogout([sidCookie, flowIdCookie], {refresh_token: issued.refresh_token}, issued.access_token);

            expect(response.status).toBe(200);
            expect(await hasLiveSession(sidCookie)).toBe(false);
            const refreshed = await app.getHttpServer().post('/api/oauth/token')
                .send({grant_type: 'refresh_token', refresh_token: issued.refresh_token, client_id: clientId});
            expect(refreshed.body.error).toBe('invalid_grant');
        });

        it('still verifies a csrf_token that is sent', async () => {
            const {sidCookie, issued} = await signIn();
            const {flowIdCookie} = await unfinishedSignIn();

            const response = await postLogout([sidCookie, flowIdCookie], {csrf_token: 'f'.repeat(64)}, issued.access_token);

            expect(response.status).toBe(403);
            expect(await hasLiveSession(sidCookie)).toBe(true);
        });

        it('leaves the cookie of another session alone', async () => {
            const first = await signIn();
            const second = await signIn();
            const {sid} = app.jwtService().decode(first.issued.id_token) as { sid: string };

            const response = await postLogout([second.sidCookie], {sid}, first.issued.access_token);

            expect(response.status).toBe(200);
            expect(response.headers['set-cookie']).toBeUndefined();
            expect(await hasLiveSession(first.sidCookie)).toBe(false);
            expect(await hasLiveSession(second.sidCookie)).toBe(true);
        });
    });

    describe('with the session cookie only', () => {
        it.each([
            ['no token was handed out', async () => [] as string[]],
            ['a sign-in was started and left', async () => [(await unfinishedSignIn()).flowIdCookie]],
        ])('is refused without a csrf_token when %s', async (_when, otherCookies) => {
            const {sidCookie} = await signIn();

            const response = await postLogout([sidCookie, ...await otherCookies()], {});

            expect(response.status).toBe(403);
            expect(await hasLiveSession(sidCookie)).toBe(true);
        });

        it('is refused with an access token that is not valid', async () => {
            const {sidCookie, issued} = await signIn();

            const response = await postLogout([sidCookie], {}, `${issued.access_token.slice(0, -8)}AAAAAAAA`);

            expect(response.status).toBe(403);
            expect(await hasLiveSession(sidCookie)).toBe(true);
        });

        it('works with the csrf_token of the logout page', async () => {
            const {sidCookie} = await signIn();
            const {params, flowIdCookie} = await openLogout({}, [sidCookie]);

            const response = await postLogout([sidCookie, flowIdCookie!], {csrf_token: params.get('csrf_token')!});

            expect(response.status).toBe(200);
            expect(await hasLiveSession(sidCookie)).toBe(false);
        });

        it('succeeds when the session is over already', async () => {
            const {params, flowIdCookie} = await openLogout({});
            const response = await postLogout([flowIdCookie!], {csrf_token: params.get('csrf_token')!});
            expect(response.status).toBe(200);
        });
    });

    describe('started by an application', () => {
        it('asks the user first unless the ID token belongs to the session', async () => {
            const {sidCookie, issued} = await signIn();
            const other = await signIn();

            expect((await openLogout({id_token_hint: issued.id_token}, [sidCookie])).params.get('confirmed')).toBe('true');
            expect((await openLogout({id_token_hint: other.issued.id_token}, [sidCookie])).params.has('confirmed')).toBe(false);
            expect((await openLogout({client_id: clientId}, [sidCookie])).params.has('confirmed')).toBe(false);
            expect((await openLogout({}, [sidCookie])).params.has('confirmed')).toBe(false);
            // Nobody is signed in: nothing to ask
            expect((await openLogout({client_id: clientId})).params.get('confirmed')).toBe('true');
        });

        it('accepts the alias of a client like its clientId', async () => {
            const login = await app.getHttpServer().post('/api/oauth/token')
                .send({grant_type: 'password', username: EMAIL, password: PASSWORD, client_id: TENANT});
            const byAlias = await openLogout({client_id: TENANT});
            const byHint = await openLogout({id_token_hint: login.body.id_token});
            const byBoth = await openLogout({client_id: TENANT, id_token_hint: login.body.id_token});

            const defaultClientId = byAlias.params.get('client_id');
            expect(defaultClientId).toMatch(/^[0-9a-f-]{36}$/);
            expect(byHint.params.get('client_id')).toBe(defaultClientId);
            expect(byBoth.params.get('client_id')).toBe(defaultClientId);
        });

        it('returns the address to go back to with the state, once the session is over', async () => {
            const {sidCookie, issued} = await signIn();
            const {params, flowIdCookie} = await openLogout({
                id_token_hint: issued.id_token, post_logout_redirect_uri: SIGNED_OUT_URI, state: 'a b&c',
            }, [sidCookie]);

            const response = await postLogout([sidCookie, flowIdCookie!], Object.fromEntries(params));

            expect(response.status).toBe(200);
            const back = new URL(response.body.post_logout_redirect_uri);
            expect(back.origin + back.pathname).toBe(SIGNED_OUT_URI);
            expect(back.searchParams.get('state')).toBe('a b&c');
            expect(await hasLiveSession(sidCookie)).toBe(false);
        });

        it.each([
            ['an unregistered address', {post_logout_redirect_uri: 'https://elsewhere.example.com/'}],
            ['an address that only starts like it', {post_logout_redirect_uri: `${SIGNED_OUT_URI}/more`}],
            ['a script', {post_logout_redirect_uri: 'javascript:void(0)'}],
        ])('is refused with %s instead of the registered one', async (_what, redirect) => {
            const {sidCookie, issued} = await signIn();

            const opened = await app.getHttpServer()
                .get('/api/oauth/logout').query({client_id: clientId, ...redirect}).redirects(0);
            expect(opened.status).toBe(400);
            expect(opened.body.error).toBe('invalid_request');

            const posted = await postLogout([sidCookie], {client_id: clientId, ...redirect}, issued.access_token);
            expect(posted.status).toBe(400);
            expect(posted.body.post_logout_redirect_uri).toBeUndefined();
            expect(await hasLiveSession(sidCookie)).toBe(true);
        });

        it('is refused with an address but no client', async () => {
            const query = {post_logout_redirect_uri: SIGNED_OUT_URI};
            expect((await app.getHttpServer().get('/api/oauth/logout').query(query).redirects(0)).status).toBe(400);

            const {issued} = await signIn();
            expect((await postLogout([], query, issued.access_token)).status).toBe(400);
        });

        it('shows a refused request to a person on the logout page, not at the address in it', async () => {
            const response = await app.getHttpServer()
                .get('/api/oauth/logout')
                .query({client_id: clientId, post_logout_redirect_uri: 'https://elsewhere.example.com/'})
                .set('Accept', 'text/html')
                .redirects(0);

            expect(response.status).toBe(302);
            expect(response.headers['location']).toMatch(/\/logout\?error=invalid_request$/);
        });
    });
});

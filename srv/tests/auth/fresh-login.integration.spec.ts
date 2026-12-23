/**
 * An authorization request that asks for a new login: prompt=login, or max_age=0, which
 * OpenID Connect Core 1.0 §3.1.2.1 defines as equivalent.
 *
 * The user logs in once for such a request, also when the browser already has a session.
 * The request keeps that condition for as long as it is open, whatever the address looks
 * like when it comes back to the authorize endpoint.
 */
import {createHash, randomUUID} from 'crypto';
import {SharedTestFixture} from '../shared-test.fixture';

describe('authorization request that asks for a new login', () => {
    const CLIENT_ID = 'fresh-login-test.local';
    const EMAIL = 'admin@fresh-login-test.local';
    const PASSWORD = 'admin9000';
    // The auth server's own UI, so no consent screen comes in between
    const REDIRECT_URI = 'http://localhost:4200/oauth/callback';
    const CODE_VERIFIER = `fresh-login-${randomUUID()}-${randomUUID()}`;
    const CODE_CHALLENGE = createHash('sha256').update(CODE_VERIFIER).digest('base64url');

    let app: SharedTestFixture;

    beforeAll(() => {
        app = new SharedTestFixture();
    });

    afterAll(async () => {
        await app.close();
    });

    /** Keeps cookies between requests, like a browser. */
    class Browser {
        readonly cookies = new Map<string, string>();

        async authorize(params: Record<string, string>): Promise<URL> {
            const res = await app.getHttpServer()
                .get('/api/oauth/authorize')
                .query({
                    response_type: 'code',
                    client_id: CLIENT_ID,
                    redirect_uri: REDIRECT_URI,
                    scope: 'openid profile email',
                    code_challenge: CODE_CHALLENGE,
                    code_challenge_method: 'S256',
                    ...params,
                })
                .set('Cookie', this.cookieHeader())
                .redirects(0);
            expect(res.status).toBe(302);
            this.keepCookies(res.headers['set-cookie'] as any);
            return new URL(res.headers['location'], 'http://localhost');
        }

        /** Submits the login form the given redirect leads to. */
        async login(loginPage: URL): Promise<void> {
            const res = await app.getHttpServer()
                .post('/api/oauth/login')
                .send({
                    email: EMAIL,
                    password: PASSWORD,
                    client_id: CLIENT_ID,
                    csrf_token: loginPage.searchParams.get('csrf_token'),
                })
                .set('Cookie', this.cookieHeader());
            expect(res.status).toBe(201);
            this.keepCookies(res.headers['set-cookie'] as any);
        }

        private cookieHeader(): string {
            return [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
        }

        private keepCookies(setCookie: string[] = []): void {
            for (const header of setCookie) {
                const [pair, ...attributes] = header.split(';').map(part => part.trim());
                const name = pair.slice(0, pair.indexOf('='));
                if (attributes.includes('Max-Age=0')) {
                    this.cookies.delete(name);
                } else {
                    this.cookies.set(name, pair.slice(name.length + 1));
                }
            }
        }
    }

    const newState = () => `state-${randomUUID()}`;

    function expectLoginPage(url: URL) {
        expect(url.searchParams.get('code')).toBeNull();
        expect(url.pathname).toBe('/authorize');
        expect(url.searchParams.get('view')).toBe('login');
    }

    function expectCode(url: URL, state: string): string {
        expect(url.href.split('?')[0]).toBe(REDIRECT_URI);
        expect(url.searchParams.get('error')).toBeNull();
        expect(url.searchParams.get('state')).toBe(state);
        expect(url.searchParams.get('code')).toBeTruthy();
        return url.searchParams.get('code')!;
    }

    /** A browser whose user logged in earlier, for a request that did not ask for a new login. */
    async function browserWithSession(): Promise<Browser> {
        const browser = new Browser();
        const state = newState();
        await browser.login(await browser.authorize({state}));
        expectCode(await browser.authorize({state, session_confirmed: 'true'}), state);
        return browser;
    }

    describe.each([
        ['prompt=login', {prompt: 'login'}],
        ['max_age=0', {max_age: '0'}],
    ])('%s', (_name, ask: Record<string, string>) => {
        it('asks for the login although there is a session, and accepts the login just made', async () => {
            const browser = await browserWithSession();
            const state = newState();

            const loginPage = await browser.authorize({state, ...ask});
            expectLoginPage(loginPage);
            await browser.login(loginPage);

            // auth_time has whole seconds: the login still counts after the second is over
            await new Promise(resolve => setTimeout(resolve, 2100));
            const code = expectCode(await browser.authorize({state, ...ask, session_confirmed: 'true'}), state);

            const token = await app.getHttpServer().post('/api/oauth/token').send({
                grant_type: 'authorization_code',
                code,
                code_verifier: CODE_VERIFIER,
                client_id: CLIENT_ID,
                redirect_uri: REDIRECT_URI,
            });
            expect(token.status).toBe(200);
            const claims = app.jwtService().decode(token.body.id_token) as any;
            expect(claims.auth_time).toBeGreaterThan(Date.now() / 1000 - 30);
        });

        it('works for a user without a session', async () => {
            const browser = new Browser();
            const state = newState();

            const loginPage = await browser.authorize({state, ...ask});
            expectLoginPage(loginPage);
            await browser.login(loginPage);

            expectCode(await browser.authorize({state, ...ask, session_confirmed: 'true'}), state);
        });

        it('does not accept the session from before the request', async () => {
            const browser = await browserWithSession();
            const state = newState();

            expectLoginPage(await browser.authorize({state, ...ask}));

            expectLoginPage(await browser.authorize({state, ...ask}));
            expectLoginPage(await browser.authorize({state, ...ask, session_confirmed: 'true'}));
        });

        it('still needs the login when the address no longer asks for it', async () => {
            const browser = await browserWithSession();
            const state = newState();
            expectLoginPage(await browser.authorize({state, ...ask}));

            expectLoginPage(await browser.authorize({state, session_confirmed: 'true'}));
            expectLoginPage(await browser.authorize({state, session_confirmed: 'true', prompt: 'consent'}));
            expectLoginPage(await browser.authorize({state, session_confirmed: 'true', max_age: '86400'}));

            // prompt=none must not show any UI, so it gets the error for a missing login
            const silent = await browser.authorize({state, prompt: 'none'});
            expect(silent.searchParams.get('code')).toBeNull();
            expect(silent.searchParams.get('error')).toBe('login_required');
            expect(silent.searchParams.get('state')).toBe(state);
        });

        it('asks again for the next request', async () => {
            const browser = await browserWithSession();
            const first = newState();
            await browser.login(await browser.authorize({state: first, ...ask}));
            expectCode(await browser.authorize({state: first, ...ask, session_confirmed: 'true'}), first);

            expectLoginPage(await browser.authorize({state: newState(), ...ask, session_confirmed: 'true'}));
            expectLoginPage(await browser.authorize({state: first, ...ask, session_confirmed: 'true'}));
        });
    });

    it('keeps the condition for every open request when several tabs ask', async () => {
        const browser = await browserWithSession();
        const [first, second] = [newState(), newState()];
        expectLoginPage(await browser.authorize({state: first, prompt: 'login'}));
        expectLoginPage(await browser.authorize({state: second, prompt: 'login'}));

        expectLoginPage(await browser.authorize({state: first, session_confirmed: 'true'}));
        expectLoginPage(await browser.authorize({state: second, session_confirmed: 'true'}));
    });

    it('does not disturb a request that uses the existing session', async () => {
        const browser = await browserWithSession();
        expectLoginPage(await browser.authorize({state: newState(), prompt: 'login'}));

        const other = newState();
        expectCode(await browser.authorize({state: other, session_confirmed: 'true'}), other);
    });

    it('accepts the login after the user logged out from the session page', async () => {
        const browser = await browserWithSession();
        const state = newState();

        const loginPage = await browser.authorize({state, prompt: 'login', from_logout: 'true'});
        expectLoginPage(loginPage);
        await browser.login(loginPage);

        expectCode(await browser.authorize({state, prompt: 'login', session_confirmed: 'true'}), state);
    });
});

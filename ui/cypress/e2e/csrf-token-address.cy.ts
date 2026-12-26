/**
 * The csrf_token stays out of the address of the sign-in and sign-out pages.
 *
 * An address ends up in the browser history, in copied links and in screenshots. Whoever reads it there would get the
 * csrf_token of that sign-in. That is worth little: it only works together with the flow_id cookie of the same browser,
 * which scripts cannot read and which ends after 15 minutes. But it is a secret, and a secret does not belong into an
 * address (OWASP CSRF Prevention Cheat Sheet; RFC 9700 §4.3.1 says the same of authorization codes in the history).
 *
 * The user must not notice: every page still works, also after a reload or after going Back.
 *
 * The app is the sample app's consent page, registered for this spec's own tenant. cy.intercept only watches.
 */
describe('The csrf_token of the sign-in and sign-out pages', () => {
    const DOMAIN = 'csrf-token-address-test.local';
    const EMAIL = `admin@${DOMAIN}`;
    const PASSWORD = 'admin9000';
    const APP_URL = 'http://localhost:3000/consent-app.html';
    const END_SESSION_ENDPOINT = 'http://localhost:9001/api/oauth/logout';
    const APP = {name: `Csrf Address App ${Date.now()}`, alias: `csrf-address-app-${Date.now()}`};
    const CLIENT_ID = `${DOMAIN}.${APP.alias}`;

    /** The user agreed to these before the first test */
    const AGREED_SCOPE = 'openid profile';

    /** What the app asked for in its last sign-in */
    let appRequest: URLSearchParams;
    let signIns = 0;
    /** The address of the page that expectNoCsrfToken() looked at last */
    let address: string;

    /** Opens the app like a user would and presses its login button. */
    function loginFromApp({prompt, scope = AGREED_SCOPE}: { prompt?: string, scope?: string } = {}) {
        cy.visit('/');
        cy.visit(APP_URL);
        cy.get('#login-btn').invoke('attr', 'data-client-id', CLIENT_ID).invoke('attr', 'data-scope', scope);
        if (prompt) {
            cy.get('#login-btn').invoke('attr', 'data-prompt', prompt);
        }
        // A name of its own for each sign-in: cy.wait would give a later request of the sign-in before
        const alias = `authorize-${signIns += 1}`;
        cy.intercept('GET', '**/api/oauth/authorize*').as(alias);
        cy.get('#login-btn').click();
        cy.wait(`@${alias}`).then(({request}) => {
            appRequest = new URL(request.url).searchParams;
        });
    }

    /** The app sends the browser to the end_session_endpoint, without an ID token: the user is asked first. */
    function logoutFromApp() {
        cy.window().then((win) => {
            win.location.href = `${END_SESSION_ENDPOINT}?${new URLSearchParams({
                client_id: CLIENT_ID, post_logout_redirect_uri: APP_URL, state: 'signed-out',
            })}`;
        });
        cy.contains('Do you want to sign out?').should('be.visible');
    }

    function expectView(view: string) {
        cy.get(`app-authorize[data-view="${view}"]`, {timeout: 15000}).should('exist');
    }

    function fillInLogin() {
        // After Back the browser fills in what was typed before
        cy.get('#username').should('be.visible').clear().type(EMAIL);
        cy.get('#password').clear().type(PASSWORD);
        cy.get('#login-btn').click();
    }

    /**
     * Goes on from the page that is shown until the browser is back at the app with a code. Which pages come is up to
     * the server, so this does what each one asks for. An error page ends the test.
     */
    function goOnToApp(lastPage?: string) {
        const pageOf = (body: JQuery<HTMLElement>) =>
            body.find('#decodedToken').length ? 'app' : body.find('app-authorize').attr('data-view');

        cy.get('body', {timeout: 15000}).should((body) => {
            const next = ['app', 'login', 'consent', 'session-confirm'].filter((page) => page !== lastPage);
            expect(pageOf(body), `page after ${lastPage ?? 'opening it'}`).to.be.oneOf(next);
        }).then((body) => {
            const page = pageOf(body);
            if (page === 'app') {
                cy.location('search').should('include', 'code=');
                return;
            }
            if (page === 'login') {
                fillInLogin();
            } else {
                cy.contains('button', page === 'consent' ? 'Approve' : 'Continue').click();
            }
            goOnToApp(page);
        });
    }

    /** The app redeemed the code */
    function expectSignedInAtApp() {
        cy.get('#decodedToken', {timeout: 10000}).should('contain', DOMAIN);
    }

    /** Neither the address, nor the earlier pages in the history of the tab, nor the links and the text of the page */
    function expectNoCsrfToken() {
        cy.location('href').should('not.include', 'csrf_token').then((href) => {
            address = href;
        });
        cy.window().should((win) => {
            const history = (win as any).navigation.entries().map((entry: { url: string }) => entry.url);
            expect(history.join('\n'), 'history of the tab').not.to.include('csrf_token');
        });
        cy.get('body').should((body) => {
            const links = Array.from(body[0].querySelectorAll('a'), (link) => link.href);
            expect(links.join('\n'), 'links').not.to.include('csrf_token');
            expect(body[0].innerText, 'text').not.to.include('csrf_token');
        });
    }

    function expectAppRequestInAddress() {
        cy.location('search').should((search) => {
            const params = new URLSearchParams(search);
            const names = [
                'client_id', 'redirect_uri', 'response_type', 'scope', 'state', 'code_challenge', 'code_challenge_method',
            ];
            names.forEach((name) => {
                expect(appRequest.get(name), `${name} of the app`).to.be.a('string').and.not.be.empty;
                expect(params.get(name), name).to.eq(appRequest.get(name));
            });
        });
    }

    /** The page still sends the token, and it was not in the address under another name either. */
    function expectTokenSent(alias: string) {
        cy.wait(alias).then(({request, response}) => {
            expect(request.body.csrf_token, 'csrf_token in the request').to.be.a('string').and.not.be.empty;
            expect(address, 'address of the page').not.to.include(request.body.csrf_token);
            expect(response?.statusCode).to.be.oneOf([200, 201]);
        });
    }

    before(() => {
        cy.login(EMAIL, PASSWORD, DOMAIN);
        cy.userOpenTenantOverview();
        cy.addAppFromOverview(APP.name, APP.alias, APP_URL, 'App of csrf-token-address.cy.ts', {onboardingEnabled: false});

        loginFromApp();
        goOnToApp();
        expectSignedInAtApp();
    });

    beforeEach(() => {
        // The user is still signed in after before()
        cy.clearAllCookies();
    });

    describe('is not in the address', () => {
        it('of the login page, and signing in works', () => {
            loginFromApp();
            expectView('login');

            expectNoCsrfToken();
            expectAppRequestInAddress();

            cy.intercept('POST', '**/api/oauth/login').as('login');
            fillInLogin();
            expectTokenSent('@login');
            expectSignedInAtApp();
        });

        it('of the consent page, and agreeing works', () => {
            loginFromApp({prompt: 'consent'});
            expectView('login');
            fillInLogin();
            expectView('consent');

            expectNoCsrfToken();
            expectAppRequestInAddress();

            cy.intercept('POST', '**/api/oauth/consent').as('consent');
            cy.contains('button', 'Approve').click();
            expectTokenSent('@consent');
            expectSignedInAtApp();
        });

        it('of the page that asks to continue as the same user, and both answers work', () => {
            loginFromApp();
            goOnToApp();

            loginFromApp();
            expectView('session-confirm');
            expectNoCsrfToken();
            expectAppRequestInAddress();
            cy.contains('button', 'Continue').click();
            expectSignedInAtApp();

            loginFromApp();
            expectView('session-confirm');
            expectNoCsrfToken();
            cy.intercept('POST', '**/api/oauth/logout').as('logout');
            cy.contains('button', 'Logout').click();
            expectTokenSent('@logout');

            // The next user can log in from here
            expectView('login');
            expectNoCsrfToken();
            goOnToApp();
            expectSignedInAtApp();
        });

        it('of the page that asks whether to sign out, and signing out works', () => {
            loginFromApp();
            goOnToApp();
            logoutFromApp();

            expectNoCsrfToken();
            cy.location('search').should((search) => {
                const params = new URLSearchParams(search);
                expect(params.get('client_id')).to.be.a('string').and.not.be.empty;
                expect(params.get('post_logout_redirect_uri')).to.eq(APP_URL);
                expect(params.get('state')).to.eq('signed-out');
            });

            cy.intercept('POST', '**/api/oauth/logout').as('logout');
            cy.get('#SIGN_OUT_BTN').click();
            expectTokenSent('@logout');
            cy.url({timeout: 15000}).should('eq', `${APP_URL}?state=signed-out`);

            loginFromApp();
            expectView('login');
        });

        it('of the page that says the user is signed out', () => {
            cy.visit('/logout');
            cy.contains('You have been logged out').should('be.visible');

            expectNoCsrfToken();
        });
    });

    describe('is not missed when a page is opened again', () => {
        it('works after a reload of the login page', () => {
            loginFromApp();
            expectView('login');

            cy.reload();

            goOnToApp();
            expectSignedInAtApp();
        });

        it('works after a reload of the consent page, and the user is still asked', () => {
            // No other test asks for the email address, so the user has not agreed to it yet
            loginFromApp({scope: `${AGREED_SCOPE} email`});
            expectView('login');
            fillInLogin();
            expectView('consent');
            cy.intercept('POST', '**/api/oauth/consent').as('consent');

            cy.reload();

            goOnToApp();
            cy.get('@consent.all').should('have.length', 1);
            expectSignedInAtApp();
        });

        it('works after a reload of the consent page that the app asked for, and the user is still asked', () => {
            // The user agreed to this before, but the app wants the question again (OIDC Core §3.1.2.1, prompt=consent)
            loginFromApp({prompt: 'consent'});
            expectView('login');
            fillInLogin();
            expectView('consent');
            cy.intercept('POST', '**/api/oauth/consent').as('consent');

            cy.reload();

            goOnToApp();
            cy.get('@consent.all').should('have.length', 1);
            expectSignedInAtApp();
        });

        it('works after a reload of the page that asks to continue as the same user', () => {
            loginFromApp();
            goOnToApp();
            loginFromApp();
            expectView('session-confirm');

            cy.reload();

            cy.contains('button', 'Logout').click();
            expectView('login');
            goOnToApp();
            expectSignedInAtApp();
        });

        it('works after a reload of the page that asks whether to sign out', () => {
            loginFromApp();
            goOnToApp();
            logoutFromApp();

            cy.reload();

            cy.contains('Do you want to sign out?').should('be.visible');
            cy.get('#SIGN_OUT_BTN').click();
            cy.url({timeout: 15000}).should('eq', `${APP_URL}?state=signed-out`);
        });

        it('works after going Back from the app to the login page', () => {
            loginFromApp();
            expectView('login');
            goOnToApp();
            expectSignedInAtApp();

            cy.go('back');

            // The app takes each answer once, so a second token is not expected: only that the server goes along
            goOnToApp('app');
        });
    });

    /** A link that anybody can make. Only the server may say that no question is needed. */
    describe('a link to the logout page that says confirmed=true and has no csrf_token', () => {
        function openLinkAndExpectQuestion() {
            cy.intercept('POST', '**/api/oauth/logout').as('logout');
            cy.visit(`/logout?${new URLSearchParams({
                confirmed: 'true', client_id: CLIENT_ID, post_logout_redirect_uri: APP_URL,
            })}`);

            cy.contains('Do you want to sign out?').should('be.visible');
            cy.get('@logout.all').should('have.length', 0);

            // Still signed in: the server asks for no password
            loginFromApp();
            expectView('session-confirm');
            cy.contains(EMAIL).should('be.visible');
        }

        it('asks a signed-in user first', () => {
            cy.login(EMAIL, PASSWORD, DOMAIN);

            openLinkAndExpectQuestion();
        });

        it('asks first when a login page was open before', () => {
            cy.login(EMAIL, PASSWORD, DOMAIN);
            // The app wants a new login, so the page comes up although the user is signed in
            loginFromApp({prompt: 'login'});
            expectView('login');
            cy.getCookie('flow_id').should('exist');

            openLinkAndExpectQuestion();
        });
    });
});

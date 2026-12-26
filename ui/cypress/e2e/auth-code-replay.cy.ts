/**
 * A callback address is used a second time (RFC 6749 §4.1.2).
 *
 * The attack: someone steals the authorization code and redeems it before the app does. The app's own attempt is then
 * the second use, which the server refuses. It can't tell which of the two is the thief, so what the first one got must
 * stop working. Otherwise the thief's refresh token goes on giving tokens for the user's account for weeks.
 *
 * The first use here is the sample app, which keeps the refresh token on its page. The second is another copy of the
 * same page, in a frame because a test has only one window. That copy gets the state and the PKCE verifier of the
 * sign-in: the page forgets both after the first use, and without them it does not send the code again.
 */
import {finishLoginAtApp} from '../support/helpers';

describe('A callback address that is used a second time', () => {
    const DOMAIN = 'code-replay-test.local';
    const EMAIL = `admin@${DOMAIN}`;
    const PASSWORD = 'admin9000';
    const APP_URL = 'http://localhost:3000/app-owned-roles.html';

    /** Opens the app like a user would and signs in on the auth server. */
    function loginFromApp() {
        cy.visit('/login');
        cy.visit(`${APP_URL}?client_id=${DOMAIN}`);
        cy.intercept('POST', '**/api/oauth/token').as('tokenRequest');
        cy.get('#login-btn').click();

        cy.get('app-authorize[data-view="login"]').should('exist');
        cy.get('#username').type(EMAIL);
        cy.get('#password').type(PASSWORD);
        cy.get('#login-btn').click();
        finishLoginAtApp(APP_URL);
        cy.get('#login-btn').should('contain', 'Logout');
    }

    /** Opens the address the app is at in a second copy of its page, which knows the secrets of the sign-in. */
    function openCallbackAgain(codeVerifier: string) {
        cy.window().then((win) => {
            win.sessionStorage.setItem('oauth-state', new URLSearchParams(win.location.search).get('state')!);
            win.sessionStorage.setItem('pkce-code-verifier', codeVerifier);
            const frame = win.document.createElement('iframe');
            frame.id = 'second-use';
            frame.src = win.location.href;
            win.document.body.appendChild(frame);
        });
    }

    it('ends the sign-in of the app that used it first', () => {
        loginFromApp();
        cy.wait('@tokenRequest').then(({request, response}) => {
            expect(response?.statusCode, 'first use of the code').to.equal(200);
            const firstUse = new URLSearchParams(request.body);

            // The app can renew its tokens
            cy.contains('button', 'Refresh token').click();
            cy.wait('@tokenRequest').its('response.statusCode').should('equal', 200);
            cy.get('#decodedToken').should('contain', '"grant_type": "refresh_token"');

            openCallbackAgain(firstUse.get('code_verifier')!);
            cy.wait('@tokenRequest').then((second) => {
                expect(new URLSearchParams(second.request.body).get('code')).to.equal(firstUse.get('code'));
                expect(second.response?.statusCode, 'second use of the code').to.equal(400);
                expect(second.response?.body.error).to.equal('invalid_grant');
            });
            cy.get('#second-use').should(($frame) => {
                const page = ($frame[0] as HTMLIFrameElement).contentDocument;
                expect(page?.querySelector('#decodedToken')?.textContent).to.contain('Token exchange failed');
            });
        });

        // Now it can't any more
        cy.contains('button', 'Refresh token').click();
        cy.wait('@tokenRequest').then(({request, response}) => {
            expect(new URLSearchParams(request.body).get('grant_type')).to.equal('refresh_token');
            expect(response?.statusCode, 'renewal after the code was used twice').to.equal(400);
            expect(response?.body.error).to.equal('invalid_grant');
        });
        cy.get('#decodedToken').should('contain', 'Token refresh failed');
    });

    // The UI sends a code only once, so opening its own callback address again must not sign anyone out
    it('leaves a user of the UI signed in', () => {
        cy.intercept('GET', '**/oauth/callback*').as('callback');
        cy.login(EMAIL, PASSWORD, DOMAIN);

        cy.intercept('POST', '**/api/oauth/token').as('tokenRequest');
        cy.get('@callback').its('request.url').should('contain', 'code=').then((url) => cy.visit(url as unknown as string));
        cy.contains('h1', 'Sign-in failed').should('be.visible');
        cy.get('@tokenRequest.all').should('have.length', 0);

        // The access token is gone, so the next page needs the refresh token of the sign-in
        cy.window().then((win) => {
            const [header, claims, signature] = win.sessionStorage.getItem('auth-token')!.split('.');
            const expired = {...JSON.parse(atob(claims.replace(/-/g, '+').replace(/_/g, '/'))), exp: 1};
            win.sessionStorage.setItem('auth-token', `${header}.${btoa(JSON.stringify(expired))}.${signature}`);
        });
        cy.visit('/home');
        cy.wait('@tokenRequest').then(({request, response}) => {
            expect(request.body.grant_type).to.equal('refresh_token');
            expect(response?.statusCode).to.equal(200);
        });
        cy.contains('app-tile', 'Tenant Overview').should('be.visible');
    });
});

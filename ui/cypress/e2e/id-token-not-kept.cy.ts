/**
 * The UI of the auth server does not keep the ID token.
 *
 * The UI checks the ID token once, during the sign-in, and never needs it again. In sessionStorage every script on the
 * page could read it, for example one from a broken dependency: a signed token with the user's name, email address and
 * session ID. Such a script can read the access token as well, so this does not stop it. It only finds less.
 *
 * Tokens are recognised by what is in them and not by the name they are stored under. cy.intercept only watches.
 */
describe('The ID token after a sign-in to the auth server', () => {
    const EMAIL = Cypress.env('shireTenantAdminEmail');
    const PASSWORD = Cypress.env('shireTenantAdminPassword');
    const CLIENT_ID = Cypress.env('shireTenantAdminClientId');

    type Claims = Record<string, unknown>;

    /** The claims of every JWT in a text */
    function tokensIn(text: string): Claims[] {
        const tokens = text.match(/[\w-]+\.[\w-]+\.[\w-]+/g) ?? [];
        return tokens.flatMap((token) => {
            try {
                const claims = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
                return claims && typeof claims === 'object' ? [claims] : [];
            } catch {
                return []; // Three words with dots between them, such as a domain
            }
        });
    }

    /** OIDC Core §2 and §3.1.3.6: only an ID token has these. The first test below looks at both kinds. */
    const isIdToken = (claims: Claims) => 'nonce' in claims || 'at_hash' in claims;

    function expectOnlyAccessTokenStored() {
        cy.window().should((win) => {
            const stored = [win.sessionStorage, win.localStorage].flatMap((storage) => Object.values(storage) as string[]);
            const tokens = stored.flatMap(tokensIn);

            expect(tokens.filter((claims) => !isIdToken(claims)), 'stored access tokens').to.have.length(1);
            const claimsOfIdTokens = tokens.filter(isIdToken).map((claims) => Object.keys(claims).join(', ')).join('\n');
            expect(claimsOfIdTokens, 'claims of stored ID tokens').to.eq('');
        });
    }

    it('is not in the storage of the browser, and the user stays signed in', () => {
        cy.visit('/');
        cy.login(EMAIL, PASSWORD, CLIENT_ID);

        cy.get('@authCode').then(({response}: any) => {
            const [idToken] = tokensIn(response.body.id_token);
            const [accessToken] = tokensIn(response.body.access_token);
            expect(isIdToken(idToken), 'the ID token of this sign-in is recognised').to.be.true;
            expect(isIdToken(accessToken), 'the access token is taken for an ID token').to.be.false;
        });
        expectOnlyAccessTokenStored();

        cy.reload();
        cy.location('pathname').should('eq', '/home');
        cy.contains('app-tile', 'Tenant Overview').should('be.visible');
        expectOnlyAccessTokenStored();
    });

    it('is not needed to sign out', () => {
        cy.visit('/');
        cy.login(EMAIL, PASSWORD, CLIENT_ID);

        cy.logout();

        // Signed out on the server too: it asks for the password again
        cy.visit(`/login?client_id=${CLIENT_ID}`);
        cy.get('app-authorize[data-view="login"]', {timeout: 15000}).should('exist');
    });
});

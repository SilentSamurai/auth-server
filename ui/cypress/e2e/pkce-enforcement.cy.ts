/**
 * PKCE Enforcement E2E Tests
 *
 * Verifies PKCE behavior through the full UI flow using the external app:
 * - A public client needs PKCE also with requirePkce=false (RFC 9700 §2.1.1, RFC 7636 §4.4.1)
 *   (user clicks login on external app, gets redirected back with an error and never sees a login page)
 * - Client with requirePkce=true gets an error redirect when no PKCE is provided
 *
 * Uses the isolated "pkce-e2e-test.local" tenant (requirePkce=false by default)
 * and the "Shire PKCE Required" client (requirePkce=true).
 * The login of a public client with PKCE is in pkce-downgrade.cy.ts and external-login.cy.ts.
 */
describe('PKCE Enforcement', () => {

    beforeEach(() => {
        cy.visit('/');
    });

    // Full UI flow: external app (no PKCE) → /authorize → straight back to the app with the error
    it('requirePkce=false: a public client is sent back with an error without PKCE', () => {
        // Visit the external app's no-PKCE page (defaults to pkce-e2e-test.local client)
        cy.visit('http://localhost:3000/no-pkce.html');

        // Click login — this redirects to /api/oauth/authorize without code_challenge
        cy.get('#login-btn').click();

        // No login page: the user is back at the app, which shows the error
        cy.url().should('match', /^http:\/\/localhost:3000\/no-pkce\.html\?.*error=invalid_request/);
        cy.get('#error-code').should('be.visible').and('have.text', 'invalid_request');
        cy.get('#decodedToken').should('be.empty');
    });

    // Full UI flow: requirePkce=true client → error redirect when no PKCE provided
    it('requirePkce=true: OAuth flow returns error without PKCE', () => {
        // Log in to get the PKCE-required client ID
        cy.login(
            Cypress.env('shireTenantAdminEmail'),
            Cypress.env('shireTenantAdminPassword'),
            Cypress.env('shireTenantAdminClientId'),
        );

        cy.window().then((win) => {
            const token = win.sessionStorage.getItem('auth-token')!;

            cy.request({
                method: 'GET',
                url: '/api/clients/my/clients',
                headers: {Authorization: `Bearer ${token}`},
            }).then((resp) => {
                const pkceClient = resp.body.find((c: any) => c.name === 'Shire PKCE Required');
                expect(pkceClient, 'Seeded client "Shire PKCE Required" not found').to.exist;

                const redirectUri = 'https://pkce-required-e2e.example.com/callback';

                // Call authorize endpoint without code_challenge for a requirePkce=true client
                cy.request({
                    method: 'GET',
                    url: '/api/oauth/authorize',
                    qs: {
                        response_type: 'code',
                        client_id: pkceClient.clientId,
                        redirect_uri: redirectUri,
                        state: 'pkce-required-test',
                        scope: 'openid profile email',
                    },
                    followRedirect: false,
                }).then((authResp) => {
                    // Should redirect with error (not to the login UI)
                    expect(authResp.status).to.eq(302);
                    const location = authResp.headers['location'] as string;
                    const url = new URL(location);
                    expect(url.searchParams.get('error')).to.eq('invalid_request');
                    expect(url.searchParams.get('error_description')).to.contain('code_challenge');
                    expect(url.searchParams.get('state')).to.eq('pkce-required-test');
                });
            });
        });
    });
});

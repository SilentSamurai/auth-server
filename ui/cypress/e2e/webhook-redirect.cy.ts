/**
 * Test Webhook against a webhook that redirects (server-side request forgery)
 *
 * The attacker is a tenant admin, and anyone can register a tenant. They give their app a webhook on their own server,
 * which redirects to an address that only the auth server can reach, and press "Run Test": the auth server follows the
 * redirect, and the dialog shows them the answer of the internal service. No RFC section covers it: OWASP API7:2023,
 * CWE-918.
 * Uses its own tenant (webhook-address-test.local) and its own servers (cypress/webhook-server-tasks.ts).
 */
describe('Test Webhook and redirects', () => {
    const DOMAIN = 'webhook-address-test.local';
    const suffix = Date.now().toString(36);
    const SECRET = `internal-secret-${suffix}`;

    let webhooks: { honest: string; failing: string; redirecting: string };

    before(() => {
        cy.task<typeof webhooks>('startWebhookServers', SECRET).then((addresses) => {
            webhooks = addresses;
        });
    });

    after(() => {
        cy.task('stopWebhookServers');
    });

    beforeEach(() => {
        cy.login(`admin@${DOMAIN}`, 'admin9000', DOMAIN);
        cy.userOpenTenantOverview();
    });

    function createAppAndTestItsWebhook(name: string, onboardingCallbackUrl: string) {
        cy.addAppFromOverview(`${name} ${suffix}`, `${name.toLowerCase()}-${suffix}`, 'http://localhost:3000', name,
            {onboardingCallbackUrl});
        cy.contains('tr', `${name} ${suffix}`).find('button[aria-label="Test webhook"]').click();
        cy.get('app-test-webhook').contains('button', 'Run Test').click();
        cy.get('app-test-webhook').contains('button', 'Run Again').should('be.visible');
    }

    it('shows the answer of a webhook that works', () => {
        createAppAndTestItsWebhook('Honest', webhooks.honest);

        ['Onboard', 'Offboard'].forEach((call) => {
            cy.contains('app-test-webhook .card', call)
                .should('contain', '200')
                .and('contain', 'responded successfully')
                .and('contain', 'hello from the app');
        });
    });

    it('says that a webhook fails', () => {
        createAppAndTestItsWebhook('Failing', webhooks.failing);

        ['Onboard', 'Offboard'].forEach((call) => {
            cy.contains('app-test-webhook .card', call)
                .should('have.class', 'border-danger')
                .and('contain', '500')
                .and('not.contain', 'responded successfully');
        });
        cy.get('app-test-webhook').contains('button', 'Run Again').click();
        cy.get('app-test-webhook').contains('button', 'Run Test').should('be.visible');
    });

    it('does not fetch what a webhook redirects to', () => {
        createAppAndTestItsWebhook('Redirecting', webhooks.redirecting);

        cy.get('app-test-webhook').should('not.contain', SECRET);
        ['Onboard', 'Offboard'].forEach((call) => {
            cy.contains('app-test-webhook .card', call)
                .should('have.class', 'border-danger')
                .and('not.contain', 'responded successfully');
        });
        cy.task('internalServiceRequests').should('deep.equal', []);
    });
});

/**
 * Client ID token signing algorithm — E2E
 *
 * A client can have its ID tokens signed with RS256 (the default) or with its tenant's
 * own signing algorithm (id_token_signed_response_alg, OIDC Registration 1.0 §2):
 *
 *   - Both client screens offer exactly those algorithms, in the create and edit dialogs,
 *     and show the client's choice.
 *   - A login through a client set to Ed25519 gets an Ed25519 ID token.
 *   - The tenant can't switch to another algorithm while a client depends on the current
 *     one; the Rotate Key dialog says which client.
 *
 * Everything goes through the UI against the real backend. cy.intercept only reads the
 * traffic the UI generates; no response is stubbed and no API is called directly.
 */

/** Decode one base64url JWT segment */
function decodeSegment(segment: string): any {
    const base64 = segment.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    return JSON.parse(atob(padded));
}

function jwtHeader(token: string): any {
    return decodeSegment(token.split('.')[0]);
}

describe('Client ID token signing algorithm', () => {

    const SUPER_ADMIN_EMAIL = Cypress.env('superAdminEmail');
    const SUPER_ADMIN_PASSWORD = Cypress.env('superAdminPassword');

    const ts = Date.now().toString(36);
    const TENANT_NAME = `cita-e2e-${ts}`.substring(0, 20);
    const TENANT_DOMAIN = `cita-e2e-${ts}.com`;
    const CLIENT_NAME = `cita-client-${ts}`;

    before(() => {
        cy.adminLogin(SUPER_ADMIN_EMAIL, SUPER_ADMIN_PASSWORD);
        cy.adminCreateTenant(TENANT_NAME, TENANT_DOMAIN);
    });

    after(() => {
        cy.adminLogin(SUPER_ADMIN_EMAIL, SUPER_ADMIN_PASSWORD);
        cy.adminDeleteTenant(TENANT_DOMAIN);
    });

    function adminLogin() {
        cy.adminLogin(SUPER_ADMIN_EMAIL, SUPER_ADMIN_PASSWORD);
    }

    /** The tenant's creator is its admin, so the same account signs in to the tenant itself */
    function tenantLogin() {
        cy.login(SUPER_ADMIN_EMAIL, SUPER_ADMIN_PASSWORD, TENANT_DOMAIN);
    }

    function expectOfferedAlgorithms(algorithms: string[]) {
        cy.get('#idTokenSignedResponseAlg option').should(($options) => {
            expect([...$options].map((option) => option.textContent!.trim())).to.deep.equal(algorithms);
        });
    }

    function openAdminClient(name: string) {
        cy.goToAdminPage('CL01');
        cy.get('#FILTER_FIELD_name').clear().type(name);
        cy.get('#default_FILTER_BAR_GO_BTN').click();
        cy.contains('td a', name).click();
        cy.url().should('include', '/admin/CL02/');
    }

    function openRotateKeyDialog() {
        cy.adminGoToTenantObjectPage(TENANT_DOMAIN);
        cy.get('#KEYS_SECTION_NAV').click();
        cy.get('#ROTATE_KEY_BTN').click();
    }

    /** On a client page: pick the algorithm in the Edit dialog and check the page shows it */
    function changeAlgorithm(from: string, to: string) {
        cy.get('#CLIENT_ID_TOKEN_ALGORITHM').should('have.text', from);
        cy.get('#EDIT_CLIENT_BTN').click();
        expectOfferedAlgorithms(['RS256', 'Ed25519']);
        cy.get('#idTokenSignedResponseAlg').should('have.value', from).select(to);

        cy.intercept('PATCH', '**/api/clients/*').as('updateClient');
        cy.get('.modal-footer').contains('button', 'Update').click();
        cy.wait('@updateClient').then(({request, response}) => {
            // Only what changed is sent
            expect(request.body).to.deep.equal({idTokenSignedResponseAlg: to});
            expect(response?.statusCode).to.equal(200);
        });
        cy.get('ngb-modal-window').should('not.exist');
        cy.get('#CLIENT_ID_TOKEN_ALGORITHM').should('have.text', to);
    }

    it('offers only RS256 while the tenant signs with RS256', () => {
        adminLogin();
        cy.goToAdminPage('CL01');
        cy.contains('button', 'Create Client').click();
        cy.contains('#tenantSelect option', TENANT_DOMAIN).then(($option) => {
            cy.get('#tenantSelect').select($option.text().trim());
        });
        expectOfferedAlgorithms(['RS256']);
        cy.get('.modal-footer').contains('button', 'Cancel').click();
    });

    it('switches the tenant to Ed25519, which replaces the EdDSA name in the picker', () => {
        adminLogin();
        openRotateKeyDialog();
        cy.get('#rotate\\.key\\.algorithm option[value="EdDSA"]').should('not.exist');
        cy.get('#rotate\\.key\\.algorithm').select('Ed25519');
        cy.get('#ROTATE_KEY_CONFIRM_BTN').click();
        cy.get('ngb-modal-window').should('not.exist');
        cy.get('#TENANT_SIGNING_ALGORITHM').should('have.text', 'Ed25519');
    });

    it('creates a client with Ed25519 ID tokens in the tenant section', () => {
        tenantLogin();
        cy.userOpenClientList();
        cy.get('#CREATE_CLIENT_BTN').click();
        cy.get('#name').type(CLIENT_NAME);
        cy.get('#alias').type(CLIENT_NAME);
        cy.get('#redirectUris').type('https://example.com/callback');
        expectOfferedAlgorithms(['RS256', 'Ed25519']);
        cy.get('#idTokenSignedResponseAlg').should('have.value', 'RS256').select('Ed25519');

        cy.intercept('POST', '**/api/clients/create').as('createClient');
        cy.get('.modal-footer').contains('button', 'Create').click();
        cy.wait('@createClient').its('response.statusCode').should('be.oneOf', [200, 201]);
        cy.get('.modal-footer').contains('button', 'Close').click();

        cy.contains('td a', CLIENT_NAME).click();
        cy.get('#CLIENT_ID_TOKEN_ALGORITHM').should('have.text', 'Ed25519');
    });

    it('changes the client back to RS256 in the admin section', () => {
        adminLogin();
        openAdminClient(CLIENT_NAME);
        changeAlgorithm('Ed25519', 'RS256');

        // Stored, not just shown
        cy.reload();
        cy.get('#CLIENT_ID_TOKEN_ALGORITHM').should('have.text', 'RS256');
    });

    it('signs the ID token of a login with Ed25519 once its client is set to it', () => {
        // The tenant's default client is the one its login page uses
        tenantLogin();
        cy.get<any>('@authCode').its('response.body').then((before: any) => {
            expect(jwtHeader(before.access_token).alg).to.equal('Ed25519');
            expect(jwtHeader(before.id_token).alg).to.equal('RS256');
        });

        cy.userOpenClientList();
        cy.contains('td a', 'Default Client').click();
        cy.url().should('include', '/CL02/');
        changeAlgorithm('RS256', 'Ed25519');

        tenantLogin();
        cy.get<any>('@authCode').its('response.body').then((after: any) => {
            // The tenant's Ed25519 key signs both tokens now
            const accessHeader = jwtHeader(after.access_token);
            expect(accessHeader.alg).to.equal('Ed25519');
            expect(jwtHeader(after.id_token)).to.include({alg: 'Ed25519', kid: accessHeader.kid});
        });
    });

    it('refuses to switch the tenant while a client depends on Ed25519, and names it', () => {
        adminLogin();
        openRotateKeyDialog();
        cy.get('#rotate\\.key\\.algorithm').should('have.value', 'Ed25519').select('ES256');
        cy.get('#ROTATE_KEY_CONFIRM_BTN').click();
        cy.get('#ROTATE_KEY_ERROR').should('be.visible').and('contain.text', `${TENANT_DOMAIN} (Ed25519)`);
        cy.get('#ROTATE_KEY_CANCEL_BTN').click();
        cy.get('#TENANT_SIGNING_ALGORITHM').should('have.text', 'Ed25519');
    });
});

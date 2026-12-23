/**
 * Super admin: creating and changing apps, and the one-time client secret — E2E
 *
 * A refused app keeps its dialog, with the reason and everything that was typed. What is
 * typed in the Update App dialog shows in the list only once it is saved.
 *
 * Uses admin-lists-test.local. Everything goes through the UI against the real backend.
 */
describe('Super admin: app and client dialogs', () => {

    const TENANT = 'admin-lists-test.local';
    const suffix = Date.now().toString(36);
    const APP = `App ${suffix}`;
    const ALIAS = `app-${suffix}`;
    const CLIENT = `client-${suffix}`;

    beforeEach(() => {
        cy.adminLogin(Cypress.env('superAdminEmail'), Cypress.env('superAdminPassword'));
    });

    function filterApps() {
        cy.goToAdminPage('AP01');
        cy.get('#FILTER_FIELD_name').type(`${suffix}{enter}`);
    }

    function chooseTenant() {
        cy.contains('#tenantSelect option', TENANT).then(($option) => {
            cy.get('#tenantSelect').select($option.text().trim());
        });
    }

    const footer = (button: string) => cy.get('.modal-footer').contains('button', button);
    const refusal = () => cy.get('.modal-footer [role="alert"]');

    it('keeps the input of a refused new app, and creates it once', () => {
        filterApps();
        cy.contains('button', 'Create App').click();
        chooseTenant();
        cy.get('#name').type(APP);
        cy.get('#alias').type(ALIAS);
        cy.get('#appUrl').type('not an address');
        footer('Create').click();

        refusal().should('be.visible').and('contain.text', 'App URL is not a valid');
        cy.get('#name').should('have.value', APP);
        cy.get('#alias').should('have.value', ALIAS);

        cy.intercept('POST', '**/api/apps/create').as('createApp');
        cy.get('#appUrl').clear().type('https://app.example.com');
        footer('Create').dblclick();
        cy.contains('App created successfully').should('be.visible');
        cy.get('@createApp.all').should('have.length', 1);

        footer('Done').click();
        cy.contains('td', APP).should('exist');
    });

    it('shows the client ID and alias of the app', () => {
        filterApps();
        cy.intercept('POST', '**/api/search/Apps').as('searchApps');
        cy.get('button[aria-label="Refresh"]').click();
        cy.wait('@searchApps').its('response.body.data').then((apps: any[]) => {
            cy.contains('tr', APP).find('button[aria-label="Edit app"]').click();
            cy.get('#APP_CLIENT_ID').should('have.text', apps[0].client.clientId);
            cy.get('#APP_ALIAS').should('have.text', `${TENANT}.${ALIAS}`);
        });
    });

    it('keeps the input of a refused change, and the list as it was', () => {
        filterApps();
        cy.contains('tr', APP).find('button[aria-label="Edit app"]').click();
        cy.get('#name').clear().type(`${APP} changed`);
        cy.get('#appUrl').clear().type('not an address');
        footer('Update').click();

        refusal().should('be.visible').and('contain.text', 'App URL is not a valid');
        cy.get('#name').should('have.value', `${APP} changed`);
        cy.get('#appUrl').should('have.value', 'not an address');

        footer('Cancel').click();
        cy.get('ngb-modal-window').should('not.exist');
        cy.contains('tr', APP).should('contain.text', 'https://app.example.com').and('not.contain.text', 'changed');

        cy.contains('tr', APP).find('button[aria-label="Edit app"]').click();
        cy.get('#name').should('have.value', APP).clear().type(`${APP} changed`);
        footer('Update').click();
        cy.contains('td', `${APP} changed`).should('exist');
    });

    it('deletes the app after a confirmation that names it', () => {
        filterApps();
        cy.contains('tr', APP).find('button[aria-label="Delete app"]').click();
        cy.get('ngb-modal-window').should('contain.text', APP).and('not.contain.text', '<b>');
        cy.get('#CONFIRMATION_YES_BTN').click();
        cy.contains('td', APP).should('not.exist');
    });

    it('shows why a client is refused next to the button, and keeps its secret on screen on Escape', () => {
        cy.goToAdminPage('CL01');
        cy.get('#FILTER_FIELD_name').type(`${suffix}{enter}`);
        cy.contains('button', 'Create Client').click();
        chooseTenant();
        cy.get('#name').type(CLIENT);
        cy.get('#alias').type('Not An Alias');
        footer('Create').click();
        refusal().should('be.visible').and('contain.text', 'alias');

        cy.get('#alias').clear().type(CLIENT);
        footer('Create').click();
        cy.contains('This secret will not be shown again').should('be.visible');
        cy.get('ngb-modal-window').should('have.length', 1).trigger('keydown', {key: 'Escape', code: 'Escape', keyCode: 27, which: 27});
        cy.wait(500);
        cy.get('ngb-modal-window pre').should('be.visible').invoke('text').should('not.be.empty');
        footer('Close').click();
        cy.contains('td', CLIENT).should('exist');

        cy.contains('tr', CLIENT).find('button[aria-label="Delete client"]').click();
        cy.get('ngb-modal-window').should('contain.text', CLIENT);
        cy.get('#CONFIRMATION_YES_BTN').click();
        cy.contains('td', CLIENT).should('not.exist');
    });
});

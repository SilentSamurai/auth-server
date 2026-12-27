/**
 * The UI on a phone — E2E
 *
 * What a person needs to get things done on a small screen, in both sections:
 *
 *   - No page scrolls sideways, however long its title is.
 *   - The menu opens, leads to a page and gets out of the way again.
 *   - A list is on the first screen, shows whole rows with their buttons, and scrolls with the page.
 *   - A client can be opened, edited and deleted; a dialog's buttons are within reach.
 *   - Nothing lies over the buttons of a row, and the browser doesn't zoom in on a field.
 *
 * Cypress scrolls to an element before it clicks it, also sideways, so a click alone doesn't show that a person can
 * reach it. The checks here look at where an element is on the screen, and then use it.
 *
 * Uses its own tenant. Everything goes through the UI against the real backend; cy.intercept only reads the traffic.
 */
describe('The UI on a phone', {viewportWidth: 375, viewportHeight: 812}, () => {

    const ADMIN_EMAIL = Cypress.env('superAdminEmail');
    const ADMIN_PASSWORD = Cypress.env('superAdminPassword');

    const ts = Date.now().toString(36);
    const TENANT_NAME = `phone-e2e-${ts}`.substring(0, 20);
    const TENANT_DOMAIN = `phone-e2e-${ts}.com`;
    const CLIENT_NAME = `phone-client-${ts}`;
    const ROLE_NAME = `warehouse-operations-manager-${ts}`;

    before(() => {
        cy.adminLogin(ADMIN_EMAIL, ADMIN_PASSWORD);
        cy.adminCreateTenant(TENANT_NAME, TENANT_DOMAIN);
    });

    after(() => {
        cy.adminLogin(ADMIN_EMAIL, ADMIN_PASSWORD);
        cy.adminDeleteTenant(TENANT_DOMAIN);
    });

    function adminLogin() {
        cy.adminLogin(ADMIN_EMAIL, ADMIN_PASSWORD);
    }

    /** The tenant's creator is its admin, so the same account signs in to the tenant itself */
    function tenantLogin() {
        cy.login(ADMIN_EMAIL, ADMIN_PASSWORD, TENANT_DOMAIN);
    }

    function openTab(name: string) {
        cy.userOpenTenantOverview();
        cy.get(`button#${name}_SECTION_NAV`).click();
    }

    function expectNoSidewaysScroll() {
        cy.document().should((document) => {
            const page = document.documentElement;
            expect(page.scrollWidth, `width of ${document.location.pathname}`).to.be.at.most(page.clientWidth);
        });
    }

    /** On the screen as it is now, and what a finger hits there is the element itself */
    function expectWithinReach($element: JQuery<HTMLElement>) {
        const element = $element[0];
        const document = element.ownerDocument;
        const {left, right, top, bottom} = element.getBoundingClientRect();
        const name = element.id || element.getAttribute('aria-label') || element.textContent!.trim();
        expect(left, `left edge of ${name}`).to.be.at.least(0);
        expect(right, `right edge of ${name}`).to.be.at.most(document.documentElement.clientWidth);
        expect(top, `top edge of ${name}`).to.be.at.least(0);
        expect(bottom, `bottom edge of ${name}`).to.be.at.most(document.defaultView!.innerHeight);
        const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
        expect(element.contains(hit), `${name} is not covered`).to.equal(true);
    }

    /** The label a cell shows in front of its value; 'none' for the heading of the row */
    const labelOf = (cell: HTMLElement) => getComputedStyle(cell, '::before').content;

    /** The row of a list whose first link or cell has this text */
    const row = (text: string) => cy.contains('app-table tbody tr', text);

    describe('signed out', () => {
        beforeEach(() => {
            // The hook that creates the tenant is signed in, and the first test runs in its session
            cy.clearAllCookies();
            cy.clearAllLocalStorage();
            cy.clearAllSessionStorage();
        });

        it('has the whole sign-in form on the screen, and signs in', () => {
            cy.visit(`/login?client_id=${TENANT_DOMAIN}`);
            // The keyboard of a phone then has an @ and starts without a capital letter
            cy.get('#username').should('have.attr', 'inputmode', 'email').and('have.attr', 'autocapitalize', 'none');
            cy.get('#username').should(expectWithinReach).type(ADMIN_EMAIL);
            cy.get('#password').should(expectWithinReach).type(ADMIN_PASSWORD);
            cy.get('#forgot-password-link').should(expectWithinReach);
            expectNoSidewaysScroll();
            cy.get('#login-btn').should(expectWithinReach).click();
            cy.url().should('include', '/home');
        });

        it('fits the other pages', () => {
            for (const path of ['/welcome', `/signup?client_id=${TENANT_DOMAIN}`, '/register', '/forgot-password']) {
                cy.visit(path);
                cy.contains('app-open-navbar a', 'Sign Up').should('be.visible').and(expectWithinReach);
                expectNoSidewaysScroll();
            }
        });
    });

    describe('tenant section', () => {
        beforeEach(tenantLogin);

        it('shows two tiles next to each other', () => {
            cy.contains('app-tile', 'Members').then(($members) => {
                cy.contains('app-tile', 'Manage Roles').should(($roles) => {
                    const members = $members[0].getBoundingClientRect();
                    const roles = $roles[0].getBoundingClientRect();
                    expect(roles.top, 'same line').to.equal(members.top);
                    expect(roles.left, 'side by side').to.be.at.least(members.right);
                });
            });
        });

        it('opens the list a tile is about, not the details above it', () => {
            for (const [tile, button] of [['Members', 'OPEN_ADD_MEMBER_DIALOG_BTN'], ['Clients', 'CREATE_CLIENT_BTN']]) {
                cy.goToSecurePage('home');
                cy.contains('app-tile', tile).click();
                cy.get(`#${button}`).should(expectWithinReach);
                cy.get('app-table tbody tr.a-table-row').first().should(expectWithinReach);
                cy.get(`button#${tile.toUpperCase()}_SECTION_NAV`).should(expectWithinReach)
                    .and('have.attr', 'aria-selected', 'true');
            }
        });

        it('creates a client, with the buttons of the long dialog within reach', () => {
            openTab('CLIENTS');
            cy.get('#CREATE_CLIENT_BTN').click();
            cy.get('#name').type(CLIENT_NAME);
            cy.get('#alias').type(CLIENT_NAME);
            cy.get('#redirectUris').type('https://warehouse.example.com/authentication/oauth2/callback');
            cy.get('#allowedScopes').type('openid profile');

            cy.get('ngb-modal-window').scrollTo('bottom');
            cy.get('.modal-footer').contains('button', 'Cancel').should(expectWithinReach);
            cy.get('.modal-footer').contains('button', 'Create').should(expectWithinReach);
            cy.intercept('POST', '**/api/clients/create').as('createClient');
            cy.get('.modal-footer').contains('button', 'Create').click();
            cy.wait('@createClient').its('response.statusCode').should('be.oneOf', [200, 201]);
            cy.get('app-secret-display').contains('button', 'Close').should(expectWithinReach).click();
            row(CLIENT_NAME).should('exist');
        });

        it('shows a whole row of a list: its name with the buttons, then each value with its label', () => {
            openTab('CLIENTS');
            row(CLIENT_NAME).scrollIntoView().find('td').should(($cells) => {
                const width = $cells[0].ownerDocument.documentElement.clientWidth;
                const labels = $cells.toArray().map((cell) => {
                    const {left, right} = cell.getBoundingClientRect();
                    expect(left, 'left edge of a cell').to.be.at.least(0);
                    expect(right, 'right edge of a cell').to.be.at.most(width);
                    return labelOf(cell);
                });
                expect(labels).to.deep.equal(['none', '"Client ID"', '"Client Type"', '"Grant Types"', '""']);

                const [name, clientId] = $cells.toArray().map((cell) => cell.getBoundingClientRect());
                const buttons = $cells.last()[0].getBoundingClientRect();
                expect(buttons.left, 'buttons next to the name').to.be.at.least(name.right);
                expect(buttons.top, 'buttons above the values').to.be.lessThan(clientId.top);
            });
            row(CLIENT_NAME).find('button[aria-label="Delete client"]').should(expectWithinReach);
        });

        it('sorts a list', () => {
            const names = ($links: JQuery<HTMLElement>) => $links.toArray().map((link) => link.textContent!.trim());
            openTab('CLIENTS');
            cy.contains('app-table .sort-button', 'Name').as('sort').scrollIntoView();
            cy.get('@sort').should(expectWithinReach).click();
            cy.get('app-table tbody td a').should(($links) => {
                expect(names($links)).to.deep.equal(['auth-idp', 'Default Client', CLIENT_NAME]);
            });
            cy.get('@sort').click();
            cy.get('app-table tbody td a').should(($links) => {
                expect(names($links)).to.deep.equal([CLIENT_NAME, 'Default Client', 'auth-idp']);
            });
        });

        it('opens a client and changes it', () => {
            openTab('CLIENTS');
            cy.contains('td a', CLIENT_NAME).click();
            cy.url().should('include', '/CL02/');
            expectNoSidewaysScroll();

            // The page opens at its top, not as far down as the list was scrolled
            for (const id of ['EDIT_CLIENT_BTN', 'ROTATE_SECRET_BTN', 'DELETE_CLIENT_BTN']) {
                cy.get(`#${id}`).should(expectWithinReach);
            }
            cy.get('#EDIT_CLIENT_BTN').click();
            cy.get('#allowedScopes').should('have.value', 'openid profile').clear().type('openid profile email');
            cy.get('ngb-modal-window').scrollTo('bottom');
            cy.intercept('PATCH', '**/api/clients/*').as('updateClient');
            cy.get('.modal-footer').contains('button', 'Update').should(expectWithinReach).click();
            cy.wait('@updateClient').its('response.statusCode').should('equal', 200);
            cy.get('ngb-modal-window').should('not.exist');
            cy.get('#CLIENT_ALLOWED_SCOPES').should('have.text', 'openid profile email');
        });

        it('deletes a client with the button in its row', () => {
            openTab('CLIENTS');
            row(CLIENT_NAME).scrollIntoView().find('button[aria-label="Delete client"]')
                .should(expectWithinReach).click();
            cy.get('app-confirmation-dialog').should('contain', CLIENT_NAME);
            cy.get('#CONFIRMATION_YES_BTN').should(expectWithinReach).click();
            cy.contains('app-table td a', CLIENT_NAME).should('not.exist');
            cy.contains('app-table td a', 'Default Client').should('exist');
        });

        it('keeps the menu button next to a long page title', () => {
            openTab('ROLES');
            cy.get('#ADD_ROLE_DIALOG_BTN').click();
            cy.get('#add\\.role\\.name').type(ROLE_NAME);
            cy.get('#ADD_TENANT_ROLE_BTN').click();
            cy.contains('td a', ROLE_NAME).click();
            cy.url().should('include', '/RL02/');
            expectNoSidewaysScroll();

            cy.get('.navbar-brand').then(($title) => {
                cy.get('.navbar-toggler').should(expectWithinReach).and(($button) => {
                    expect($button[0].getBoundingClientRect().top, 'on the same line')
                        .to.be.lessThan($title[0].getBoundingClientRect().bottom);
                });
            });
            cy.get('.navbar-toggler').click();
            cy.get('#dropdownUser1').should('be.visible').click();
            cy.contains('.dropdown-item', 'Sign Out').should(expectWithinReach);
        });

        it('has every tab of the tenant on the screen, and no list scrolls the page sideways', () => {
            cy.userOpenTenantOverview();
            cy.get('app-object-page .nav button').should(($tabs) => {
                expect($tabs).to.have.length(6);
                for (const tab of $tabs.toArray()) {
                    expect(tab.getBoundingClientRect().right, `right edge of ${tab.id}`)
                        .to.be.at.most(tab.ownerDocument.documentElement.clientWidth);
                }
            });
            for (const name of ['MEMBERS', 'ROLES', 'APPS', 'SUBSCRIPTIONS', 'CLIENTS', 'GROUPS']) {
                cy.get(`button#${name}_SECTION_NAV`).as('tab').scrollIntoView();
                cy.get('@tab').should(expectWithinReach).click();
                cy.get('@tab').should('have.attr', 'aria-selected', 'true');
                cy.get('app-table').should('be.visible');
                expectNoSidewaysScroll();
            }
        });
    });

    describe('admin section', () => {
        beforeEach(adminLogin);

        it('goes to a page from the menu, which then closes', () => {
            cy.get('.navbar-toggler').should(expectWithinReach).click();
            cy.contains('admin-nav-bar .nav-link', 'Users').should(expectWithinReach).click();
            cy.url().should('include', '/admin/UR01');
            cy.contains('app-table', 'Users').should('be.visible');
            cy.contains('admin-nav-bar .nav-link', 'Users').should('not.be.visible');
        });

        it('does not scroll sideways on any page', () => {
            for (const page of ['TN01', 'UR01', 'RL01', 'GP01', 'AP01', 'CL01', 'KY01', 'TN02', 'TNRL01']) {
                cy.goToAdminPage(page);
                cy.get('admin-nav-bar .navbar-brand').should('contain', ':');
                expectNoSidewaysScroll();
            }
        });

        it('scrolls a list with the page and loads the rest of it on the way', () => {
            cy.goToAdminPage('UR01');
            cy.get('app-table tbody tr.a-table-row').should('have.length', 50);
            cy.get('app-table tbody tr.a-table-row').eq(1).should(expectWithinReach);
            cy.get('app-table .table-responsive').should(($list) => {
                expect($list[0].scrollHeight, 'no scrolling of its own').to.be.at.most($list[0].clientHeight);
            });
            cy.scrollTo('bottom');
            cy.get('app-table tbody tr.a-table-row').should('have.length.greaterThan', 50);
        });

        it('finds a tenant with the filter and opens the dialog of its row', () => {
            cy.goToAdminPage('TN01');
            cy.get('app-table tbody tr.a-table-row').first().should(expectWithinReach);
            cy.get('#FILTER_FIELD_domain').should('not.be.visible');
            cy.contains('app-fb button', 'Filters').should(expectWithinReach).click();
            cy.get('#FILTER_FIELD_domain').should(($input) => {
                // iOS zooms in on a field with a smaller text
                expect(parseFloat(getComputedStyle($input[0]).fontSize), 'text size').to.be.at.least(16);
            });
            cy.get('#FILTER_FIELD_domain').type(TENANT_DOMAIN);
            cy.get('#default_FILTER_BAR_GO_BTN').should(expectWithinReach).click();
            cy.get('app-table tbody tr').should('have.length', 1);

            // The fields make room for the result; the button says that there is a filter, and still has it
            cy.get('#FILTER_FIELD_domain').should('not.be.visible');
            cy.contains('app-fb button', 'Filters (1)').should(expectWithinReach).click();
            cy.get('#FILTER_FIELD_domain').should('be.visible').and('have.value', TENANT_DOMAIN);
            cy.contains('app-fb button', 'Hide').should(expectWithinReach).click();

            row(TENANT_DOMAIN).scrollIntoView().find('button[aria-label="Delete tenant"]').should(expectWithinReach);
            row(TENANT_DOMAIN).find('button[aria-label="Edit tenant"]').should(expectWithinReach).click();
            cy.get('ngb-modal-window .modal-footer').contains('button', 'Update').should(expectWithinReach);
            cy.get('ngb-modal-window button[aria-label="Close"]').should(expectWithinReach).click();
            cy.get('ngb-modal-window').should('not.exist');
        });

        it('keeps the Select button of a picker on the screen, however long its list is', () => {
            cy.viewport(360, 640);
            cy.goToAdminPage('TN02');
            cy.get('#Tenant-vh-btn').click();
            cy.get('app-value-help tbody tr.a-table-row').should('have.length.greaterThan', 20);
            cy.get('#Tenant_VH_SELECT_BTN').should(expectWithinReach);

            cy.get('#FILTER_FIELD_domain').type(TENANT_DOMAIN);
            cy.get('#default_FILTER_BAR_GO_BTN').click();
            cy.contains('app-value-help td', TENANT_DOMAIN).click();
            cy.get('#Tenant_VH_SELECT_BTN').click();
            cy.get('#TN02_SEL_CONT_BTN').should(expectWithinReach).click();

            cy.url().should('match', /\/admin\/TN02\/.+/);
            cy.contains('app-op-title', TENANT_NAME).should('be.visible');
            cy.get('#DELETE_TENANT_BTN').should(expectWithinReach);
            expectNoSidewaysScroll();

            // A version number says nothing on its own
            cy.get('button#KEYS_SECTION_NAV').click();
            cy.get('app-table tbody tr.a-table-row td').first().should(($version) => {
                expect(labelOf($version[0])).to.equal('"Version"');
            });
        });

        it('has nothing lying over the buttons of a list on a tablet', () => {
            cy.viewport(768, 1024);
            cy.goToAdminPage('TN01');
            cy.get('app-table button[aria-label="Delete tenant"]').should(($buttons) => {
                const onScreen = $buttons.toArray().filter((button) => button.getBoundingClientRect().bottom < 1024);
                expect(onScreen, 'buttons on the screen').to.have.length.greaterThan(5);
                onScreen.forEach((button) => expectWithinReach(Cypress.$(button)));
            });
        });
    });
});

/**
 * Super admin lists: sorting, filters, paging and CSV export — E2E
 *
 * The lists are loaded page by page from the real search API. cy.intercept only reads the
 * requests the page makes; no response is stubbed.
 *
 * The user list has more than 50 seeded users, so it needs more than one page. Roles come
 * from admin-lists-test.local, a seeded tenant that the super-admin list and dialog specs use.
 */
describe('Super admin lists', () => {

    beforeEach(() => {
        cy.adminLogin(Cypress.env('superAdminEmail'), Cypress.env('superAdminPassword'));
    });

    function openList(page: string) {
        cy.intercept('POST', '**/api/search/*').as('search');
        cy.goToAdminPage(page);
        cy.wait('@search').its('response.statusCode').should('equal', 201);
    }

    /** The texts of one column, from top to bottom */
    function expectColumn(index: number, check: (texts: string[]) => void) {
        cy.get('app-table tbody tr.a-table-row').should(($rows) => {
            check([...$rows].map((row) => row.querySelectorAll('td')[index].textContent!.trim()));
        });
    }

    /** The number of rows the list says it has: "Users (71)" */
    function shownCount(): Cypress.Chainable<number> {
        return cy.get('.a-table-caption').invoke('text').then((text) => Number(text.match(/\((\d+)\)/)![1]));
    }

    function sortBy(header: string, order: 'asc' | 'desc', field: string) {
        cy.contains('th button', header).click();
        cy.wait('@search').then(({request, response}) => {
            expect(request.body.orderBy).to.deep.equal([{field, order}]);
            expect(response?.statusCode).to.equal(201);
        });
        cy.contains('th', header).should('have.attr', 'aria-sort', order === 'asc' ? 'ascending' : 'descending');
    }

    const ascending = (texts: string[]) => [...texts].sort();
    const descending = (texts: string[]) => [...texts].sort().reverse();

    describe('sorting', () => {

        it('sorts both ways, and then on a second column', () => {
            openList('UR01');

            sortBy('Email', 'asc', 'email');
            expectColumn(1, (emails) => {
                expect(emails).to.have.length(50);
                expect(emails).to.deep.equal(ascending(emails));
            });

            sortBy('Email', 'desc', 'email');
            expectColumn(1, (emails) => expect(emails).to.deep.equal(descending(emails)));

            sortBy('Name', 'asc', 'name');
            expectColumn(0, (names) => expect(names).to.deep.equal(ascending(names)));
            cy.contains('th', 'Email').should('have.attr', 'aria-sort', 'none');
        });

        it('sorts on a column of the related tenant', () => {
            openList('RL01');
            sortBy('Tenant Domain', 'asc', 'tenant/domain');
            expectColumn(1, (domains) => expect(domains).to.deep.equal(ascending(domains)));
            sortBy('Tenant Domain', 'desc', 'tenant/domain');
            expectColumn(1, (domains) => expect(domains).to.deep.equal(descending(domains)));
        });

        it('offers no sorting on the column with the buttons', () => {
            openList('UR01');
            cy.contains('th', 'Action').should('exist').find('button').should('not.exist');
            cy.contains('th', 'Action').should('not.have.attr', 'aria-sort');
        });

        it('sorts a list that is loaded at once, column after column', () => {
            cy.adminGoToTenantObjectPage('admin-lists-test.local');
            cy.get('#ROLES_SECTION_NAV').click();
            cy.contains('th button', 'Name').click();
            expectColumn(0, (names) => expect(names).to.deep.equal(ascending(names)));
            cy.contains('th button', 'Description').click();
            cy.contains('th button', 'Name').click();
            cy.contains('th button', 'Name').click();
            expectColumn(0, (names) => {
                expect(names.length).to.be.greaterThan(1);
                expect(names).to.deep.equal(descending(names));
            });
        });
    });

    describe('filters', () => {

        it('finds partial text with Enter, and shows the whole list again after Clear', () => {
            openList('UR01');
            shownCount().should('be.greaterThan', 50);

            cy.get('#FILTER_FIELD_email').type('SER3{enter}');
            cy.wait('@search');
            expectColumn(1, (emails) => {
                expect(emails.length).to.be.within(2, 49);
                emails.forEach((email) => expect(email).to.contain('ser3'));
            });
            shownCount().should('be.lessThan', 50);

            cy.contains('button', 'Clear').click();
            cy.get('app-table tbody tr.a-table-row').should('have.length', 50);
            shownCount().should('be.greaterThan', 50);

            // The rest of the rows is loaded when the end of the list comes into view
            cy.get('app-table .table-responsive').scrollTo('bottom');
            cy.get('app-table tbody tr.a-table-row').should('have.length.greaterThan', 50);
        });

        it('treats * as any text', () => {
            openList('UR01');
            cy.get('#FILTER_FIELD_email').type('user*7@example.com{enter}');
            expectColumn(1, (emails) => {
                expect(emails.length).to.be.within(2, 49);
                emails.forEach((email) => expect(email).to.match(/^user.*7@example\.com$/));
            });
        });

        it('applies two conditions on one field', () => {
            openList('UR01');
            cy.get('button[aria-label="Define conditions for Email"]').click();
            cy.get('ngb-modal-window').within(() => {
                cy.get('input[aria-label="Value of condition 1"]').type('user');
                cy.contains('button', 'Add Condition').click();
                cy.get('input[aria-label="Value of condition 2"]').type('7@');
                cy.contains('button', 'Done').click();
            });
            cy.contains('button', 'Go').click();
            expectColumn(1, (emails) => {
                expect(emails.length).to.be.within(2, 49);
                emails.forEach((email) => expect(email).to.contain('user').and.to.contain('7@'));
            });
        });

        it('drops a condition again', () => {
            openList('UR01');
            cy.get('button[aria-label="Define conditions for Email"]').click();
            cy.get('ngb-modal-window').within(() => {
                cy.get('input[aria-label="Value of condition 1"]').type('no-such-user');
                cy.contains('button', 'Add Condition').click();
                cy.get('input[aria-label="Value of condition 2"]').type('user70@');
                cy.get('button[aria-label="Remove condition 1"]').click();
                cy.get('input[aria-label="Value of condition 1"]').should('have.value', 'user70@');
                cy.get('input[aria-label="Value of condition 2"]').should('not.exist');
                cy.contains('button', 'Done').click();
            });
            cy.contains('button', 'Go').click();
            expectColumn(1, (emails) => expect(emails).to.deep.equal(['user70@example.com']));
        });

        it('filters apps by their owner tenant', () => {
            openList('AP01');
            cy.get('label').contains('Owner Tenant').click();
            cy.focused().type('Shire{enter}');
            cy.wait('@search').its('response.statusCode').should('equal', 201);
            expectColumn(3, (owners) => {
                expect(owners.length).to.be.greaterThan(0);
                owners.forEach((owner) => expect(owner).to.contain('Shire'));
            });
        });

        it('filters roles by the domain of their tenant', () => {
            openList('RL01');
            cy.get('label').contains('Tenant Domain').click();
            cy.focused().type('admin-lists{enter}');
            cy.wait('@search').its('response.statusCode').should('equal', 201);
            expectColumn(1, (domains) => {
                expect(domains.length).to.be.greaterThan(0);
                domains.forEach((domain) => expect(domain).to.equal('admin-lists-test.local'));
            });
        });
    });

    describe('CSV export', () => {
        const suffix = Date.now().toString(36);
        const EMAIL = `user-${suffix}@example.com`;
        const NAME = `=1+1 ${suffix}`;

        it('exports every row that matches the filter, with the values on screen', () => {
            openList('UR01');

            // A name that a spreadsheet would run as a formula
            cy.get('#CREATE_USER_DIALOG_BTN').click();
            cy.get('#CREATE_USER_name_INPUT').type(NAME);
            cy.get('#CREATE_USER_email_INPUT').type(EMAIL);
            cy.get('#CREATE_USER_password_INPUT').type('Export9000');
            cy.get('#CREATE_USER_confirmPassword_INPUT').type('Export9000');
            cy.get('#CREATE_USER_SUBMIT_BTN').click();
            cy.get('ngb-modal-window').should('not.exist');

            cy.get('#FILTER_FIELD_email').type('user{enter}');
            cy.get('app-table tbody tr.a-table-row').should('have.length', 50);
            shownCount().should('be.greaterThan', 50);
            cy.get('button[aria-label="Export CSV"]').click();

            cy.readFile(`${Cypress.config('downloadsFolder')}/Users_export.csv`).should((csv: string) => {
                const [header, ...lines] = csv.split('\n');
                expect(header).to.equal('"Name","Email","Created At"');
                expect(lines.length).to.be.greaterThan(50);
                expect(lines.some((line) => line.includes('"user70@example.com"'))).to.equal(true);

                const own = lines.find((line) => line.includes(EMAIL))!;
                expect(own, 'the row of the new user').to.be.a('string');
                const [name, email, createdAt] = own.slice(1, -1).split('","');
                expect(name).to.equal(`'${NAME}`);
                expect(email).to.equal(EMAIL);
                expect(createdAt).to.match(/^[A-Z][a-z]{2} \d+, \d{4}$/);

                for (const line of lines) {
                    const [, exportedEmail] = line.slice(1, -1).split('","');
                    expect(exportedEmail).to.contain('user');
                }
            });
        });

        after(() => {
            cy.adminLogin(Cypress.env('superAdminEmail'), Cypress.env('superAdminPassword'));
            cy.goToAdminPage('UR01');
            cy.get('#FILTER_FIELD_email').type(`${EMAIL}{enter}`);
            cy.contains('tr', EMAIL).find('button[aria-label="Delete user"]').click();
            cy.get('#CONFIRMATION_YES_BTN').click();
            cy.contains('td', EMAIL).should('not.exist');
        });
    });
});

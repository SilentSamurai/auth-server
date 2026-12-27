import {extractFirstLinkFromEmail, normalizeDevLink} from '../support/helpers';

/**
 * Public (open) pages toast notifications — E2E
 *
 * Register, Sign Up, Forgot Password and Reset Password show their toasts in the app
 * shell's <app-toast>, through the root MessageService. Register's toast must still be on
 * screen after the page signs out and navigates to /login, the only feedback it leaves.
 * Several toasts at once form a stack, the newest in front (styles.scss).
 *
 * Everything runs against the real backend through the UI. The one exception is reading
 * the reset-password email from the fake SMTP server's inbox, which stands in for the
 * user's mailbox. No request is stubbed and the spec never calls the app's API.
 *
 * cypress/support/e2e.ts hides every app-toast on each page load (toasts can cover
 * buttons); each test removes that style after its last page load so it can see them.
 */
describe('Open pages toasts', () => {

    const SMTP_SERVER = 'http://127.0.0.1:8899/__test__/emails';

    // A tenant of this spec's own, registered through /register by the first test.
    // Its admin then resets their password through /forgot-password and the emailed link.
    const ts = Date.now().toString(36);
    const DOMAIN = `toast-open-${ts}.com`;
    const ADMIN_EMAIL = `toast-open-${ts}@mail.com`;
    const ADMIN_PASSWORD = 'toastPass123';

    function showToasts() {
        cy.get('#cypress-toast-hide').invoke('remove');
    }

    /** Exactly one visible toast says `text` */
    function expectOneToast(text: string) {
        cy.contains('.app-toast-message', text).should('be.visible');
        cy.get('.app-toast-message').filter(`:contains("${text}")`).should('have.length', 1);
    }

    it('Register: the success toast stays on screen after the page moves on to login', () => {
        cy.visit('/register');
        showToasts();

        cy.get('input#orgName').type('Toast Open Pages Org');
        cy.get('input#domain').type(DOMAIN);
        cy.contains('button', 'Next').click();
        cy.get('input#username').type('Toast Admin');
        cy.get('input#email').type(ADMIN_EMAIL);
        cy.get('input#password').type(ADMIN_PASSWORD);
        cy.contains('button.btn-primary', 'Create Tenant').click();

        cy.url().should('include', '/login');
        expectOneToast('Registration successful! Please check your email for verification.');
    });

    it('Forgot Password: shows the success toast', () => {
        cy.visit('/forgot-password');
        showToasts();

        cy.get('input#email').type(ADMIN_EMAIL);
        cy.contains('button', 'Send Reset Instructions').click();

        cy.get('.alert-success').should('contain.text', 'Check Your Email');
        expectOneToast('Password reset instructions have been sent to your email');
    });

    it('Reset Password: shows the success toast', () => {
        // Open the link from the reset email requested by the previous test
        cy.request({
            url: `${SMTP_SERVER}/latest`,
            qs: {to: ADMIN_EMAIL, subject: 'Reset your password', timeoutMs: 15000},
        }).then(({body}) => {
            const resetLink = extractFirstLinkFromEmail(body);
            expect(resetLink, 'reset link').to.be.a('string');
            cy.visit(normalizeDevLink(resetLink as string));
        });
        showToasts();

        cy.get('input#password').type('toastPass456');
        cy.get('input#confirmPassword').type('toastPass456');
        cy.contains('button', 'Reset Password').click();

        cy.get('.alert-success').should('contain.text', 'Password Reset Successful');
        expectOneToast('Your password has been reset successfully');
    });

    it('Sign Up: shows the success toast', () => {
        // shire.local is the seeded tenant that allows sign-up (as in signup.cy.ts);
        // the new user has an address of its own, and the tenant itself is not changed
        cy.visit('/signup?client_id=shire.local');
        showToasts();

        cy.get('input#name').type('Toast User');
        cy.get('input#email').type(`toast-signup-${ts}@mail.com`);
        cy.get('input#password').type('toastPass123');
        cy.contains('button', 'Sign Up').click();

        cy.get('.alert-success').should('contain.text', 'Sign up successful!');
        expectOneToast('Sign up successful! Please verify your email, then try logging in again.');
    });

    it('Toasts stack: the newest in front of the older one, fanned out into a list on focus', () => {
        // The tenant registered above doesn't allow sign-up, so each attempt raises an error toast
        cy.visit(`/signup?client_id=${DOMAIN}`);
        showToasts();

        cy.get('input#name').type('Toast User');
        cy.get('input#email').type(`toast-stack-${ts}@mail.com`);
        cy.get('input#password').type('toastPass123');
        cy.contains('button', 'Sign Up').click();
        cy.contains('.alert-warning', 'Sign up not allowed').should('be.visible');
        cy.contains('button', 'Sign Up').click();

        // Collapsed: the older card peeks out above the newer one, which covers the rest of it
        cy.get('.app-toast-message').should('have.length', 2).should(($cards) => {
            $cards.each((_, card) => expect(card.textContent).to.contain('Sign up not allowed'));
            const [older, newer] = [...$cards].map((card) => card.getBoundingClientRect());
            expect(older.top, 'older card top').to.be.lessThan(newer.top);
            expect(older.bottom, 'older card bottom').to.be.greaterThan(newer.top);
            const front = $cards[1].ownerDocument.elementFromPoint(
                newer.left + newer.width / 2,
                newer.top + newer.height / 2,
            );
            expect($cards[1].contains(front), 'newest card is in front').to.equal(true);
        });

        // Focus inside the stack (as hovering does) fans it out: the cards no longer overlap
        cy.get('.app-toast-message').last().find('.app-toast-close').focus();
        cy.get('.app-toast-message').should('have.length', 2).should(($cards) => {
            const [older, newer] = [...$cards].map((card) => card.getBoundingClientRect());
            expect(older.bottom, 'older card bottom').to.be.at.most(newer.top);
        });
    });
});

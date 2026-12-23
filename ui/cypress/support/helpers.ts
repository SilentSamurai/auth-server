export function extractFirstLinkFromEmail(email: any): string | null {
    const links: string[] = email.links || [];
    if (!links.length) return null;
    return links[0].replace(/[\]\)>]+$/g, "");
}

export function normalizeDevLink(link: string): string {
    try {
        const u = new URL(link);
        if ((u.hostname === 'localhost' || u.hostname === '127.0.0.1') && u.protocol === 'https:') {
            u.protocol = 'http:';
            u.port = '4200';
        }
        return u.toString();
    } catch {
        return link;
    }
}

/**
 * After the login form of the authorize page was sent: approves the consent screen if it comes up
 * and ends on the finished page of the sample app. Consent is stored per user and client, so whether
 * the screen comes up depends on the specs that ran before.
 *
 * Waiting for the finished page matters: a test that ends while the browser is still being redirected
 * disturbs the login of the next one. The page fills #decodedToken when it is done, with a token or an error.
 */
export function finishLoginAtApp(appUrl: string) {
    cy.url({timeout: 15000}).should((url) => {
        expect(url.includes('view=consent') || url.startsWith(`${appUrl}?`), `consent screen or app, at ${url}`).to.be.true;
    }).then((url) => {
        if (url.includes('view=consent')) {
            cy.contains('button', 'Approve').should('be.visible').click();
        }
    });
    cy.url({timeout: 15000}).should('include', `${appUrl}?code=`);
    cy.get('#decodedToken', {timeout: 10000}).should('not.be.empty');
}

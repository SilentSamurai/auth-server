/**
 * What happens when someone is added to a tenant: the roles they get, and the email that tells them how to get in.
 *
 * A person without an account sets it up through the link in the email. A person with one is led to the login.
 */
import {SharedTestFixture} from '../shared-test.fixture';
import {TokenFixture} from '../token.fixture';
import {HelperFixture} from '../helper.fixture';
import {HttpClient} from '../api-client/client';
import {TenantClient} from '../api-client/tenant-client';

const TENANT = 'invitation-test.local';
const ADMIN = `admin@${TENANT}`;
const PASSWORD = 'admin9000';
const SUBJECT = "You've been added to";
const suffix = Date.now();
const address = (name: string) => `${name}-${suffix}@people.example.com`;

describe('adding people to a tenant', () => {
    let app: SharedTestFixture;
    let tokens: TokenFixture;
    let tenantId: string;
    let admin: HttpClient;
    let superAdmin: HttpClient;
    let superToken: string;

    beforeAll(async () => {
        app = new SharedTestFixture();
        tokens = new TokenFixture(app);
        const login = await tokens.fetchAccessTokenFlow(ADMIN, PASSWORD, TENANT);
        tenantId = login.jwt.tenant.id;
        admin = new HttpClient(app, login.accessToken);
        superToken = (await tokens.fetchAccessTokenFlow('admin@auth.server.com', PASSWORD, 'auth.server.com')).accessToken;
        superAdmin = new HttpClient(app, superToken);
        await new TenantClient(app, login.accessToken).createRole(tenantId, 'accountant');
    });

    afterAll(() => app.close());

    const add = (body: object, client = admin) => client.post('/api/tenant/my/members/add').send(body);
    const sendAgain = (userId: string, client = admin) => client.post(`/api/tenant/my/member/${userId}/send-invitation`).send();
    const members = async (): Promise<any[]> => (await admin.get('/api/tenant/my/members')).body;
    const memberOf = async (email: string) => (await members()).find((member) => member.email === email);
    const rolesOf = async (email: string) => (await memberOf(email)).roles.map(({name}) => name);
    const emailsTo = async (to: string) => (await app.smtp.listEmails({to, subject: SUBJECT})).emails;

    /** The link of the newest email to someone. */
    async function linkTo(to: string): Promise<URL> {
        const email = await app.smtp.waitForEmail({to, subject: SUBJECT});
        return new URL(email.links[0].replace(/[\])>]+$/, ''));
    }

    const setUpAccount = (link: URL, body: object) => app.getHttpServer()
        .post(`/api/oauth/reset-password/${link.pathname.split('/').pop()}`)
        .send(body);

    describe('without an account', () => {
        const email = address('nina');

        it('gives them the roles and sends a link to set up the account', async () => {
            const response = await add({emails: [email], roles: ['accountant', 'TENANT_VIEWER']});
            expect(response.status).toEqual(201);
            expect(response.body).toMatchObject({id: tenantId, domain: TENANT, emailed: [email], notEmailed: []});
            expect((await rolesOf(email)).sort()).toEqual(['TENANT_VIEWER', 'accountant']);

            const link = await linkTo(email);
            expect(link.pathname).toMatch(/^\/invitation\/.+/);
            expect(link.searchParams.get('client_id')).toEqual(TENANT);
        });

        it('checks their name and password', async () => {
            const link = await linkTo(email);
            expect((await setUpAccount(link, {name: '1', password: 'ninaHere1'})).status).toEqual(400);
            expect((await setUpAccount(link, {name: 'Nina', password: 'short'})).status).toEqual(400);
        });

        it('lets them in with the name and password they chose', async () => {
            expect((await setUpAccount(await linkTo(email), {name: 'Nina Novak', password: 'ninaHere1'})).status).toEqual(201);

            const {jwt} = await tokens.fetchAccessTokenFlow(email, 'ninaHere1', TENANT);
            expect(jwt.tenant.domain).toEqual(TENANT);
            expect(jwt.roles.sort()).toEqual(['TENANT_VIEWER', 'accountant']);
            expect(await memberOf(email)).toMatchObject({name: 'Nina Novak'});
        });

        it('takes the link only once', async () => {
            expect((await setUpAccount(await linkTo(email), {name: 'Someone Else', password: 'stolen123'})).status).toEqual(401);
            expect(await memberOf(email)).toMatchObject({name: 'Nina Novak'});
        });

        it('sends a link that is good for a week', async () => {
            const email = address('week');
            await add({emails: [email]});
            const {iat, exp} = app.jwtService().decode((await linkTo(email)).pathname.split('/').pop()!) as any;
            expect(exp - iat).toEqual(7 * 24 * 60 * 60);
        });
    });

    describe('with an account', () => {
        // Has confirmed their address and belongs to other tenants
        const email = 'admin@group-names-test.local';

        it('leads them to the login, without a link that could change their account', async () => {
            expect((await add({emails: [email]})).body.emailed).toEqual([email]);
            const link = await linkTo(email);
            expect(link.pathname).toEqual('/login');
            expect(link.searchParams.get('client_id')).toEqual(TENANT);
        });

        it('sends no second email when they are added again, but adds the roles', async () => {
            const before = (await emailsTo(email)).length;
            expect((await add({emails: [email], roles: ['accountant']})).body).toMatchObject({emailed: [], notEmailed: []});
            expect(await rolesOf(email)).toEqual(['accountant']);
            expect(await emailsTo(email)).toHaveLength(before);
        });
    });

    describe('sending the email again', () => {
        const email = address('omar');

        beforeAll(() => add({emails: [email]}));

        it('sends another link that works', async () => {
            const {id} = await memberOf(email);
            expect((await sendAgain(id)).status).toEqual(204);
            expect(await emailsTo(email)).toHaveLength(2);
            expect((await setUpAccount(await linkTo(email), {name: 'Omar', password: 'omarHere1'})).status).toEqual(201);
        });

        it('leads to the login once the account is set up', async () => {
            const {id} = await memberOf(email);
            expect((await sendAgain(id)).status).toEqual(204);
            expect((await linkTo(email)).pathname).toEqual('/login');
        });

        it('answers for people outside the tenant as if they did not exist', async () => {
            const outsider = (await superAdmin.get('/api/users/me')).body.id;
            const nobody = '00000000-0000-4000-8000-000000000000';
            for (const id of [outsider, nobody]) {
                const response = await sendAgain(id);
                expect({status: response.status, message: response.body.message})
                    .toEqual({status: 404, message: 'user is not a member of this tenant'});
            }
            expect((await sendAgain('not-an-id')).status).toEqual(400);
        });

        it('is for admins only', async () => {
            await new HelperFixture(app, superToken).addUserWithRoles(tenantId, 'legolas@mail.com', ['TENANT_VIEWER']);
            const viewer = new HttpClient(app, (await tokens.fetchAccessTokenFlow('legolas@mail.com', 'legolas9000', TENANT)).accessToken);
            expect((await sendAgain((await memberOf(email)).id, viewer)).status).toEqual(403);
            expect((await add({emails: [address('viewer-adds')]}, viewer)).status).toEqual(403);
            expect(await emailsTo(address('viewer-adds'))).toHaveLength(0);
        });
    });

    describe('when something is wrong', () => {
        it('refuses a role that the tenant does not have, and adds nobody', async () => {
            const email = address('typo');
            const response = await add({emails: [email], roles: ['accountant', 'acountant']});
            expect(response.status).toEqual(400);
            expect(response.body.message).toEqual('This tenant has no role named "acountant"');
            expect(await memberOf(email)).toBeUndefined();
            expect(await emailsTo(email)).toHaveLength(0);
        });

        it('does not let a tenant admin make someone a super admin', async () => {
            const email = address('super');
            expect((await add({emails: [email], roles: ['SUPER_ADMIN']})).status).toEqual(403);
            expect(await memberOf(email)).toBeUndefined();
        });

        it('adds at most 100 people at once', async () => {
            const emails = Array.from({length: 101}, (_, index) => address(`many-${index}`));
            expect((await add({emails})).status).toEqual(400);
            expect(await memberOf(emails[0])).toBeUndefined();
        });

        it('adds people also when their mail server refuses the email, and names them', async () => {
            const refused = `rita-${suffix}@refused.example.com`;
            const email = address('ruth');
            expect((await add({emails: [refused, email]})).body).toMatchObject({emailed: [email], notEmailed: [refused]});
            expect(await memberOf(refused)).toBeDefined();
            await linkTo(email);

            const again = await sendAgain((await memberOf(refused)).id);
            expect({status: again.status, message: again.body.message})
                .toEqual({status: 503, message: 'The email could not be sent. Try again later.'});
        });
    });

    it('has one link only, whatever the name of the tenant is', async () => {
        const email = address('html');
        await admin.patch('/api/tenant/my').send({name: '<a href="https://evil.example.com">Win</a> & "Co"'});
        try {
            await add({emails: [email]});
        } finally {
            await admin.patch('/api/tenant/my').send({name: 'Invitation Test Tenant'});
        }
        const {html, links} = await app.smtp.waitForEmail({to: email, subject: SUBJECT});
        // Shown as it was typed. Mail programs also make a link of an address in plain text, but not of this one.
        expect(html).toContain('&#60;a href=&#34;https:&#8203;//evil.&#8203;example.&#8203;com&#34;&#62;Win&#60;/a&#62; &#38; &#34;Co&#34;');
        // It is in the HTML and in the text of the email
        const [link, ...others] = new Set(links.map((url) => url.replace(/[\])>]+$/, '')));
        expect(others).toEqual([]);
        expect(new URL(link).pathname).toMatch(/^\/invitation\//);
    });

    it('works the same for a super admin', async () => {
        const email = address('sven');
        const added = await superAdmin.post(`/api/admin/tenant/${tenantId}/members/add`).send({emails: [email], roles: ['accountant']});
        expect(added.status).toEqual(201);
        expect(added.body).toMatchObject({domain: TENANT, notEmailed: []});
        expect(await rolesOf(email)).toEqual(['accountant']);

        const {id} = await memberOf(email);
        expect((await superAdmin.post(`/api/admin/tenant/${tenantId}/member/${id}/send-invitation`).send()).status).toEqual(204);
        expect(await emailsTo(email)).toHaveLength(2);
        expect((await linkTo(email)).pathname).toMatch(/^\/invitation\//);
    });
});

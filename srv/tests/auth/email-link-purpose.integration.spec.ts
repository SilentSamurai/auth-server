/**
 * A link in an email is good for one thing only (RFC 8725 §3.11 and §3.12: tokens of different kinds must not be
 * taken for each other).
 *
 * The attack: somebody gets to see the link that confirms an address (a forwarded email, the log of a proxy) and sends
 * its token to POST /api/oauth/reset-password/:token with a password of their own. If the server takes it, they have the
 * account and its owner is locked out. This link lives for a day, a link to reset the password for an hour only.
 */
import {randomUUID} from 'crypto';
import {SharedTestFixture} from '../shared-test.fixture';
import {TokenFixture} from '../token.fixture';
import {HttpClient} from '../api-client/client';
import {UsersClient} from '../api-client/user-client';

describe('what the token of an emailed link is good for', () => {
    const CLIENT_ID = 'email-link-purpose-test.local';
    const PASSWORD = 'OwnerPassw0rd';
    const NEW_PASSWORD = 'ChosenPassw0rd';
    const ATTACKER_PASSWORD = 'AttackerPassw0rd';

    let app: SharedTestFixture;
    let tokenFixture: TokenFixture;

    beforeAll(() => {
        app = new SharedTestFixture();
        tokenFixture = new TokenFixture(app);
    });

    afterAll(async () => {
        await app.close();
    });

    const newEmail = () => `link-purpose-${randomUUID()}@example.com`;

    async function signUp(): Promise<string> {
        const email = newEmail();
        await new UsersClient(app, '').signup('Link Purpose', email, PASSWORD, CLIENT_ID);
        return email;
    }

    /** The token in the link of an email that was really sent. */
    async function tokenFromMail(to: string, subject: string, path: string): Promise<string> {
        const mail = await app.smtp.waitForEmail({to, subject}, 25000);
        const link = app.smtp.extractLinks(mail).find(l => l.includes(path))!;
        return new URL(link.replace(/[\])>]+$/, '')).pathname.split('/').pop()!;
    }

    const verificationToken = (email: string) => tokenFromMail(email, 'signing up', '/api/oauth/verify-email/');

    async function resetToken(email: string): Promise<string> {
        await app.getHttpServer().post('/api/oauth/forgot-password').send({email});
        return tokenFromMail(email, 'Reset your password', '/reset-password/');
    }

    // As an API client, which gets the status of the error and not a redirect to a page that shows it
    const verifyEmail = (token: string) => app.getHttpServer()
        .get(`/api/oauth/verify-email/${token}`).set('Accept', 'application/json').redirects(0);

    const resetPassword = (token: string, password: string, name?: string) => app.getHttpServer()
        .post(`/api/oauth/reset-password/${token}`).send({password, name});

    async function isVerified(email: string): Promise<boolean> {
        return (await app.getHttpServer().get(`/api/test-utils/users/by-email/${email}`)).body.verified;
    }

    async function canLogIn(username: string, password: string): Promise<boolean> {
        const res = await app.getHttpServer().post('/api/oauth/token')
            .send({grant_type: 'password', username, password, client_id: CLIENT_ID});
        return res.status === 200;
    }

    describe('the token that confirms an address', () => {
        it('does not set a password', async () => {
            const email = await signUp();
            const token = await verificationToken(email);

            const {status} = await resetPassword(token, ATTACKER_PASSWORD);
            // Nobody logs in before the address is confirmed, so the owner does that now
            await verifyEmail(token);

            expect({
                status,
                attackerLogsIn: await canLogIn(email, ATTACKER_PASSWORD),
                ownerLogsIn: await canLogIn(email, PASSWORD),
            }).toEqual({status: 401, attackerLogsIn: false, ownerLogsIn: true});
        });

        it('does not set a password after it was used', async () => {
            const email = await signUp();
            const token = await verificationToken(email);
            await verifyEmail(token);
            expect(await canLogIn(email, PASSWORD)).toBe(true);

            const {status} = await resetPassword(token, ATTACKER_PASSWORD);

            expect({
                status,
                attackerLogsIn: await canLogIn(email, ATTACKER_PASSWORD),
                ownerLogsIn: await canLogIn(email, PASSWORD),
            }).toEqual({status: 401, attackerLogsIn: false, ownerLogsIn: true});
        });

        it('confirms the address', async () => {
            const email = await signUp();
            expect(await isVerified(email)).toBe(false);

            expect((await verifyEmail(await verificationToken(email))).status).toBe(302);

            expect(await isVerified(email)).toBe(true);
            expect(await canLogIn(email, PASSWORD)).toBe(true);
        });
    });

    describe('the token that resets a password', () => {
        it('does not confirm the address', async () => {
            const email = await signUp();

            const {status} = await verifyEmail(await resetToken(email));

            expect({status, verified: await isVerified(email)}).toEqual({status: 401, verified: false});
        });

        it('sets the new password', async () => {
            const email = await signUp();
            await verifyEmail(await verificationToken(email));

            expect((await resetPassword(await resetToken(email), NEW_PASSWORD)).status).toBe(201);

            expect(await canLogIn(email, NEW_PASSWORD)).toBe(true);
            expect(await canLogIn(email, PASSWORD)).toBe(false);
        });
    });

    it('the token of an invitation sets the first password', async () => {
        const email = newEmail();
        const {accessToken} = await tokenFixture.fetchAccessTokenFlow(`admin@${CLIENT_ID}`, 'admin9000', CLIENT_ID);
        const added = await new HttpClient(app, accessToken).post('/api/tenant/my/members/add').send({emails: [email]});
        expect(added.body).toMatchObject({emailed: [email]});
        const token = await tokenFromMail(email, "You've been added to", '/invitation/');

        expect((await resetPassword(token, NEW_PASSWORD, 'Invited Person')).status).toBe(201);

        expect(await canLogIn(email, NEW_PASSWORD)).toBe(true);
    });

    it('the token that changes an address changes it', async () => {
        const email = await signUp();
        await verifyEmail(await verificationToken(email));
        const {accessToken} = await tokenFixture.fetchAccessTokenFlow(email, PASSWORD, CLIENT_ID);
        const changed = newEmail();
        await new UsersClient(app, accessToken).updateMyEmail(changed);
        const token = await tokenFromMail(changed, 'Change your email', '/api/oauth/change-email/');

        const res = await app.getHttpServer()
            .get(`/api/oauth/change-email/${token}`).set('Accept', 'application/json').redirects(0);

        expect(res.status).toBe(302);
        expect(await canLogIn(changed, PASSWORD)).toBe(true);
        expect(await canLogIn(email, PASSWORD)).toBe(false);
    });
});

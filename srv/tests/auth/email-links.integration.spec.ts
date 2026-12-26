/**
 * Links in the emails: confirm an address, set a new password, change an address.
 *
 * A person opens them in a browser, so whatever happened to the link they get to a page of the
 * UI that says so. The link and that page name the client the person signed up for or logged in
 * to. It is part of the address, so the server passes on only a client it knows.
 */
import * as argon2 from 'argon2';
import {randomUUID} from 'crypto';
import {SharedTestFixture} from '../shared-test.fixture';
import {TokenFixture} from '../token.fixture';
import {UsersClient} from '../api-client/user-client';
import {ClientEntityClient} from '../api-client/client-entity-client';
import {generateAlias} from '../api-client/client';

describe('links in emails', () => {
    const CLIENT_ID = 'login-messages-test.local';
    const PASSWORD = 'TestPassw0rd';
    const HTML = 'text/html,application/xhtml+xml';

    let app: SharedTestFixture;
    let tokenFixture: TokenFixture;
    let appClientId: string;    // UUID of a client of the tenant that is not its default client
    let appClientAlias: string;

    beforeAll(async () => {
        app = new SharedTestFixture();
        tokenFixture = new TokenFixture(app);

        const {accessToken} = await tokenFixture.fetchAccessTokenFlow(`admin@${CLIENT_ID}`, 'admin9000', CLIENT_ID);
        const tenantId = (app.jwtService().decode(accessToken) as any).tenant.id;
        const {client} = await new ClientEntityClient(app, accessToken).createClient(tenantId, 'Mail Links App', {
            alias: generateAlias('mail-links-app'),
            redirectUris: ['https://mail-links.example.com/callback'],
            isPublic: true,
        });
        appClientId = client.clientId;
        appClientAlias = client.alias;
    });

    afterAll(async () => {
        await app.close();
    });

    const newEmail = () => `mail-links-${randomUUID()}@example.com`;

    async function signUp(clientId = CLIENT_ID): Promise<string> {
        const email = newEmail();
        await new UsersClient(app, '').signup('Mail Links', email, PASSWORD, clientId);
        return email;
    }

    async function linkFromMail(to: string, subject: RegExp, path: string): Promise<URL> {
        const mail = await app.smtp.waitForEmail({to, subject}, 25000);
        const link = app.smtp.extractLinks(mail).find(l => l.includes(path))!;
        return new URL(link.replace(/[\])>]+$/, ''));
    }

    const verificationLink = (email: string) => linkFromMail(email, /signing up/i, '/api/oauth/verify-email/');

    function open(link: URL | string, accept = HTML) {
        const {pathname, search} = new URL(link, 'http://localhost');
        return app.getHttpServer().get(pathname + search).set('Accept', accept).redirects(0);
    }

    function expectLoginPage(res: any, params: Record<string, string>) {
        expect(res.status).toBe(302);
        const page = new URL(res.headers['location']);
        expect(page.origin).toBe('http://localhost:4200');
        expect(page.pathname).toBe('/login');
        expect(Object.fromEntries(page.searchParams)).toEqual(params);
    }

    async function isVerified(email: string): Promise<boolean> {
        return (await app.getHttpServer().get(`/api/test-utils/users/by-email/${email}`)).body.verified;
    }

    describe('to confirm the address', () => {
        it('confirms it and goes to the login of the client', async () => {
            const email = await signUp();
            const link = await verificationLink(email);
            expect(link.searchParams.get('client_id')).toBe(CLIENT_ID);

            expectLoginPage(await open(link), {verified: 'true', client_id: CLIENT_ID});
            expect(await isVerified(email)).toBe(true);
        });

        it('names an app by its alias', async () => {
            const link = await verificationLink(await signUp(appClientId));

            expectLoginPage(await open(link), {verified: 'true', client_id: appClientAlias});
        });

        it('says the same when it is opened again', async () => {
            const link = await verificationLink(await signUp());
            await open(link);

            expectLoginPage(await open(link), {verified: 'true', client_id: CLIENT_ID});
        });

        it('does not pass on a client the server does not know', async () => {
            const link = await verificationLink(await signUp());
            link.searchParams.set('client_id', 'https://elsewhere.example.com');

            expectLoginPage(await open(link), {verified: 'true'});
        });

        it('says that the link is not valid', async () => {
            expectLoginPage(
                await open(`/api/oauth/verify-email/not-a-token?client_id=${CLIENT_ID}`),
                {verified: 'false', client_id: CLIENT_ID},
            );
        });

        describe('when it has expired', () => {
            async function expiredLink(verified: boolean): Promise<{ email: string; link: string }> {
                const email = newEmail();
                const password = await argon2.hash(PASSWORD);
                await app.getHttpServer().post('/api/test-utils/users')
                    .send({email, password, name: 'Mail Links', verified});
                const token = await app.jwtService().signAsync({sub: email, purpose: 'verify-email'}, {
                    secret: password, algorithm: 'HS256', expiresIn: -60,
                });
                return {email, link: `/api/oauth/verify-email/${token}?client_id=${CLIENT_ID}`};
            }

            it('says so and does not confirm the address', async () => {
                const {email, link} = await expiredLink(false);

                expectLoginPage(await open(link), {verified: 'false', reason: 'expired', client_id: CLIENT_ID});
                expect(await isVerified(email)).toBe(false);
            });

            it('still counts for an address that is confirmed already', async () => {
                const {link} = await expiredLink(true);

                expectLoginPage(await open(link), {verified: 'true', client_id: CLIENT_ID});
            });
        });

        it('gives an API client the error instead of a page', async () => {
            const res = await open('/api/oauth/verify-email/not-a-token', 'application/json');

            expect(res.status).toBe(401);
        });
    });

    describe('to set a new password', () => {
        async function forgotPassword(email: string, clientId?: string) {
            return app.getHttpServer()
                .post('/api/oauth/forgot-password')
                .send({email, ...(clientId ? {client_id: clientId} : {})});
        }

        const resetLink = (email: string) => linkFromMail(email, /Reset your password/i, '/reset-password/');

        const resetPassword = (token: string) => app.getHttpServer()
            .post(`/api/oauth/reset-password/${token}`)
            .send({password: 'AnotherPassw0rd'});

        it('names the client the user wanted to log in to', async () => {
            const email = await signUp();
            await forgotPassword(email, appClientId);

            const link = await resetLink(email);
            expect(link.origin).toBe('http://localhost:4200');
            expect(link.searchParams.get('client_id')).toBe(appClientAlias);
        });

        it('does not pass on a client the server does not know, and answers the same', async () => {
            const email = await signUp();
            const known = await forgotPassword(await signUp(), CLIENT_ID);
            const unknown = await forgotPassword(email, '"><b>unknown</b>');

            expect((await resetLink(email)).search).toBe('');
            expect([unknown.status, unknown.body]).toEqual([known.status, known.body]);
        });

        it('works once', async () => {
            const email = await signUp();
            await forgotPassword(email);
            const token = (await resetLink(email)).pathname.split('/').pop()!;

            expect((await resetPassword(token)).status).toBe(201);
            expect((await resetPassword(token)).status).toBe(401);
        });

        it('answers the same for an address with and without an account', async () => {
            const forged = (sub: string) => app.jwtService().signAsync({sub}, {secret: 'guess', algorithm: 'HS256'});

            const account = await resetPassword(await forged(await signUp()));
            const nobody = await resetPassword(await forged(newEmail()));

            expect(account.status).toBe(401);
            expect(nobody.status).toBe(account.status);
            expect(nobody.body.message).toBe(account.body.message);
        });
    });

    describe('to change the address', () => {
        it('goes to the login of the client', async () => {
            const email = await signUp();
            await open(await verificationLink(email));
            const {accessToken} = await tokenFixture.fetchAccessTokenFlow(email, PASSWORD, CLIENT_ID);
            const changed = newEmail();
            await new UsersClient(app, accessToken).updateMyEmail(changed);
            const link = await linkFromMail(changed, /Change your email/i, '/api/oauth/change-email/');

            expectLoginPage(await open(link), {emailChanged: 'true', client_id: CLIENT_ID});

            // Its token names the old address, so it works once
            expectLoginPage(await open(link), {emailChanged: 'false', client_id: CLIENT_ID});
        });

        it('says that the link is not valid', async () => {
            expectLoginPage(await open('/api/oauth/change-email/not-a-token'), {emailChanged: 'false'});
        });
    });

    describe('while the address is not confirmed', () => {
        async function login(email: string, password: string) {
            const csrf = await tokenFixture.initializeFlow({
                clientId: CLIENT_ID,
                redirectUri: 'http://localhost:4200/oauth/callback',
                scope: 'openid profile email',
                state: randomUUID(),
                codeChallenge: 'mail-links-challenge-mail-links-challenge-0',
                codeChallengeMethod: 'plain',
            });
            return app.getHttpServer()
                .post('/api/oauth/login')
                .send({email, password, client_id: CLIENT_ID, csrf_token: csrf.csrfToken})
                .set('Cookie', csrf.flowIdCookie);
        }

        it('says so to a user who knows the password, and starts no session', async () => {
            const res = await login(await signUp(), PASSWORD);

            expect(res.status).toBe(400);
            expect(res.body.error).toBe('email_not_verified');
            expect(String(res.headers['set-cookie'] ?? '')).not.toContain('sid=');
        });

        it('says nothing about it to anybody else', async () => {
            const res = await login(await signUp(), 'WrongPassw0rd');

            expect(res.status).toBe(400);
            expect(res.body).toEqual({error: 'invalid_grant', error_description: 'Invalid email or password'});
        });
    });
});

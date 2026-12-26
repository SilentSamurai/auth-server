/**
 * Guessing the password of one account through the sign-up form.
 *
 * Signing up with an address that has an account already joins the tenant, if the password is the one of that account.
 * Nobody has to be signed in for it, so an attacker can use it to guess the password of an address they know, like the
 * login does. The limit of the login (login-rate-limit.integration.spec.ts) has to hold here as well, with one count
 * for both: otherwise each of them is the way around the other. The answer is 429 (RFC 6585 §4).
 */
import {randomUUID} from 'crypto';
import {Response} from 'supertest';
import {SharedTestFixture} from '../shared-test.fixture';
import {TokenFixture} from '../token.fixture';
import {HelperFixture} from '../helper.fixture';
import {AdminTenantClient} from '../api-client/admin-tenant-client';

describe('guessing a password through the sign-up', () => {
    const DOMAIN = `sign-up-limit-${Date.now().toString(36)}.test`;
    const PASSWORD = 'RightPass9000';
    /** The server has to stop a guesser after this many wrong passwords in a row, or earlier. */
    const MAX_GUESSES = 20;
    /** How many wrong passwords a test tries if nothing stops it. */
    const GUESSES = 40;
    const TIMEOUT_MS = 90_000;

    let app: SharedTestFixture;
    let superAdmin: HelperFixture;

    beforeAll(async () => {
        app = new SharedTestFixture();
        const {accessToken} = await new TokenFixture(app)
            .fetchAccessTokenFlow('admin@auth.server.com', 'admin9000', 'auth.server.com');
        superAdmin = new HelperFixture(app, accessToken);
        const {tenant} = await superAdmin.createTenantWithAdmin('sign-up-limit', DOMAIN, 'legolas@mail.com');
        await new AdminTenantClient(app, accessToken).updateTenant(tenant.id, {allowSignUp: true});
    });

    afterAll(async () => {
        await app.close();
    });

    const newAddress = () => `person-${randomUUID()}@${DOMAIN}`;

    /** Someone with an account who is not in the tenant yet. Only one test uses it, so no test limits another one. */
    async function newAccount(): Promise<string> {
        const email = newAddress();
        await superAdmin.user.createUser('Person', email, PASSWORD);
        await superAdmin.verifyUser(email);
        return email;
    }

    async function signUp(email: string, password: string): Promise<Response> {
        return app.getHttpServer()
            .post('/api/signup')
            .send({name: 'Person', email, password, client_id: DOMAIN});
    }

    async function logIn(email: string, password: string): Promise<Response> {
        return app.getHttpServer()
            .post('/api/oauth/token')
            .send({grant_type: 'password', username: email, password, client_id: DOMAIN});
    }

    /** Sends wrong passwords until the server refuses to look at one. Returns how many it answered. */
    async function guess(email: string): Promise<number> {
        for (let answered = 0; answered < GUESSES; answered++) {
            const res = await signUp(email, `WrongPass${answered}`);
            if (res.status === 429) {
                return answered;
            }
            expect(res.status).toBe(401);
        }
        return GUESSES;
    }

    it('stops after 20 wrong passwords at the latest, and then refuses the right one too', async () => {
        const email = await newAccount();

        const answeredGuesses = await guess(email);
        const right = await signUp(email, PASSWORD);

        expect({stoppedInTime: answeredGuesses <= MAX_GUESSES, answeredGuesses, rightPassword: right.status})
            .toEqual({stoppedInTime: true, answeredGuesses, rightPassword: 429});
        expect(Number(right.headers['retry-after'])).toBeGreaterThan(0);
        expect(JSON.stringify(right.body)).toMatch(/too many/i);
    }, TIMEOUT_MS);

    it('shares its count with the login', async () => {
        const email = await newAccount();
        expect((await signUp(email, PASSWORD)).body).toEqual({success: true});

        const answeredGuesses = await guess(email);

        expect({answeredGuesses, login: (await logIn(email, PASSWORD)).status})
            .toEqual({answeredGuesses, login: 429});
    }, TIMEOUT_MS);

    // The server takes other spellings of an address as other accounts, so a guesser can have one that looks like the
    // guessed one. Logging in there must not start the count again.
    it('does not start again when a guesser logs in to a similar address of their own', async () => {
        const email = await newAccount();
        const similar = email.replace('person', 'PERSON');
        expect((await signUp(similar, 'GuesserPass9000')).body).toEqual({success: true});
        await superAdmin.verifyUser(similar);

        let answeredGuesses = 0;
        while (answeredGuesses < GUESSES && (await logIn(email, `WrongPass${answeredGuesses}`)).status !== 429) {
            answeredGuesses++;
            if (answeredGuesses % 5 === 0) {
                expect((await logIn(similar, 'GuesserPass9000')).status).toBe(200);
            }
        }

        expect({answeredGuesses, stoppedInTime: answeredGuesses <= MAX_GUESSES})
            .toEqual({answeredGuesses, stoppedInTime: true});
    }, TIMEOUT_MS);

    it('still lets others sign up, with and without an account', async () => {
        await guess(await newAccount());

        for (const email of [newAddress(), await newAccount()]) {
            const res = await signUp(email, PASSWORD);
            expect([res.status, res.body]).toEqual([201, {success: true}]);
        }
    }, TIMEOUT_MS);

    it('lets someone in who got the password wrong a few times', async () => {
        const email = await newAccount();

        for (const mistyped of ['RightPass900', 'rightpass9000A', 'RightPass90000']) {
            expect((await signUp(email, mistyped)).status).toBe(401);
        }
        expect((await signUp(email, PASSWORD)).body).toEqual({success: true});
        expect((await logIn(email, PASSWORD)).status).toBe(200);
    }, TIMEOUT_MS);
});

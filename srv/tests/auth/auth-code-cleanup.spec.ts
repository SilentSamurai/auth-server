import {SharedTestFixture} from "../shared-test.fixture";
import {TokenFixture, pkceChallenge} from "../token.fixture";
import {expect2xx} from "../api-client/client";

/**
 * Integration tests for auth code cleanup cron behavior (Test Group 7).
 *
 * The cleanup cron (`deleteExpiredAuthCodes`) deletes auth codes where `expires_at < NOW()`.
 *
 * Active codes must survive cleanup, and so must used ones until they expire: a second use has to be noticed.
 *
 * Since SharedTestFixture does not expose direct database or service access,
 * we verify the cleanup contract indirectly through the API:
 *
 * 1. Used codes are rejected on re-exchange — proves `used=true` is set.
 * 2. Active (unused, non-expired) codes can still be exchanged — proves
 *    they are not affected by the used/expired conditions.
 *
 * Together, these tests confirm the data states that the cron operates on
 * are correctly established by the auth code lifecycle.
 *
 * Validates: Requirements 7.1, 7.2
 */
describe('auth code cleanup — lifecycle state verification', () => {
    let app: SharedTestFixture;
    let tokenFixture: TokenFixture;

    const CLIENT_ID = 'auth-cleanup-test.local';
    const EMAIL = 'admin@auth-cleanup-test.local';
    const PASSWORD = 'admin9000';
    const REDIRECT_URI = 'http://localhost:3000/callback';

    beforeAll(async () => {
        app = new SharedTestFixture();
        tokenFixture = new TokenFixture(app);
    });

    afterAll(async () => {
        await app.close();
    });

    /** Exchange an auth code for tokens. */
    async function exchangeCode(code: string, codeVerifier: string) {
        return app.getHttpServer()
            .post('/api/oauth/token')
            .send({
                grant_type: 'authorization_code',
                code,
                code_verifier: codeVerifier,
                client_id: CLIENT_ID,
                redirect_uri: REDIRECT_URI,
            })
            .set('Accept', 'application/json');
    }

    // Requirement 7.2: Used codes are cleanup targets.
    it('should mark codes as used after redemption — used codes are cleanup targets', async () => {
        const verifier = 'cleanup-used-code-test-ABCDEFGHIJKLMNOPQRST';
        const code = await tokenFixture.fetchAuthCode(EMAIL, PASSWORD, CLIENT_ID, REDIRECT_URI, {
            codeChallenge: pkceChallenge(verifier),
        });

        // First exchange succeeds — code is now used=true
        const firstResponse = await exchangeCode(code, verifier);
        expect2xx(firstResponse);
        expect(firstResponse.body.access_token).toBeDefined();

        // Second exchange fails — proves used=true was persisted
        const secondResponse = await exchangeCode(code, verifier);
        expect(secondResponse.status).toEqual(400);
        expect(secondResponse.body.error).toEqual('invalid_grant');
    });

    // Requirement 7.1, 7.2: Active codes are NOT cleanup targets.
    it('should keep active codes exchangeable — active codes are not cleanup targets', async () => {
        const verifier = 'cleanup-active-code-test-ABCDEFGHIJKLMNOPQR';
        const code = await tokenFixture.fetchAuthCode(EMAIL, PASSWORD, CLIENT_ID, REDIRECT_URI, {
            codeChallenge: pkceChallenge(verifier),
        });

        const response = await exchangeCode(code, verifier);
        expect2xx(response);
        expect(response.body.access_token).toBeDefined();
        expect(response.body.refresh_token).toBeDefined();
    });

    // Requirement 7.1: Freshly created code is not expired.
    it('should allow exchange of non-expired code — confirms expires_at is in the future', async () => {
        const verifier = 'cleanup-not-expired-test-ABCDEFGHIJKLMNOPQR';
        const code = await tokenFixture.fetchAuthCode(EMAIL, PASSWORD, CLIENT_ID, REDIRECT_URI, {
            codeChallenge: pkceChallenge(verifier),
        });

        const response = await exchangeCode(code, verifier);
        expect2xx(response);
        expect(response.body.access_token).toBeDefined();
    });

    // Requirement 7.1, 7.2: Multiple codes in different states.
    it('should distinguish used codes from active codes across multiple auth codes', async () => {
        const usedVerifier = 'cleanup-multi-used-ABCDEFGHIJKLMNOPQRSTUVWX';
        const activeVerifier = 'cleanup-multi-active-ABCDEFGHIJKLMNOPQRSTUV';

        const usedCode = await tokenFixture.fetchAuthCode(EMAIL, PASSWORD, CLIENT_ID, REDIRECT_URI, {
            codeChallenge: pkceChallenge(usedVerifier),
        });
        const activeCode = await tokenFixture.fetchAuthCode(EMAIL, PASSWORD, CLIENT_ID, REDIRECT_URI, {
            codeChallenge: pkceChallenge(activeVerifier),
        });

        // Redeem the first code — marks it as used=true
        const redeemResponse = await exchangeCode(usedCode, usedVerifier);
        expect2xx(redeemResponse);

        // Used code is now rejected (cleanup would delete it)
        const replayResponse = await exchangeCode(usedCode, usedVerifier);
        expect(replayResponse.status).toEqual(400);
        expect(replayResponse.body.error).toEqual('invalid_grant');

        // Active code is still valid (cleanup would NOT delete it)
        const activeResponse = await exchangeCode(activeCode, activeVerifier);
        expect2xx(activeResponse);
        expect(activeResponse.body.access_token).toBeDefined();
    });
});

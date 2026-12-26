import {createHash, randomBytes} from "crypto";
import {SharedTestFixture} from "./shared-test.fixture";
import {TokenFixture} from "./token.fixture";
import {ClientEntityClient} from "./api-client/client-entity-client";
import {generateAlias} from "./api-client/client";

const domain = "client-rotate-test.local";
const email = `admin@${domain}`;
const password = "admin9000";

describe("Client Secret Rotation - Public to Confidential", () => {
    let app: SharedTestFixture;
    let clientApi: ClientEntityClient;
    let publicClientId: string;
    let publicClientAlias: string;

    beforeAll(async () => {
        app = new SharedTestFixture();
        const tokenFixture = new TokenFixture(app);
        const {accessToken, jwt} = await tokenFixture.fetchAccessTokenFlow(email, password, domain);
        clientApi = new ClientEntityClient(app, accessToken);

        const {client} = await clientApi.createClient(jwt.tenant.id, "Public Client", {
            alias: generateAlias("public client"),
            allowedScopes: "openid profile email",
            tokenEndpointAuthMethod: "none",
            isPublic: true,
        });
        expect(client.alias).not.toBe(domain);
        publicClientId = client.clientId;
        publicClientAlias = client.alias;
    });

    afterAll(async () => {
        await app.close();
    });

    it("should convert a public client to confidential on first rotate", async () => {
        const client = await clientApi.getClient(publicClientId);
        expect(client.isPublic).toBe(true);
        expect(client.tokenEndpointAuthMethod).toBe("none");

        const rotated = await clientApi.rotateSecret(publicClientId);

        expect(rotated.client.isPublic).toBe(false);
        expect(rotated.client.tokenEndpointAuthMethod).toBe("client_secret_basic");
        expect(rotated.clientSecret).toBeDefined();
        expect(rotated.clientSecret.length).toBe(64);
    });

    it("should keep the old secret working next to the new one when rotating again", async () => {
        const client = await clientApi.getClient(publicClientId);
        expect(client.isPublic).toBe(false);

        const first = await clientApi.rotateSecret(publicClientId);
        const second = await clientApi.rotateSecret(publicClientId);

        for (const {clientSecret} of [first, second]) {
            const response = await app.getHttpServer()
                .post("/api/oauth/token")
                .send({grant_type: "client_credentials", client_id: publicClientAlias, client_secret: clientSecret});
            expect(response.status).toBe(200);
        }
    });

    it("should authenticate with the rotated secret via client_credentials", async () => {
        const rotated = await clientApi.rotateSecret(publicClientId);

        const tokenResponse = await app.getHttpServer()
            .post("/api/oauth/token")
            .send({
                grant_type: "client_credentials",
                client_id: publicClientAlias,
                client_secret: rotated.clientSecret,
            })
            .set("Accept", "application/json");

        expect(tokenResponse.status).toBe(200);
        expect(tokenResponse.body.access_token).toBeDefined();
    });
});

/**
 * The default client of a tenant, the one whose alias is the domain of the tenant, is public: the UI of the auth
 * server signs in with it and has no secret to send. With a secret it would be confidential for good, and nobody
 * could sign in to the tenant any more (RFC 6749 §4.1.3). So its secret cannot be rotated.
 */
describe("Client Secret Rotation - the default client of a tenant", () => {
    const otherDomain = "code-grant-auth-test.local";
    const redirectUri = "http://localhost:4200/oauth/callback";

    let app: SharedTestFixture;
    let tokenFixture: TokenFixture;
    let tenantId: string;
    let defaultClientId: string;

    let tenantAdmin: ClientEntityClient;
    let otherAdmin: ClientEntityClient;
    let superAdmin: ClientEntityClient;

    beforeAll(async () => {
        app = new SharedTestFixture();
        tokenFixture = new TokenFixture(app);
        const login = await tokenFixture.fetchAccessTokenFlow(email, password, domain);
        tenantId = login.jwt.tenant.id;
        tenantAdmin = new ClientEntityClient(app, login.accessToken);
        otherAdmin = new ClientEntityClient(
            app, (await tokenFixture.fetchAccessTokenFlow(`admin@${otherDomain}`, password, otherDomain)).accessToken);
        superAdmin = new ClientEntityClient(
            app, (await tokenFixture.fetchAccessTokenFlow("admin@auth.server.com", password, "auth.server.com")).accessToken);

        const clients = await tenantAdmin.getClientsByTenant("");
        const defaultClient = clients.find((c: any) => c.alias === domain);
        expect(defaultClient).toMatchObject({isPublic: true, tokenEndpointAuthMethod: "none"});
        defaultClientId = defaultClient.clientId;

        // The sign-in that has to keep working does work before anyone tries to rotate the secret
        await signInWithoutSecret();
    });

    afterAll(async () => {
        await app.close();
    });

    function rotate(caller: ClientEntityClient, clientId: string) {
        return caller.post(`/api/clients/${clientId}/rotate-secret`).send({});
    }

    /** The admin signs in to the default client with the authorization code flow, like the UI does it. */
    async function signInWithoutSecret() {
        const verifier = randomBytes(32).toString("base64url");
        const tokens = await tokenFixture.fetchTokenWithAuthCodeFlow(email, password, {
            clientId: domain,
            redirectUri,
            scope: "openid profile email",
            state: "default-client-state",
            codeChallenge: createHash("sha256").update(verifier).digest("base64url"),
            codeChallengeMethod: "S256",
        }, verifier);
        return app.jwtService().decode(tokens.access_token, {json: true}) as any;
    }

    it.each([
        ["the admin of the tenant", () => tenantAdmin],
        ["the super admin", () => superAdmin],
    ])("refuses %s and says why", async (_who, caller) => {
        const response = await rotate(caller(), defaultClientId);

        expect(response.status).toBe(400);
        expect(response.body.message).toMatch(/default client/i);
        expect(response.body.clientSecret).toBeUndefined();
        expect(response.body.client).toBeUndefined();
    });

    it("leaves the client public", async () => {
        await rotate(tenantAdmin, defaultClientId);
        await rotate(superAdmin, defaultClientId);

        const {isPublic, tokenEndpointAuthMethod} = await tenantAdmin.getClient(defaultClientId);
        expect({isPublic, tokenEndpointAuthMethod}).toEqual({isPublic: true, tokenEndpointAuthMethod: "none"});
    });

    it("lets an admin of the tenant sign in without a secret afterwards", async () => {
        await rotate(tenantAdmin, defaultClientId);
        await rotate(superAdmin, defaultClientId);

        const claims = await signInWithoutSecret();
        expect(claims.tenant.domain).toBe(domain);
        expect(claims.grant_type).toBe("authorization_code");
    });

    it("tells an admin of another tenant only that it is not allowed", async () => {
        const response = await rotate(otherAdmin, defaultClientId);

        expect(response.status).toBe(403);
        expect(response.body.message).not.toMatch(/default client/i);
        expect(response.body.clientSecret).toBeUndefined();
        expect(response.body.client).toBeUndefined();
    });

    // The legitimate use: works before and after the fix
    it.each([
        // Only the alias makes a client the default one, not its name and not that it is public
        ["a public client with the same name", {isPublic: true, tokenEndpointAuthMethod: "none"}],
        ["a confidential client", {isPublic: false}],
    ])("still rotates the secret of %s", async (_which, settings) => {
        const {client} = await tenantAdmin.createClient(tenantId, "Default Client", {
            alias: generateAlias("not the default"),
            allowedScopes: "openid profile email",
            ...settings,
        });
        expect(client.isPublic).toBe(settings.isPublic);

        for (const caller of [tenantAdmin, superAdmin]) {
            const {clientSecret} = await caller.rotateSecret(client.clientId);

            const after = await tenantAdmin.getClient(client.clientId);
            expect(after.isPublic).toBe(false);
            expect(after.tokenEndpointAuthMethod).toBe("client_secret_basic");
            await tokenFixture.fetchClientCredentialsTokenFlow(client.clientId, clientSecret);
        }
    });
});

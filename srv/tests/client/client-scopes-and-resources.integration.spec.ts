/**
 * Changing a client's allowed scopes (RFC 7591 §2 `scope`) and allowed resources (RFC 8707) after it was created,
 * through PATCH /api/clients/:clientId.
 *
 * Covers: what is stored and returned, that a sign-in follows the current values, what happens to a refresh token
 * that was issued before the change, and which values are refused.
 */
import {createHash} from "crypto";
import {SharedTestFixture} from "../shared-test.fixture";
import {AuthorizeParams, TokenFixture} from "../token.fixture";
import {ClientEntityClient} from "../api-client/client-entity-client";
import {TenantClient} from "../api-client/tenant-client";
import {generateAlias} from "../api-client/client";

describe("Client allowed scopes and resources", () => {
    const ADMIN_EMAIL = "admin@auth.server.com";
    const ADMIN_PASSWORD = "admin9000";
    const REDIRECT_URI = "https://client-scopes-test.example.com/callback";
    const RESOURCE = "https://api.client-scopes-test.example.com/v1";
    const OTHER_RESOURCE = "urn:example:client-scopes-test:reports";
    const CODE_VERIFIER = "client-scopes-and-resources-code-verifier-0123456789";
    const CODE_CHALLENGE = createHash("sha256").update(CODE_VERIFIER).digest("base64url");

    let app: SharedTestFixture;
    let tokenFixture: TokenFixture;
    let clientApi: ClientEntityClient;
    let accessToken: string;
    let tenantId: string;

    beforeAll(async () => {
        app = new SharedTestFixture();
        tokenFixture = new TokenFixture(app);
        accessToken = (await tokenFixture.fetchAccessTokenFlow(ADMIN_EMAIL, ADMIN_PASSWORD, "auth.server.com")).accessToken;
        clientApi = new ClientEntityClient(app, accessToken);
        const tenant = await new TenantClient(app, accessToken).createTenant("client-scopes-test", "client-scopes-test.com");
        tenantId = tenant.id;
    });

    afterAll(async () => {
        await app.close();
    });

    async function createClient(name: string, opts: { allowedScopes?: string; allowedResources?: string[] } = {}) {
        const created = await clientApi.createClient(tenantId, name, {
            alias: generateAlias(name),
            redirectUris: [REDIRECT_URI],
            isPublic: true,
            requirePkce: true,
            ...opts,
        });
        return created.client;
    }

    function patchClient(clientId: string, body: Record<string, unknown>) {
        return app.getHttpServer()
            .patch(`/api/clients/${clientId}`)
            .set("Authorization", `Bearer ${accessToken}`)
            .send(body);
    }

    function signInParams(clientId: string, scope: string, resource?: string): AuthorizeParams {
        return {
            clientId,
            redirectUri: REDIRECT_URI,
            scope,
            state: "client-scopes-state",
            codeChallenge: CODE_CHALLENGE,
            codeChallengeMethod: "S256",
            resource,
        };
    }

    function signIn(clientId: string, scope: string, resource?: string) {
        return tokenFixture.fetchTokenWithAuthCodeFlowAndConsent(
            ADMIN_EMAIL, ADMIN_PASSWORD, signInParams(clientId, scope, resource), CODE_VERIFIER,
        );
    }

    /** Where the authorize endpoint sends a browser that has no session yet. */
    async function authorizeRedirect(clientId: string, scope: string, resource?: string): Promise<URL> {
        const response = await app.getHttpServer()
            .get("/api/oauth/authorize")
            .query({
                response_type: "code",
                client_id: clientId,
                redirect_uri: REDIRECT_URI,
                scope,
                state: "client-scopes-state",
                code_challenge: CODE_CHALLENGE,
                code_challenge_method: "S256",
                ...(resource ? {resource} : {}),
            })
            .redirects(0);
        expect(response.status).toEqual(302);
        return new URL(response.headers.location, "http://localhost");
    }

    function refresh(clientId: string, refreshToken: string, resource?: string) {
        return app.getHttpServer()
            .post("/api/oauth/token")
            .send({grant_type: "refresh_token", refresh_token: refreshToken, client_id: clientId, ...(resource ? {resource} : {})});
    }

    function claims(token: string): any {
        return app.jwtService().decode(token, {json: true});
    }

    it("stores new allowed scopes and resources and leaves the other settings alone", async () => {
        const client = await createClient("Stored Values", {allowedScopes: "openid"});
        expect(client.allowedResources).toBeNull();

        const updated = await clientApi.updateClient(client.clientId, {
            allowedScopes: "openid profile offline_access",
            allowedResources: [RESOURCE, OTHER_RESOURCE],
        });
        expect(updated.allowedScopes).toEqual("openid profile offline_access");
        expect(updated.allowedResources).toEqual([RESOURCE, OTHER_RESOURCE]);

        const fetched = await clientApi.getClient(client.clientId);
        expect(fetched.allowedScopes).toEqual("openid profile offline_access");
        expect(fetched.allowedResources).toEqual([RESOURCE, OTHER_RESOURCE]);
        // RFC 7592 §2.2: the client identifier never changes
        for (const field of ["clientId", "name", "alias", "redirectUris", "isPublic", "requirePkce", "grantTypes", "allowRefreshToken"]) {
            expect(fetched[field]).toEqual(client[field]);
        }

        // A change of another setting leaves these two alone
        await clientApi.updateClient(client.clientId, {name: "Stored Values Renamed"});
        const renamed = await clientApi.getClient(client.clientId);
        expect(renamed.allowedScopes).toEqual("openid profile offline_access");
        expect(renamed.allowedResources).toEqual([RESOURCE, OTHER_RESOURCE]);
    });

    it("lets users sign in with scopes and a resource that were added after the client was created", async () => {
        const {clientId} = await createClient("Added Later");

        const withoutResource = await authorizeRedirect(clientId, "openid offline_access", RESOURCE);
        expect(withoutResource.origin + withoutResource.pathname).toEqual(REDIRECT_URI);
        expect(withoutResource.searchParams.get("error")).toEqual("invalid_target");

        await clientApi.updateClient(clientId, {allowedResources: [RESOURCE]});
        const withoutScopes = await authorizeRedirect(clientId, "openid offline_access", RESOURCE);
        expect(withoutScopes.origin + withoutScopes.pathname).toEqual(REDIRECT_URI);
        expect(withoutScopes.searchParams.get("error")).toEqual("invalid_scope");

        await clientApi.updateClient(clientId, {allowedScopes: "openid offline_access"});
        const tokens = await signIn(clientId, "openid offline_access", RESOURCE);
        expect(claims(tokens.access_token).aud).toContain(RESOURCE);
        expect(claims(tokens.access_token).scope).toEqual("openid");
        expect(tokens.id_token).toBeDefined();
        expect(tokens.refresh_token).toBeDefined();
    });

    it("refuses a removed scope at the next sign-in, while a refresh token keeps what the user granted (RFC 6749 §6)", async () => {
        const {clientId} = await createClient("Removed Scope", {allowedScopes: "openid email"});
        const tokens = await signIn(clientId, "openid email");
        expect(claims(tokens.access_token).scope.split(" ").sort()).toEqual(["email", "openid"]);

        await clientApi.updateClient(clientId, {allowedScopes: "openid"});

        const refused = await authorizeRedirect(clientId, "email");
        expect(refused.origin + refused.pathname).toEqual(REDIRECT_URI);
        expect(refused.searchParams.get("error")).toEqual("invalid_scope");
        expect(claims((await signIn(clientId, "openid email")).access_token).scope).toEqual("openid");

        const renewed = await refresh(clientId, tokens.refresh_token!);
        expect(renewed.status).toEqual(200);
        expect(claims(renewed.body.access_token).scope.split(" ").sort()).toEqual(["email", "openid"]);
    });

    it("does not add a new scope to a refresh token that was issued before (RFC 6749 §6)", async () => {
        const {clientId} = await createClient("Added Scope", {allowedScopes: "openid"});
        const tokens = await signIn(clientId, "openid");

        await clientApi.updateClient(clientId, {allowedScopes: "openid email"});

        const renewed = await refresh(clientId, tokens.refresh_token!);
        expect(renewed.status).toEqual(200);
        expect(claims(renewed.body.access_token).scope).toEqual("openid");
    });

    it("accepts a new resource when a refresh token that was issued before is renewed", async () => {
        const {clientId} = await createClient("Added Resource", {allowedScopes: "openid"});
        const tokens = await signIn(clientId, "openid");
        expect(claims(tokens.access_token).aud).not.toContain(RESOURCE);

        await clientApi.updateClient(clientId, {allowedResources: [RESOURCE]});

        const renewed = await refresh(clientId, tokens.refresh_token!, RESOURCE);
        expect(renewed.status).toEqual(200);
        expect(claims(renewed.body.access_token).aud).toContain(RESOURCE);
    });

    it.each([["an empty list", []], ["null", null]])(
        "refuses a removed resource at the next sign-in and renewal, after an update to %s", async (label, none) => {
            const {clientId} = await createClient(`Removed Resource ${label}`, {
                allowedScopes: "openid",
                allowedResources: [RESOURCE],
            });
            const tokens = await signIn(clientId, "openid", RESOURCE);
            expect(claims(tokens.access_token).aud).toContain(RESOURCE);

            const updated = await clientApi.updateClient(clientId, {allowedResources: none});
            expect(updated.allowedResources).toEqual(none);

            const refused = await authorizeRedirect(clientId, "openid", RESOURCE);
            expect(refused.searchParams.get("error")).toEqual("invalid_target");
            const renewed = await refresh(clientId, tokens.refresh_token!, RESOURCE);
            expect(renewed.status).toEqual(400);
            expect(renewed.body.error).toEqual("invalid_target");
        },
    );

    describe("refused values", () => {
        const INVALID: [string, Record<string, unknown>][] = [
            ["a scope with a character RFC 6749 §3.3 doesn't allow", {allowedScopes: "openid \"profile\""}],
            ["scopes that aren't text", {allowedScopes: ["openid"]}],
            ["a resource without a scheme", {allowedResources: ["api.example.com/v1"]}],
            ["a resource with a fragment", {allowedResources: ["https://api.example.com/v1#part"]}],
            ["a resource with a space", {allowedResources: ["https://api.example.com/v1 https://api.example.com/v2"]}],
            ["an empty resource", {allowedResources: [""]}],
            ["one bad resource among good ones", {allowedResources: [RESOURCE, "/relative"]}],
            ["resources that aren't a list", {allowedResources: RESOURCE}],
            ["resources as the text of a list", {allowedResources: JSON.stringify([RESOURCE])}],
        ];

        it.each(INVALID)("an update refuses %s and changes nothing", async (label, body) => {
            const {clientId} = await createClient(`Update ${label}`, {allowedScopes: "openid", allowedResources: [RESOURCE]});

            const response = await patchClient(clientId, {name: "Not Stored", ...body});
            expect(response.status).toEqual(400);
            expect(response.body.message).toContain(Object.keys(body)[0].replace(/s$/, ""));

            const fetched = await clientApi.getClient(clientId);
            expect(fetched.name).toEqual(`Update ${label}`);
            expect(fetched.allowedScopes).toEqual("openid");
            expect(fetched.allowedResources).toEqual([RESOURCE]);
        });

        it.each(INVALID)("creating a client refuses %s", async (label, body) => {
            const response = await app.getHttpServer()
                .post("/api/clients/create")
                .set("Authorization", `Bearer ${accessToken}`)
                .send({tenantId, name: `Create ${label}`, alias: generateAlias("create-refused"), ...body});
            expect(response.status).toEqual(400);
        });
    });
});

/**
 * Tests role names in addresses, and renaming a role.
 *
 * A role is created and deleted at /api/tenant/my/role/:name, so names with characters that mean something in an
 * address must reach the server encoded and be told apart.
 */
import {SharedTestFixture} from "../shared-test.fixture";
import {TokenFixture} from "../token.fixture";
import {HelperFixture} from "../helper.fixture";
import {TenantClient} from "../api-client/tenant-client";

describe('role names', () => {
    let app: SharedTestFixture;
    let admin: TenantClient;
    let adminToken: string;
    let tenantId: string;

    const suffix = Date.now();
    const domain = `role-names-${suffix}.test`;

    const role = (method: 'post' | 'delete', name: string) => app.getHttpServer()
        [method](`/api/tenant/my/role/${encodeURIComponent(name)}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .set('Accept', 'application/json');

    const patch = (roleId: string, body: any) => app.getHttpServer()
        .patch(`/api/role/${roleId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .set('Accept', 'application/json')
        .send(body);

    const roleNames = async () => (await admin.getTenantRoles(tenantId)).map((r: any) => r.name);

    beforeAll(async () => {
        app = new SharedTestFixture();
        const tokens = new TokenFixture(app);
        const superAdmin = await tokens.fetchAccessTokenFlow("admin@auth.server.com", "admin9000", "auth.server.com");
        const helper = new HelperFixture(app, superAdmin.accessToken);
        const {tenant} = await helper.createTenantWithAdmin("role-names", domain, "user62@example.com");
        tenantId = tenant.id;
        adminToken = (await tokens.fetchAccessTokenFlow("user62@example.com", "password62", domain)).accessToken;
        admin = new TenantClient(app, adminToken);
    });

    afterAll(async () => {
        await app.close();
    });

    it.each(["Ops#2", "Ops?2", "Ops/2", "Ops%2", "Ops 2", "Ops&2"])('should create and delete exactly "%s"', async (name) => {
        expect((await role('post', "Ops")).status).toBe(201);
        const created = await role('post', name);
        expect(created.status).toBe(201);
        expect(created.body.name).toEqual(name);

        expect((await role('delete', name)).status).toBe(200);
        expect(await roleNames()).toContain("Ops");
        expect(await roleNames()).not.toContain(name);

        expect((await role('delete', "Ops")).status).toBe(200);
    });

    it('should refuse a name that is taken', async () => {
        expect((await role('post', "Taken")).status).toBe(201);
        const again = await role('post', "Taken");
        expect(again.status).toBe(409);
        expect(again.body.message).toEqual('A role named "Taken" already exists');

        const other = await role('post', "Other");
        const renamed = await patch(other.body.id, {name: "Taken", description: ""});
        expect(renamed.status).toBe(409);
        expect(await roleNames()).toContain("Other");
    });

    it('should refuse names an address cannot carry', async () => {
        const created = await role('post', "Dots");
        for (const name of [".", "..", " "]) {
            expect((await patch(created.body.id, {name})).status).toBe(400);
        }
        expect((await role('post', " ")).status).toBe(400);
        expect(await roleNames()).toContain("Dots");
    });

    it('should rename a role without a description, and change and clear the description', async () => {
        const created = await role('post', "Plain");
        expect(created.body.description).toBeNull();

        const renamed = await patch(created.body.id, {name: "Renamed", description: ""});
        expect(renamed.status).toBe(200);
        expect(renamed.body.name).toEqual("Renamed");

        expect((await patch(created.body.id, {name: "Renamed", description: "Text"})).body.description).toEqual("Text");
        expect((await patch(created.body.id, {name: "Renamed", description: ""})).body.description).toEqual("");
        // Left out: unchanged
        await patch(created.body.id, {description: "Kept"});
        expect((await patch(created.body.id, {name: "Renamed 2"})).body.description).toEqual("Kept");
    });

    it('should keep the names of the built-in roles', async () => {
        const builtIn = (await admin.getTenantRoles(tenantId)).find((r: any) => r.name === "TENANT_ADMIN");
        expect((await patch(builtIn.id, {name: "BOSS"})).status).toBe(400);
        expect((await patch(builtIn.id, {name: "TENANT_ADMIN", description: "Runs the tenant"})).status).toBe(200);
        expect(await roleNames()).toContain("TENANT_ADMIN");
    });
});

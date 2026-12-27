/**
 * Tests a super admin deleting a tenant that is in use.
 *
 * Every test creates tenants of its own, and deletes them.
 *
 *   - a tenant that owns apps is kept, whole: the answer (409) names the apps that have to go first
 *   - groups, role assignments and subscriptions do not get in the way, and go with the tenant
 */
import {SharedTestFixture} from "../shared-test.fixture";
import {TokenFixture} from "../token.fixture";
import {TenantClient} from "../api-client/tenant-client";
import {AdminTenantClient} from "../api-client/admin-tenant-client";
import {AppClient} from "../api-client/app-client";
import {GroupClient} from "../api-client/group-client";

describe('deletion of a tenant in use', () => {
    // Invited by the first test
    const MEMBER = "member@tenant-deletion-test.local";

    let app: SharedTestFixture;
    let token: string;
    let tenants: TenantClient;
    let admin: AdminTenantClient;
    let apps: AppClient;
    let groups: GroupClient;

    beforeAll(async () => {
        app = new SharedTestFixture();
        token = (await new TokenFixture(app)
            .fetchAccessTokenFlow("admin@auth.server.com", "admin9000", "auth.server.com")).accessToken;
        tenants = new TenantClient(app, token);
        admin = new AdminTenantClient(app, token);
        apps = new AppClient(app, token);
        groups = new GroupClient(app, token);
    });

    afterAll(async () => {
        await app.close();
    });

    const names = (records: any[]) => records.map((record) => record.name).sort();

    /** A tenant with MEMBER as its viewer */
    async function createTenant(name: string): Promise<{ id: string; memberId: string }> {
        const {id} = await tenants.createTenant(name, `${name}.local`);
        await admin.addMembers(id, [MEMBER]);
        const memberId = (await admin.getTenantMembers(id)).find((member: any) => member.email === MEMBER).id;
        await admin.updateMemberRoles(id, memberId, ["TENANT_VIEWER"]);
        return {id, memberId};
    }

    const createApp = (tenantId: string, name: string, alias: string) =>
        apps.createApp(tenantId, name, "http://localhost:3000", alias, "An app", false);

    /** Deletes the tenant, and checks that neither the tenant nor its roles and groups are left */
    async function deleteWhole(tenantId: string) {
        const roles: any[] = await admin.getTenantRoles(tenantId);
        const tenantGroups: any[] = await admin.getTenantGroups(tenantId);
        await admin.deleteTenant(tenantId);

        await expect(admin.getTenant(tenantId)).rejects.toMatchObject({status: 404});
        // The API answers 404 for an unknown role, and 400 for an unknown group
        const status = async (path: string) =>
            (await app.getHttpServer().get(`/api/${path}`).set('Authorization', `Bearer ${token}`)).status;
        for (const {id} of roles) {
            expect(await status(`role/${id}`)).toEqual(404);
        }
        for (const {id} of tenantGroups) {
            expect(await status(`group/${id}`)).toEqual(400);
        }
    }

    it('refuses while the tenant owns apps, names them, and changes nothing', async () => {
        const {id, memberId} = await createTenant("deletion-owner");
        const second = await createApp(id, "Second App", "second");
        const first = await createApp(id, "First App", "first");

        await expect(admin.deleteTenant(id)).rejects.toMatchObject({
            status: 409,
            body: {message: "Cannot delete tenant with apps: First App, Second App. Delete them first"},
        });

        expect(names(await admin.getTenantRoles(id))).toEqual(["TENANT_ADMIN", "TENANT_VIEWER"]);
        expect(names(await admin.getMemberRoles(id, memberId))).toEqual(["TENANT_VIEWER"]);
        expect((await admin.getTenantMembers(id)).map((member: any) => member.email)).toContain(MEMBER);
        expect((await apps.getAppDetails(first.id)).name).toEqual("First App");

        await apps.deleteApp(first.id);
        await expect(admin.deleteTenant(id)).rejects.toMatchObject({
            status: 409,
            body: {message: "Cannot delete tenant with apps: Second App. Delete them first"},
        });

        await apps.deleteApp(second.id);
        await deleteWhole(id);
    });

    it('deletes a tenant whose group gives its users a role', async () => {
        const {id, memberId} = await createTenant("deletion-group");
        const group = await groups.createGroup("deletion-group-users", id);
        await groups.addRole(group.id, ["TENANT_ADMIN"]);
        await groups.addUser(group.id, [MEMBER]);
        expect(names(await admin.getMemberRoles(id, memberId))).toEqual(["TENANT_ADMIN", "TENANT_VIEWER"]);

        await deleteWhole(id);
    });

    it('deletes a subscriber, and leaves the app and its owner alone', async () => {
        const owner = await createTenant("deletion-app-owner");
        const subscriber = await createTenant("deletion-subscriber");
        const used = await createApp(owner.id, "Used App", "used");
        await apps.publishApp(used.id);
        await admin.subscribeToApp(subscriber.id, used.id);

        await deleteWhole(subscriber.id);
        expect(names(await admin.getTenantRoles(owner.id))).toEqual(["TENANT_ADMIN", "TENANT_VIEWER"]);
        expect(names(await admin.getMemberRoles(owner.id, owner.memberId))).toEqual(["TENANT_VIEWER"]);

        // The subscription is gone as well: it would keep the app from being deleted
        await apps.deleteApp(used.id);
        await deleteWhole(owner.id);
    });

    it('deletes a tenant whose role a member of another tenant still has', async () => {
        const owner = await createTenant("deletion-role-owner");
        const subscriber = await createTenant("deletion-role-user");
        const used = await createApp(owner.id, "Role App", "role");
        await apps.publishApp(used.id);
        const role = await admin.createRole(owner.id, "editor");
        const setApp = (appId: string | null) => app.getHttpServer().patch(`/api/role/${role.id}`)
            .set('Authorization', `Bearer ${token}`)
            .send({name: "editor", description: "", appId});
        expect((await setApp(used.id)).status).toEqual(200);
        await admin.subscribeToApp(subscriber.id, used.id);
        await admin.addMemberAppRoles(subscriber.id, subscriber.memberId, [`${used.alias}:editor`]);

        // Once the role is no longer the app's, unsubscribing does not take it from the member
        expect((await setApp("")).status).toEqual(200);
        await admin.unsubscribeFromApp(subscriber.id, used.id);
        await apps.deleteApp(used.id);

        await deleteWhole(owner.id);
        expect(names(await admin.getMemberRoles(subscriber.id, subscriber.memberId))).toEqual(["TENANT_VIEWER"]);
        await deleteWhole(subscriber.id);
    });
});

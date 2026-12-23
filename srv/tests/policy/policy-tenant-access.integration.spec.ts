/**
 * Tests who can read, change and delete a single policy.
 *
 * Tenants: tenant-screens-test.local (owns the policy) and member-roles-test.local (another tenant).
 *
 *   - the tenant's own admin reads, updates and deletes it
 *   - a viewer of the tenant reads it only
 *   - an admin of another tenant is refused, and the policy stays as it was
 */
import {SharedTestFixture} from "../shared-test.fixture";
import {TokenFixture} from "../token.fixture";
import {TenantClient} from "../api-client/tenant-client";
import {PolicyClient} from "../api-client/policy-client";
import {Action, Effect} from "../../src/casl/actions.enum";

describe('access to a single policy', () => {
    const DOMAIN = "tenant-screens-test.local";
    const OTHER_DOMAIN = "member-roles-test.local";
    // Seeded user, used by no other suite
    const VIEWER = "user64@example.com";
    const suffix = Date.now().toString(36);

    let app: SharedTestFixture;
    let admin: PolicyClient;
    let viewer: PolicyClient;
    let otherAdmin: PolicyClient;
    let roleId: string;
    let policyId: string;

    beforeAll(async () => {
        app = new SharedTestFixture();
        const tokens = new TokenFixture(app);

        const adminToken = (await tokens.fetchAccessTokenFlow(`admin@${DOMAIN}`, "admin9000", DOMAIN)).accessToken;
        admin = new PolicyClient(app, adminToken);
        const tenant = new TenantClient(app, adminToken);
        const tenantId = (await tenant.getTenantDetails()).id;
        roleId = (await tenant.createRole(tenantId, `policy-role-${suffix}`)).id;

        const added = await tenant.addMembers(tenantId, [VIEWER]);
        const viewerId = added.members.find((m: any) => m.email === VIEWER).id;
        await tenant.updateMemberRoles(tenantId, viewerId, ["TENANT_VIEWER"]);
        viewer = new PolicyClient(app, (await tokens.fetchAccessTokenFlow(VIEWER, "password64", DOMAIN)).accessToken);

        otherAdmin = new PolicyClient(app, (await tokens.fetchAccessTokenFlow(
            `admin@${OTHER_DOMAIN}`, "admin9000", OTHER_DOMAIN,
        )).accessToken);
    });

    afterAll(async () => {
        await app.close();
    });

    beforeEach(async () => {
        const policy = await admin.createAuthorization(roleId, Effect.ALLOW, Action.Read, "orders", {region: "eu"});
        policyId = policy.id;
    });

    const expectUnchanged = async () => {
        const policies = await admin.getRoleAuthorizations(roleId);
        expect(policies.find((p: any) => p.id === policyId)).toMatchObject({
            effect: Effect.ALLOW, action: Action.Read, subject: "orders", conditions: {region: "eu"},
        });
    };

    it('should let the admin of the tenant read, update and delete it', async () => {
        expect(await admin.getAuthorization(policyId)).toMatchObject({id: policyId, subject: "orders"});

        await admin.updateAuthorization(policyId, {effect: Effect.DENY, action: Action.Update, subject: "invoices"});
        expect(await admin.getAuthorization(policyId)).toMatchObject({
            effect: Effect.DENY, action: Action.Update, subject: "invoices", conditions: {region: "eu"},
        });

        await admin.deleteAuthorization(policyId);
        await expect(admin.getAuthorization(policyId)).rejects.toMatchObject({status: 404});
        expect((await admin.getRoleAuthorizations(roleId)).map((p: any) => p.id)).not.toContain(policyId);
    });

    it('should let a viewer of the tenant read it only', async () => {
        expect(await viewer.getAuthorization(policyId)).toMatchObject({id: policyId, subject: "orders"});
        await expect(viewer.updateAuthorization(policyId, {subject: "invoices"})).rejects.toMatchObject({status: 403});
        await expect(viewer.deleteAuthorization(policyId)).rejects.toMatchObject({status: 403});
        await expectUnchanged();
    });

    it('should refuse the admin of another tenant', async () => {
        await expect(otherAdmin.getAuthorization(policyId)).rejects.toMatchObject({status: 403});
        await expect(otherAdmin.updateAuthorization(policyId, {subject: "invoices"})).rejects.toMatchObject({status: 403});
        await expect(otherAdmin.deleteAuthorization(policyId)).rejects.toMatchObject({status: 403});
        await expectUnchanged();
    });
});

/**
 * Tests a tenant admin managing the roles and groups of the tenant's other members.
 *
 * Tenants: member-roles-test.local (the one being managed) and tenant-screens-test.local (a second tenant,
 * whose users and groups must stay out of reach).
 *
 *   - a TENANT_ADMIN reads and changes the roles and groups of any member of the tenant
 *   - a user who is not a member is answered with 404, whether or not the account exists
 *   - a TENANT_VIEWER reads members but changes nothing
 *   - nobody but a super admin gives or takes SUPER_ADMIN
 */
import {randomUUID} from "crypto";
import {SharedTestFixture} from "../shared-test.fixture";
import {TokenFixture} from "../token.fixture";
import {TenantClient} from "../api-client/tenant-client";
import {GroupClient} from "../api-client/group-client";

describe('member roles and groups managed by a tenant admin', () => {
    const DOMAIN = "member-roles-test.local";
    const OTHER_DOMAIN = "tenant-screens-test.local";
    const MEMBER = "role-member@member-roles-test.local";
    // Seeded user, used by no other suite
    const VIEWER = "user61@example.com";
    const VIEWER_PASSWORD = "password61";
    const OTHER_ADMIN = `admin@${OTHER_DOMAIN}`;

    let app: SharedTestFixture;
    let tokens: TokenFixture;
    let adminToken: string;
    let admin: TenantClient;
    let adminGroups: GroupClient;
    let otherAdmin: TenantClient;
    let otherGroups: GroupClient;
    let tenantId: string;
    let otherTenantId: string;
    let memberId: string;
    let viewerId: string;
    let otherAdminId: string;

    const names = (roles: any[]) => roles.map((role) => role.name).sort();

    function send(token: string, method: 'get' | 'put' | 'post' | 'delete', path: string, body?: any) {
        const request = app.getHttpServer()[method](path)
            .set('Authorization', `Bearer ${token}`)
            .set('Accept', 'application/json');
        return body ? request.send(body) : request;
    }

    beforeAll(async () => {
        app = new SharedTestFixture();
        tokens = new TokenFixture(app);

        adminToken = (await tokens.fetchAccessTokenFlow(`admin@${DOMAIN}`, "admin9000", DOMAIN)).accessToken;
        admin = new TenantClient(app, adminToken);
        adminGroups = new GroupClient(app, adminToken);
        tenantId = (await admin.getTenantDetails()).id;

        const otherToken = (await tokens.fetchAccessTokenFlow(OTHER_ADMIN, "admin9000", OTHER_DOMAIN)).accessToken;
        otherAdmin = new TenantClient(app, otherToken);
        otherGroups = new GroupClient(app, otherToken);
        otherTenantId = (await otherAdmin.getTenantDetails()).id;
        otherAdminId = (await otherAdmin.getTenantMembers(otherTenantId))
            .find((m: any) => m.email === OTHER_ADMIN).id;

        const added = await admin.addMembers(tenantId, [MEMBER, VIEWER]);
        memberId = added.members.find((m: any) => m.email === MEMBER).id;
        viewerId = added.members.find((m: any) => m.email === VIEWER).id;

        for (const role of ["MR_EDITOR", "MR_REVIEWER", "MR_GROUP_ROLE"]) {
            await admin.createRole(tenantId, role);
        }
    });

    afterAll(async () => {
        await app.close();
    });

    describe('roles of another member', () => {
        it('should return the name, email and roles of the member', async () => {
            const member = await admin.getMember(tenantId, memberId);
            expect(member).toMatchObject({tenantId, userId: memberId, email: MEMBER, name: MEMBER, roles: []});
            expect(member).not.toHaveProperty('password');
            expect(await admin.getMemberRoles(tenantId, memberId)).toEqual([]);
        });

        it('should add a role', async () => {
            const response = await send(adminToken, 'post', `/api/tenant/my/member/${memberId}/roles/add`,
                {roles: ["MR_EDITOR"]});
            expect(response.status).toBe(201);
            expect(names(response.body)).toEqual(["MR_EDITOR"]);
        });

        it('should replace the roles', async () => {
            await admin.updateMemberRoles(tenantId, memberId, ["MR_REVIEWER"]);
            expect(names(await admin.getMemberRoles(tenantId, memberId))).toEqual(["MR_REVIEWER"]);
        });

        it('should remove a role', async () => {
            const response = await send(adminToken, 'delete', `/api/tenant/my/member/${memberId}/roles/remove`,
                {roles: ["MR_REVIEWER"]});
            expect(response.status).toBe(200);
            expect(response.body).toEqual([]);
        });
    });

    describe('groups', () => {
        let group: any;

        beforeAll(async () => {
            group = await adminGroups.createGroup("MR Group", tenantId);
            await adminGroups.addRole(group.id, ["MR_GROUP_ROLE"]);
        });

        it('should add another member, who gets the roles of the group', async () => {
            const response = await adminGroups.addUser(group.id, [MEMBER]);
            expect(response.users.map((u: any) => u.email)).toEqual([MEMBER]);
            expect(names(await admin.getMemberRoles(tenantId, memberId))).toEqual(["MR_GROUP_ROLE"]);
        });

        it('should show the group with its members', async () => {
            const response = await adminGroups.getGroup(group.id);
            expect(response.users.map((u: any) => u.email)).toEqual([MEMBER]);
            expect(response.users[0]).not.toHaveProperty('password');
        });

        it('should explain that a role from a group is not removed from the member directly', async () => {
            const response = await send(adminToken, 'delete', `/api/tenant/my/member/${memberId}/roles/remove`,
                {roles: ["MR_GROUP_ROLE"]});
            expect(response.status).toBe(400);
            expect(response.body.message).toContain("group");
            expect(names(await admin.getMemberRoles(tenantId, memberId))).toEqual(["MR_GROUP_ROLE"]);
        });

        it('should remove another member, who loses the roles of the group', async () => {
            await adminGroups.removeUser(group.id, [MEMBER]);
            expect((await adminGroups.getGroup(group.id)).users).toEqual([]);
            expect(await admin.getMemberRoles(tenantId, memberId)).toEqual([]);
        });

        it('should refuse someone who is not a member, and then add nobody', async () => {
            const response = await send(adminToken, 'post', `/api/group/${group.id}/add-users`,
                {users: [MEMBER, OTHER_ADMIN]});
            expect(response.status).toBe(404);
            expect((await adminGroups.getGroup(group.id)).users).toEqual([]);
        });

        it('should answer the same for an account of another tenant and for no account', async () => {
            for (const action of ["add-users", "remove-users"]) {
                const [other, unknown] = await Promise.all([OTHER_ADMIN, "nobody@member-roles-test.local"]
                    .map((email) => send(adminToken, 'post', `/api/group/${group.id}/${action}`, {users: [email]})));
                expect(other.status).toEqual(unknown.status);
                expect(other.body.message?.replace(OTHER_ADMIN, ""))
                    .toEqual(unknown.body.message?.replace("nobody@member-roles-test.local", ""));
            }
        });

        it('should not reach a group of another tenant', async () => {
            const otherGroup = await otherGroups.createGroup("MR Other Group", otherTenantId);
            for (const [method, path, body] of [
                ['get', `/api/group/${otherGroup.id}`, undefined],
                ['post', `/api/group/${otherGroup.id}/add-users`, {users: [MEMBER]}],
                ['post', `/api/group/${otherGroup.id}/remove-users`, {users: [OTHER_ADMIN]}],
                ['delete', `/api/group/${otherGroup.id}/delete`, undefined],
            ] as const) {
                expect((await send(adminToken, method, path, body)).status).toBe(403);
            }
            expect((await otherGroups.getGroup(otherGroup.id)).users).toEqual([]);
        });
    });

    it('should leave the SUPER_ADMIN role to super admins', async () => {
        await admin.createRole(tenantId, "SUPER_ADMIN");
        const adminId = (await admin.getTenantMembers(tenantId)).find((m: any) => m.email === `admin@${DOMAIN}`).id;

        for (const userId of [memberId, adminId]) {
            const before = names(await admin.getMemberRoles(tenantId, userId));
            for (const [method, path] of [['post', '/roles/add'], ['put', '/roles'], ['delete', '/roles/remove']] as const) {
                const response = await send(adminToken, method, `/api/tenant/my/member/${userId}${path}`,
                    {roles: [...before, "SUPER_ADMIN"]});
                expect(response.status).toBe(403);
            }
            expect(names(await admin.getMemberRoles(tenantId, userId))).toEqual(before);
        }

        const group = await adminGroups.createGroup("MR Super Group", tenantId);
        const response = await send(adminToken, 'post', `/api/group/${group.id}/add-roles`, {roles: ["SUPER_ADMIN"]});
        expect(response.status).toBe(403);
        expect((await adminGroups.getGroup(group.id)).roles).toEqual([]);
    });

    describe('users of another tenant', () => {
        it('should not be read or changed', async () => {
            const before = await otherAdmin.getMemberRoles(otherTenantId, otherAdminId);
            expect(names(before)).toEqual(["TENANT_ADMIN"]);

            for (const userId of [otherAdminId, randomUUID()]) {
                for (const [method, path, body] of [
                    ['get', '', undefined],
                    ['get', '/roles', undefined],
                    ['put', '/roles', {roles: ["TENANT_VIEWER"]}],
                    ['post', '/roles/add', {roles: ["TENANT_VIEWER"]}],
                    ['delete', '/roles/remove', {roles: ["TENANT_ADMIN"]}],
                ] as const) {
                    const response = await send(adminToken, method, `/api/tenant/my/member/${userId}${path}`, body);
                    expect(response.status).toBe(404);
                    // Same answer whether or not the account exists
                    expect(response.body.message).toEqual("user is not a member of this tenant");
                }
            }

            expect(await otherAdmin.getMemberRoles(otherTenantId, otherAdminId)).toEqual(before);
            expect((await admin.getTenantMembers(tenantId)).map((m: any) => m.email)).not.toContain(OTHER_ADMIN);
        });
    });

    describe('a tenant viewer', () => {
        let viewerToken: string;
        let group: any;

        beforeAll(async () => {
            await admin.updateMemberRoles(tenantId, viewerId, ["TENANT_VIEWER"]);
            viewerToken = (await tokens.fetchAccessTokenFlow(VIEWER, VIEWER_PASSWORD, DOMAIN)).accessToken;
            group = await adminGroups.createGroup("MR Viewer Group", tenantId);
        });

        it('should read the roles of another member and the group', async () => {
            const viewer = new TenantClient(app, viewerToken);
            expect((await viewer.getMember(tenantId, memberId)).email).toEqual(MEMBER);
            expect(await viewer.getMemberRoles(tenantId, memberId)).toEqual([]);
            expect((await new GroupClient(app, viewerToken).getGroup(group.id)).group.name).toEqual("MR Viewer Group");
        });

        it('should not change roles or groups, not even its own', async () => {
            for (const userId of [memberId, viewerId]) {
                for (const [method, path] of [
                    ['put', '/roles'],
                    ['post', '/roles/add'],
                    ['delete', '/roles/remove'],
                ] as const) {
                    const response = await send(viewerToken, method, `/api/tenant/my/member/${userId}${path}`,
                        {roles: ["TENANT_ADMIN"]});
                    expect(response.status).toBe(403);
                }
            }
            for (const [action, body] of [
                ['add-users', {users: [VIEWER]}],
                ['remove-users', {users: [MEMBER]}],
                ['add-roles', {roles: ["TENANT_ADMIN"]}],
                ['remove-roles', {roles: ["TENANT_ADMIN"]}],
            ] as const) {
                expect((await send(viewerToken, 'post', `/api/group/${group.id}/${action}`, body)).status).toBe(403);
            }
            expect(names(await admin.getMemberRoles(tenantId, viewerId))).toEqual(["TENANT_VIEWER"]);
            expect(await admin.getMemberRoles(tenantId, memberId)).toEqual([]);
        });
    });

    it('should remove a member who has a role and is in a group', async () => {
        const group = await adminGroups.createGroup("MR Leaving Group", tenantId);
        await adminGroups.addRole(group.id, ["MR_GROUP_ROLE"]);
        await adminGroups.addUser(group.id, [MEMBER]);
        await admin.updateMemberRoles(tenantId, memberId, ["MR_EDITOR", "MR_GROUP_ROLE"]);

        const tenant = await admin.removeMembers(tenantId, [MEMBER]);
        expect(tenant.members.map((m: any) => m.email)).not.toContain(MEMBER);
        expect((await adminGroups.getGroup(group.id)).users).toEqual([]);

        // Nothing is left over when the same person joins again
        await admin.addMembers(tenantId, [MEMBER]);
        expect(await admin.getMemberRoles(tenantId, memberId)).toEqual([]);
    });
});

import {
    Body,
    ClassSerializerInterceptor,
    Controller,
    Delete,
    ForbiddenException,
    Get,
    Header,
    HttpCode,
    Inject,
    NotFoundException,
    Param,
    ParseUUIDPipe,
    Patch,
    Post,
    Put,
    ServiceUnavailableException,
    UseGuards,
    UseInterceptors,
} from "@nestjs/common";
import {JwtAuthGuard} from "../auth/jwt-auth.guard";
import {SuperAdminGuard} from "../auth/super-admin.guard";
import {CurrentPermission, CurrentUser, Permission} from "../auth/auth.decorator";
import {TenantService} from "../services/tenant.service";
import {UsersService} from "../services/users.service";
import {RoleService} from "../services/role.service";
import {MemberInvitationService, MembersAdded} from "../services/member-invitation.service";
import {SecurityService} from "../casl/security.service";
import {GroupService} from "../services/group.service";
import {ClientService} from "../services/client.service";
import {AppService} from "../services/app.service";
import {SubscriptionService} from "../services/subscription.service";
import {ValidationPipe} from "../validation/validation.pipe";
import {ValidationSchema} from "../validation/validation.schema";
import {Tenant} from "../entity/tenant.entity";
import {User} from "../entity/user.entity";
import {Role} from "../entity/role.entity";
import {InjectRepository} from "@nestjs/typeorm";
import {Repository} from "typeorm";
import {SIGNING_KEY_PROVIDER, SigningKeyProvider} from "../core/token-abstraction";
import {TenantKey} from "../entity/tenant-key.entity";
import {Environment} from "../config/environment.service";
import {AddMembersSchema, MemberOperationSchema, RotateTenantKeysSchema, UpdateTenantSchema} from "../dto/tenant.dto";
import {SigningAlgorithm} from "../core/signing-algorithms";

/**
 * Admin routes that explicitly accept :tenantId because super admins
 * need to operate on arbitrary tenants. The SuperAdminGuard ensures
 * only super admins can reach these routes.
 */
@Controller("api/admin/tenant")
@UseInterceptors(ClassSerializerInterceptor)
@UseGuards(JwtAuthGuard, SuperAdminGuard)
export class AdminTenantController {

    constructor(
        private readonly tenantService: TenantService,
        private readonly usersService: UsersService,
        private readonly roleService: RoleService,
        private readonly securityService: SecurityService,
        private readonly invitationService: MemberInvitationService,
        private readonly groupService: GroupService,
        private readonly clientService: ClientService,
        private readonly appService: AppService,
        private readonly subscriptionService: SubscriptionService,
        @InjectRepository(User) private usersRepository: Repository<User>,
        @InjectRepository(TenantKey) private tenantKeyRepository: Repository<TenantKey>,
        @Inject(SIGNING_KEY_PROVIDER)
        private readonly signingKeyProvider: SigningKeyProvider,
    ) {
    }

    // ─── Tenant operations ───

    @Get("")
    async getAllTenants(@CurrentPermission() permission: Permission): Promise<any[]> {
        const tenants = await this.tenantService.getAllTenants(permission);

        const counts = await this.tenantKeyRepository
            .createQueryBuilder('tk')
            .select('tk.tenant_id', 'tenantId')
            .addSelect('COUNT(*)', 'activeKeyCount')
            .where('tk.deactivated_at IS NULL')
            .groupBy('tk.tenant_id')
            .getRawMany();

        const countMap = new Map(counts.map(c => [c.tenantId, Number(c.activeKeyCount)]));

        for (const tenant of tenants) {
            (tenant as any).activeKeyCount = countMap.get(tenant.id) ?? 0;
        }

        return tenants;
    }

    @Get("/:tenantId")
    async getTenant(
        @CurrentPermission() permission: Permission,
        @Param("tenantId", ParseUUIDPipe) tenantId: string,
    ): Promise<Tenant> {
        return this.tenantService.findById(permission, tenantId);
    }

    @Patch("/:tenantId")
    async updateTenant(
        @CurrentPermission() permission: Permission,
        @Param("tenantId", ParseUUIDPipe) tenantId: string,
        @Body(new ValidationPipe(UpdateTenantSchema))
        body: { name?: string; allowSignUp?: boolean },
    ): Promise<Tenant> {
        return this.tenantService.updateTenant(permission, tenantId, body);
    }

    @Delete("/:tenantId")
    async deleteTenant(
        @CurrentPermission() permission: Permission,
        @Param("tenantId", ParseUUIDPipe) tenantId: string,
    ): Promise<Tenant> {
        return this.tenantService.deleteTenant(permission, tenantId);
    }

    @Put("/:tenantId/keys")
    async rotateTenantKeys(
        @CurrentPermission() permission: Permission,
        @Param("tenantId", ParseUUIDPipe) tenantId: string,
        @Body(new ValidationPipe(RotateTenantKeysSchema))
        body: { algorithm?: SigningAlgorithm } = {},
    ): Promise<Tenant> {
        return this.tenantService.updateKeys(permission, tenantId, body?.algorithm);
    }

    @Get("/:tenantId/keys")
    async getTenantKeys(
        @CurrentPermission() permission: Permission,
        @Param("tenantId", ParseUUIDPipe) tenantId: string,
    ): Promise<{ keys: any[]; maxActiveKeys: number; tokenExpirationSeconds: number }> {
        await this.tenantService.findById(permission, tenantId);

        const keys = await this.tenantKeyRepository.find({
            where: {tenantId},
            select: ['id', 'keyVersion', 'kid', 'algorithm', 'isCurrent', 'createdAt', 'supersededAt', 'deactivatedAt'],
            order: {keyVersion: 'DESC'},
        });

        const maxActiveKeys = Number(Environment.get('JWKS_MAX_ACTIVE_KEYS_PER_TENANT', 3));
        const tokenExpirationSeconds = Number(Environment.get('TOKEN_EXPIRATION_TIME_IN_SECONDS', 3600));

        return {keys, maxActiveKeys, tokenExpirationSeconds};
    }

    @Get("/:tenantId/credentials")
    @Header('Cache-Control', 'no-store')
    async getTenantCredentials(
        @CurrentPermission() permission: Permission,
        @Param("tenantId", ParseUUIDPipe) tenantId: string,
    ): Promise<any> {
        let tenant = await this.tenantService.findById(permission, tenantId);
        const publicKey = await this.signingKeyProvider.getPublicKey(tenant.id);
        const defaultClient = await this.clientService.findByAlias(tenant.domain);
        return {
            id: tenant.id,
            clientId: defaultClient.clientId,
            publicKey,
        };
    }

    // ─── Member operations ───

    @Get("/:tenantId/members")
    async getTenantMembers(
        @CurrentPermission() permission: Permission,
        @Param("tenantId", ParseUUIDPipe) tenantId: string,
    ): Promise<User[]> {
        let tenant = await this.tenantService.findById(permission, tenantId);
        const members: User[] = await this.usersRepository.find({
            where: {tenants: {id: tenant.id}},
        });
        for (const member of members) {
            member.roles = await this.roleService.getMemberRoles(permission, tenant, member);
        }
        return members;
    }

    @Get("/:tenantId/member/:userId")
    async getMember(
        @CurrentPermission() permission: Permission,
        @Param("tenantId", ParseUUIDPipe) tenantId: string,
        @Param("userId") userId: string,
    ): Promise<any> {
        const user = await this.usersService.findById(permission, userId);
        const tenant = await this.tenantService.findById(permission, tenantId);
        let roles = await this.tenantService.getMemberRoles(permission, tenantId, user);
        return {tenantId: tenant.id, userId: user.id, email: user.email, name: user.name, roles};
    }

    @Get("/:tenantId/member/:userId/roles")
    async getMemberRoles(
        @CurrentPermission() permission: Permission,
        @Param("tenantId", ParseUUIDPipe) tenantId: string,
        @Param("userId") userId: string,
    ): Promise<any> {
        const user = await this.usersService.findById(permission, userId);
        await this.tenantService.findById(permission, tenantId);
        let roles = await this.tenantService.getMemberRoles(permission, tenantId, user);
        return {roles};
    }

    @Put("/:tenantId/member/:userId/roles")
    async setMemberRoles(
        @CurrentPermission() permission: Permission,
        @Param("tenantId", ParseUUIDPipe) tenantId: string,
        @Param("userId") userId: string,
        @Body(new ValidationPipe(ValidationSchema.OperatingRoleSchema))
        body: { roles: string[] },
    ): Promise<Role[]> {
        const user = await this.usersService.findById(permission, userId);
        await this.tenantService.findById(permission, tenantId);
        return this.tenantService.updateRolesOfMember(permission, body.roles, tenantId, user);
    }

    @Post("/:tenantId/members/add")
    async addMembers(
        @CurrentPermission() permission: Permission,
        @Param("tenantId", ParseUUIDPipe) tenantId: string,
        @Body(new ValidationPipe(AddMembersSchema))
        body: { emails: string[]; roles?: string[] },
    ): Promise<MembersAdded> {
        return this.invitationService.addMembers(permission, tenantId, body.emails, body.roles);
    }

    @Post("/:tenantId/member/:userId/send-invitation")
    @HttpCode(204)
    async sendInvitationAgain(
        @CurrentPermission() permission: Permission,
        @Param("tenantId", ParseUUIDPipe) tenantId: string,
        @Param("userId", ParseUUIDPipe) userId: string,
    ): Promise<void> {
        if (!(await this.invitationService.sendAgain(permission, tenantId, userId))) {
            throw new ServiceUnavailableException("The email could not be sent. Try again later.");
        }
    }

    @Delete("/:tenantId/members/delete")
    async removeMembers(
        @CurrentPermission() permission: Permission,
        @CurrentUser() currentUser: User,
        @Param("tenantId", ParseUUIDPipe) tenantId: string,
        @Body(new ValidationPipe(MemberOperationSchema))
        body: { emails: string[] },
    ): Promise<Tenant> {
        await this.tenantService.findById(permission, tenantId);
        for (const email of body.emails) {
            if (currentUser.email === email) {
                throw new ForbiddenException("cannot remove self");
            }
            const user = await this.usersService.findByEmail(permission, email);
            await this.tenantService.removeMember(permission, tenantId, user);
        }
        return this.tenantService.findById(permission, tenantId);
    }

    // ─── Role operations ───

    @Get("/:tenantId/roles")
    async getTenantRoles(
        @CurrentPermission() permission: Permission,
        @Param("tenantId", ParseUUIDPipe) tenantId: string,
    ): Promise<Role[]> {
        const tenant = await this.tenantService.findById(permission, tenantId);
        return this.tenantService.getTenantRoles(permission, tenant);
    }

    @Post("/:tenantId/role/:name")
    async createRole(
        @CurrentPermission() permission: Permission,
        @Param("tenantId", ParseUUIDPipe) tenantId: string,
        @Param("name") name: string,
    ): Promise<Role> {
        let tenant = await this.tenantService.findById(permission, tenantId);
        return this.roleService.create(permission, name, tenant);
    }

    @Delete("/:tenantId/role/:name")
    async deleteRole(
        @CurrentPermission() permission: Permission,
        @Param("tenantId", ParseUUIDPipe) tenantId: string,
        @Param("name") name: string,
    ): Promise<Role> {
        let tenant = await this.tenantService.findById(permission, tenantId);
        let role = await this.roleService.findByNameAndTenant(permission, name, tenant);
        return this.roleService.deleteById(permission, role.id);
    }

    // ─── Group operations ───

    @Get("/:tenantId/groups")
    async getTenantGroups(
        @CurrentPermission() permission: Permission,
        @Param("tenantId", ParseUUIDPipe) tenantId: string,
    ): Promise<any> {
        let tenant = await this.tenantService.findById(permission, tenantId);
        return this.groupService.findByTenantId(permission, tenant.id);
    }

    // ─── Client operations ───

    @Get("/:tenantId/clients")
    async getTenantClients(
        @Param("tenantId", ParseUUIDPipe) tenantId: string,
    ) {
        return this.clientService.findByTenantId(tenantId);
    }

    // ─── App operations ───

    @Get("/:tenantId/apps/created")
    async getAppsCreatedByTenant(
        @Param("tenantId", ParseUUIDPipe) tenantId: string,
    ) {
        return this.appService.findByTenantId(tenantId);
    }

    @Get("/:tenantId/apps/subscriptions")
    async getTenantSubscriptions(
        @Param("tenantId", ParseUUIDPipe) tenantId: string,
    ) {
        return this.subscriptionService.findByTenantId(tenantId);
    }

    @Post("/:tenantId/apps/:appId/subscribe")
    async subscribeToApp(
        @CurrentPermission() permission: Permission,
        @Param("tenantId", ParseUUIDPipe) tenantId: string,
        @Param("appId", ParseUUIDPipe) appId: string,
    ) {
        const tenant = await this.tenantService.findById(permission, tenantId);
        const app = await this.appService.getAppById(appId);
        await this.subscriptionService.subscribeApp(tenant, app);
        return {status: "success"};
    }

    @Post("/:tenantId/apps/:appId/unsubscribe")
    async unsubscribeFromApp(
        @CurrentPermission() permission: Permission,
        @Param("tenantId", ParseUUIDPipe) tenantId: string,
        @Param("appId", ParseUUIDPipe) appId: string,
    ) {
        const tenant = await this.tenantService.findById(permission, tenantId);
        const app = await this.appService.getAppById(appId);
        await this.subscriptionService.forceUnsubscribe(tenant, app);
        return {status: "success"};
    }

    @Delete("/:tenantId/apps/:appId")
    async deleteApp(
        @CurrentPermission() permission: Permission,
        @Param("tenantId", ParseUUIDPipe) tenantId: string,
        @Param("appId", ParseUUIDPipe) appId: string,
    ) {
        await this.appService.deleteAppAndSubscriptions(permission, tenantId, appId);
        return {status: "success"};
    }

    // ─── App-owned role endpoints ───

    @Get("/:tenantId/member/:userId/app-roles")
    async getMemberAppRoles(
        @CurrentPermission() permission: Permission,
        @Param("tenantId", ParseUUIDPipe) tenantId: string,
        @Param("userId") userId: string,
    ): Promise<any> {
        return this.roleService.getAppOwnedRolesForMember(permission, tenantId, userId);
    }

    @Post("/:tenantId/member/:userId/app-roles/add")
    async addMemberAppRoles(
        @CurrentPermission() permission: Permission,
        @Param("tenantId", ParseUUIDPipe) tenantId: string,
        @Param("userId") userId: string,
        @Body(new ValidationPipe(ValidationSchema.AppRoleOperationSchema))
        body: { roleNames: string[] },
    ): Promise<void> {
        const adminPermission = this.securityService.createPermissionForMemberManagement(tenantId);
        const user = await this.usersService.findById(adminPermission, userId);
        if (!(await this.tenantService.isMember(permission, tenantId, user))) {
            throw new NotFoundException("user is not a member of this tenant");
        }
        return this.roleService.addAppOwnedRoles(permission, userId, tenantId, body.roleNames);
    }

    @Delete("/:tenantId/member/:userId/app-roles/remove")
    async removeMemberAppRoles(
        @CurrentPermission() permission: Permission,
        @Param("tenantId", ParseUUIDPipe) tenantId: string,
        @Param("userId") userId: string,
        @Body(new ValidationPipe(ValidationSchema.AppRoleOperationSchema))
        body: { roleNames: string[] },
    ): Promise<void> {
        const adminPermission = this.securityService.createPermissionForMemberManagement(tenantId);
        const user = await this.usersService.findById(adminPermission, userId);
        if (!(await this.tenantService.isMember(permission, tenantId, user))) {
            throw new NotFoundException("user is not a member of this tenant");
        }
        return this.roleService.removeAppOwnedRoles(permission, userId, tenantId, body.roleNames);
    }

    @Get("/:tenantId/app-roles/available")
    async getTenantAvailableAppRoles(
        @CurrentPermission() permission: Permission,
        @Param("tenantId", ParseUUIDPipe) tenantId: string,
    ): Promise<any> {
        return this.roleService.getAvailableAppOwnedRoles(permission, tenantId);
    }
}

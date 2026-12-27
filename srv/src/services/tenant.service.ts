import {
    BadRequestException,
    ConflictException,
    ForbiddenException,
    Injectable,
    Logger,
    NotFoundException,
    OnModuleInit
} from "@nestjs/common";
import {Environment} from "../config/environment.service";
import {UsersService} from "./users.service";
import {InjectRepository} from "@nestjs/typeorm";
import {In, Not, Repository} from "typeorm";
import {Tenant} from "../entity/tenant.entity";
import {User} from "../entity/user.entity";
import {Role} from "../entity/role.entity";
import {RoleService} from "./role.service";
import {RoleEnum} from "../entity/roleEnum";
import {TenantMember} from "../entity/tenant.members.entity";
import {Permission} from "../auth/auth.decorator";
import {Action} from "../casl/actions.enum";
import {SubjectEnum} from "../entity/subjectEnum";
import {
    DEPRECATED_SIGNING_ALGORITHMS,
    idTokenSigningAlgorithmsForTenant,
    resolveConfiguredSigningAlgorithm,
    SigningAlgorithm,
} from "../core/signing-algorithms";
import {KeyManagementService} from "./key-management.service";
import {Client} from "../entity/client.entity";
import {CLI_CLIENT, CLI_CLIENT_ALIAS} from "../core/cli-client";
import {UserRole} from "../entity/user.roles.entity";
import {GroupUser} from "../entity/group.users.entity";
import {Group} from "../entity/group.entity";
import {App} from "../entity/app.entity";
import {randomUUID} from "crypto";

@Injectable()
export class TenantService implements OnModuleInit {
    /**
     * Tenants younger than this are not completed by
     * completeTenantsWithoutSigningKeys: another instance may still be
     * provisioning them. Generous, to absorb clock skew between the app and
     * the database, which sets created_at.
     */
    static readonly INCOMPLETE_TENANT_GRACE_PERIOD_MS = 10 * 60 * 1000;

    private readonly logger = new Logger(TenantService.name);

    constructor(
        private readonly configService: Environment,
        private readonly usersService: UsersService,
        private readonly roleService: RoleService,
        private readonly keyManagementService: KeyManagementService,
        @InjectRepository(Tenant) private tenantRepository: Repository<Tenant>,
        @InjectRepository(TenantMember)
        private tenantMemberRepository: Repository<TenantMember>,
        @InjectRepository(User) private userRepository: Repository<User>,
        @InjectRepository(Client) private clientRepository: Repository<Client>,
        @InjectRepository(UserRole)
        private userRoleRepository: Repository<UserRole>,
        @InjectRepository(GroupUser)
        private groupUserRepository: Repository<GroupUser>,
        @InjectRepository(Group) private groupRepository: Repository<Group>,
        @InjectRepository(App) private appRepository: Repository<App>,
    ) {
    }

    async onModuleInit() {
    }

    /**
     * Create a tenant (see provision) owned by `owner`, who becomes its first
     * member and TENANT_ADMIN.
     */
    async create(
        permission: Permission,
        name: string,
        domain: string,
        owner: User,
    ): Promise<Tenant> {
        const tenant = await this.provision(permission, name, domain);

        await this.addMember(permission, tenant.id, owner);
        await this.updateRolesOfMember(
            permission,
            [RoleEnum.TENANT_ADMIN],
            tenant.id,
            owner,
        );

        return tenant;
    }

    /**
     * Create a tenant (see provision) with no members, for app onboarding
     * without a user. Members join later through onboarding or an admin.
     */
    async createWithoutOwner(
        permission: Permission,
        name: string,
        domain: string,
    ): Promise<Tenant> {
        return this.provision(permission, name, domain);
    }

    /**
     * Complete tenants that never got the rest of provision.
     *
     * App onboarding without a user used to save only the tenant row: no
     * signing keys, default client or default roles. Such a tenant cannot
     * issue tokens ("No current key found"), publishes an empty JWKS and has
     * no discovery document. It is recognised by having no current signing
     * key, which no provisioned tenant is ever without (rotation replaces
     * keys, nothing removes them).
     *
     * Idempotent: each step is skipped when already done, and the unique
     * constraints on clients.alias, (roles.tenant_id, roles.name) and
     * (tenant_keys.tenant_id, key_version) stop another instance running this
     * at the same time from duplicating a step. The keys come last, so a tenant
     * interrupted half-way still has no current key and is completed on the
     * next run. They are for the tenant's stored algorithm
     * (tenants.signing_algorithm), so its primary key matches what it stores. Tenants created within the grace period are left alone: their
     * provision may still be running on another instance.
     *
     * @returns the tenants that were completed
     */
    async completeTenantsWithoutSigningKeys(permission: Permission): Promise<Tenant[]> {
        permission.isAuthorized(
            Action.Create,
            SubjectEnum.TENANT,
        );

        const createdBefore = new Date(Date.now() - TenantService.INCOMPLETE_TENANT_GRACE_PERIOD_MS);
        const tenants = await this.tenantRepository
            .createQueryBuilder("tenant")
            .where("tenant.createdAt < :createdBefore", {createdBefore})
            .andWhere(
                "NOT EXISTS (SELECT 1 FROM tenant_keys tk WHERE tk.tenant_id = tenant.id AND tk.is_current = :isCurrent)",
                {isCurrent: true},
            )
            .getMany();

        const completed: Tenant[] = [];
        for (const tenant of tenants) {
            try {
                if (!(await this.clientRepository.exists({where: {tenantId: tenant.id, alias: tenant.domain}}))) {
                    await this.createDefaultClient(tenant.id, tenant.domain);
                }
                await this.createDefaultRoles(permission, tenant);
                // null: another instance gave it keys after the query above
                if (await this.keyManagementService.createKeysIfMissing(tenant.id, tenant.signingAlgorithm)) {
                    this.logger.warn(
                        `Completed tenant ${tenant.domain} (${tenant.id}), which had no signing keys: ` +
                        `created its key set and any missing default client and default roles`,
                    );
                    completed.push(tenant);
                }
            } catch (error) {
                this.logger.error(
                    `Could not complete tenant ${tenant.domain} (${tenant.id}), which has no signing keys: ${error}`,
                );
            }
        }
        return completed;
    }

    /**
     * Everything a tenant needs before anyone uses it: the tenant row, its
     * default client, the client of the command line, its initial signing keys
     * and its default roles. Every way of creating a tenant goes through here,
     * so each gets one key set.
     */
    private async provision(
        permission: Permission,
        name: string,
        domain: string,
    ): Promise<Tenant> {
        permission.isAuthorized(
            Action.Create,
            SubjectEnum.TENANT,
        );

        const domainTaken: Tenant = await this.tenantRepository.findOne({
            where: {domain},
        });
        if (domainTaken) {
            throw new BadRequestException("Domain already Taken");
        }

        // Create tenant without legacy credential columns
        // Requirements: 5.4
        let tenant: Tenant = this.tenantRepository.create({
            name: name,
            domain: domain,
            members: [],
            roles: [],
            // New tenants start on the configured default; rotations keep it until one names another.
            signingAlgorithm: resolveConfiguredSigningAlgorithm(),
        });

        tenant = await this.tenantRepository.save(tenant);

        // Create the default client for the tenant
        // Requirements: 1.1, 1.2, 1.3, 1.4, 1.5
        await this.createDefaultClient(tenant.id, domain);
        await this.createCliClient(tenant.id, domain);

        // RS256 key (default ID token algorithm) plus, for a non-RS256 algorithm, the access-token key.
        await this.keyManagementService.createInitialKeys(tenant.id, tenant.signingAlgorithm);

        await this.createDefaultRoles(permission, tenant);

        return tenant;
    }

    /** TENANT_ADMIN and TENANT_VIEWER (not removable); skips any the tenant already has. */
    private async createDefaultRoles(permission: Permission, tenant: Tenant): Promise<void> {
        const existing = new Set(
            (await this.roleService.getTenantRoles(permission, tenant)).map((role) => role.name),
        );
        const roleIds: string[] = [];
        for (const name of [RoleEnum.TENANT_ADMIN, RoleEnum.TENANT_VIEWER]) {
            if (!existing.has(name)) {
                roleIds.push((await this.roleService.create(permission, name, tenant, false)).id);
            }
        }
        if (roleIds.length > 0) {
            await this.tenantRepository
                .createQueryBuilder()
                .relation(Tenant, "roles")
                .of(tenant.id)
                .add(roleIds);
        }
    }

    /**
     * Rotate a tenant's signing keys.
     *
     * The new key set is for `algorithm` when given, otherwise for the tenant's
     * stored signing algorithm, so a plain rotation never changes the
     * algorithm. A named algorithm becomes the tenant's stored algorithm.
     *
     * Changing the algorithm is refused (409) while a client of the tenant
     * registered the current one for its ID tokens: the rotation would leave
     * the tenant without a current key of that algorithm, and those clients'
     * ID tokens could no longer be signed. Such clients move back to RS256
     * first.
     *
     * Switching to a deprecated algorithm name (EdDSA) is refused (400); a
     * tenant already on it can keep it.
     *
     * @param algorithm optional access-token algorithm for the new key set
     *                  (already validated against the registry)
     */
    async updateKeys(permission: Permission, id: string, algorithm?: SigningAlgorithm): Promise<Tenant> {
        permission.isAuthorized(
            Action.Update,
            SubjectEnum.TENANT,
            {id: id},
        );

        const tenant: Tenant = await this.findById(permission, id);
        if (!tenant) {
            throw new NotFoundException("tenant id not found");
        }

        const targetAlgorithm: SigningAlgorithm = algorithm ?? tenant.signingAlgorithm;
        const replacement = DEPRECATED_SIGNING_ALGORITHMS[targetAlgorithm];
        if (replacement && targetAlgorithm !== tenant.signingAlgorithm) {
            throw new BadRequestException(
                `${targetAlgorithm} is deprecated (RFC 9864). Use ${replacement} instead.`,
            );
        }
        await this.assertNoClientLosesItsIdTokenKey(tenant, targetAlgorithm);

        await this.keyManagementService.rotateKey(tenant.id, targetAlgorithm);

        if (targetAlgorithm !== tenant.signingAlgorithm) {
            await this.tenantRepository.update(tenant.id, {signingAlgorithm: targetAlgorithm});
            tenant.signingAlgorithm = targetAlgorithm;
        }

        return tenant;
    }

    /**
     * Refuse a rotation to `targetAlgorithm` if a client of the tenant signs its
     * ID tokens with an algorithm the new key set would not have.
     */
    private async assertNoClientLosesItsIdTokenKey(tenant: Tenant, targetAlgorithm: SigningAlgorithm): Promise<void> {
        const keptAlgorithms = idTokenSigningAlgorithmsForTenant(targetAlgorithm);
        const affectedClients = await this.clientRepository.find({
            where: {tenantId: tenant.id, idTokenSignedResponseAlg: Not(In(keptAlgorithms))},
            select: ['id', 'alias', 'idTokenSignedResponseAlg'],
            order: {alias: 'ASC'},
        });
        if (affectedClients.length === 0) {
            return;
        }
        const clients = affectedClients
            .map((client) => `${client.alias} (${client.idTokenSignedResponseAlg})`)
            .join(", ");
        throw new ConflictException(
            `Cannot switch tenant ${tenant.domain} to ${targetAlgorithm}: these clients sign their ID tokens ` +
            `with an algorithm the new keys would not include: ${clients}. ` +
            `Set their id_token_signed_response_alg to RS256 first.`,
        );
    }

    async existByDomain(
        permission: Permission,
        domain: string,
    ): Promise<boolean> {
        permission.isAuthorized(
            Action.Read,
            SubjectEnum.TENANT,
        );

        return this.tenantRepository.exist({
            where: {domain},
        });
    }

    async findById(permission: Permission, id: string) {
        permission.isAuthorized(
            Action.Read,
            SubjectEnum.TENANT,
            {id: id},
        );

        let tenant = await this.tenantRepository.findOne({
            where: {id: id},
            relations: {
                members: true,
                roles: true,
            },
        });
        if (tenant === null) {
            throw new NotFoundException("tenant not found");
        }
        return tenant;
    }

    async findByDomain(
        permission: Permission,
        domain: string,
    ): Promise<Tenant> {
        permission.isAuthorized(
            Action.Read,
            SubjectEnum.TENANT,
            {domain: domain},
        );

        let tenant = await this.tenantRepository.findOne({
            where: {domain},
            relations: {
                members: true,
                roles: true,
            },
        });
        if (tenant === null) {
            throw new NotFoundException("tenant not found");
        }
        return tenant;
    }

    async findByDomainPublic(domain: string): Promise<Tenant | null> {
        return this.tenantRepository.findOne({
            where: {domain},
        });
    }

    async addMember(
        permission: Permission,
        tenantId: string,
        user: User,
    ): Promise<TenantMember> {
        permission.isAuthorized(
            Action.Update,
            SubjectEnum.TENANT,
            {id: tenantId},
        );

        let tenant: Tenant = await this.findById(permission, tenantId);
        let tenantMember = this.tenantMemberRepository.create({
            tenantId: tenant.id,
            userId: user.id,
        });
        // await this.roleService.updateUserScopes([ScopeEnum.TENANT_VIEWER], tenant, user);
        return this.tenantMemberRepository.save(tenantMember);
    }

    async getAllTenants(permission: Permission) {
        permission.isAuthorized(
            Action.Update,
            SubjectEnum.TENANT,
        );

        return this.tenantRepository.find();
    }

    async updateTenant(
        permission: Permission,
        id: string,
        data: { name?: string; allowSignUp?: boolean },
    ) {
        permission.isAuthorized(
            Action.Update,
            SubjectEnum.TENANT,
        );
        const tenant: Tenant = await this.findById(permission, id);

        if (data.name !== undefined) tenant.name = data.name;
        if (data.allowSignUp !== undefined)
            tenant.allowSignUp = data.allowSignUp;

        return this.tenantRepository.save(tenant);
    }

    async getMemberRoles(
        permission: Permission,
        tenantId: string,
        user: User,
    ): Promise<Role[]> {
        permission.isAuthorized(
            Action.Read,
            SubjectEnum.TENANT,
            {id: tenantId},
        );

        let tenant: Tenant = await this.findById(permission, tenantId);
        let isMember = await this.isMember(permission, tenant.id, user);
        if (!isMember) {
            throw new ForbiddenException("Not a Member.");
        }
        return this.roleService.getMemberRoles(permission, tenant, user);
    }

    async isViewer(
        permission: Permission,
        tenantId: string,
        user: User,
    ): Promise<boolean> {
        permission.isAuthorized(
            Action.Read,
            SubjectEnum.TENANT,
            {id: tenantId},
        );

        let tenant: Tenant = await this.findById(permission, tenantId);
        if (!(await this.isMember(permission, tenantId, user))) {
            return false;
        }
        return this.roleService.hasAnyOfRoles(
            permission,
            [RoleEnum.TENANT_ADMIN, RoleEnum.TENANT_VIEWER],
            tenant,
            user,
        );
    }

    async removeMember(
        permission: Permission,
        tenantId: string,
        user: User,
    ): Promise<Tenant> {
        permission.isAuthorized(
            Action.Update,
            SubjectEnum.TENANT,
            {id: tenantId},
        );

        let tenant: Tenant = await this.findById(permission, tenantId);
        let tenantMember = await this.findMembership(permission, tenant, user);
        await this.userRoleRepository.delete({tenantId: tenant.id, userId: user.id});
        await this.groupUserRepository.delete({tenantId: tenant.id, userId: user.id});
        await this.tenantMemberRepository.remove(tenantMember);
        return tenant;
    }

    async isMember(
        permission: Permission,
        tenantId: string,
        user: Pick<User, 'id'>,
    ): Promise<boolean> {
        permission.isAuthorized(
            Action.Read,
            SubjectEnum.TENANT,
            {id: tenantId},
        );

        return this.tenantMemberRepository.exists({
            where: {
                tenantId: tenantId,
                userId: user.id,
            },
        });
    }

    async findMembership(
        permission: Permission,
        tenant: Tenant,
        user: User,
    ): Promise<TenantMember> {
        permission.isAuthorized(
            Action.Read,
            SubjectEnum.TENANT,
            {id: tenant.id},
        );

        let tenantMember = await this.tenantMemberRepository.findOne({
            where: {
                tenantId: tenant.id,
                userId: user.id,
            },
        });
        if (tenantMember === null) {
            throw new NotFoundException("user is not a member of this tenant");
        }
        return tenantMember;
    }

    async isAdmin(
        permission: Permission,
        tenantId: string,
        user: User,
    ): Promise<boolean> {
        permission.isAuthorized(
            Action.Read,
            SubjectEnum.TENANT,
            {id: tenantId},
        );

        let tenant: Tenant = await this.findById(permission, tenantId);
        if (!(await this.isMember(permission, tenantId, user))) {
            return false;
        }
        return this.roleService.hasAllRoles(
            permission,
            [RoleEnum.TENANT_ADMIN],
            tenant,
            user,
        );
    }

    async findGlobalTenant(permission: Permission): Promise<Tenant> {
        return this.findByDomain(
            permission,
            this.configService.get("SUPER_TENANT_DOMAIN"),
        );
    }

    async updateRolesOfMember(
        permission: Permission,
        roles: string[],
        tenantId: string,
        user: User,
    ): Promise<Role[]> {
        permission.isAuthorized(
            Action.Update,
            SubjectEnum.TENANT,
            {id: tenantId},
        );

        let tenant: Tenant = await this.findById(permission, tenantId);
        const isMember: boolean = await this.isMember(
            permission,
            tenantId,
            user,
        );
        if (!isMember) {
            throw new NotFoundException("user is not a member of this tenant");
        }
        return this.roleService.updateUserRoles(
            permission,
            roles,
            tenant,
            user,
        );
    }

    async findByMembership(
        permission: Permission,
        user: Pick<User, 'id'>,
    ): Promise<Tenant[]> {
        permission.isAuthorized(
            Action.Read,
            SubjectEnum.TENANT,
        );

        const tenants: Tenant[] = await this.tenantRepository.find({
            where: {
                members: {id: user.id},
            },
            relations: {
                roles: true
            },
        });
        return tenants;
    }

    async findByViewership(
        permission: Permission,
        user: User,
    ): Promise<Tenant[]> {
        permission.isAuthorized(
            Action.Read,
            SubjectEnum.TENANT,
        );

        const tenants: Tenant[] = await this.tenantRepository.find({
            where: {
                members: {id: user.id},
            },
            relations: {
                roles: true,
            },
        });
        return tenants.filter((tenant) =>
            this.isViewer(permission, tenant.id, user),
        );
    }

    async deleteTenant(permission: Permission, tenantId: string) {
        permission.isAuthorized(
            Action.Delete,
            SubjectEnum.TENANT,
            {id: tenantId},
        );

        let tenant: Tenant = await this.findById(permission, tenantId);
        if (tenant.domain === this.configService.get("SUPER_TENANT_DOMAIN")) {
            throw new ForbiddenException("Super tenant cannot be deleted");
        }
        const apps = await this.appRepository.find({where: {owner: {id: tenantId}}, order: {name: "ASC"}});
        if (apps.length > 0) {
            throw new ConflictException(
                `Cannot delete tenant with apps: ${apps.map((app) => app.name).join(", ")}. Delete them first`,
            );
        }
        // The tenant goes before its groups and roles: when the database refuses to delete it, nothing is lost
        const deleted = await this.tenantRepository.remove(tenant);
        await this.groupRepository.delete({tenantId});
        await this.roleService.deleteByTenant(permission, tenantId);
        return deleted;
    }

    async deleteTenantSecure(permission: Permission, tenantId: string) {
        permission.isAuthorized(
            Action.Delete,
            SubjectEnum.TENANT,
            {id: tenantId},
        );

        let tenant: Tenant = await this.findById(permission, tenantId);
        let count = await this.usersService.countByTenant(permission, tenant);
        if (count > 0) {
            throw new BadRequestException("tenant contains members");
        }
        return this.tenantRepository.remove(tenant);
    }

    async getTenantRoles(
        permission: Permission,
        tenant: Tenant,
    ): Promise<Role[]> {
        permission.isAuthorized(
            Action.Read,
            SubjectEnum.ROLE,
            {tenantId: tenant.id},
        );

        return this.roleService.getTenantRoles(permission, tenant);
    }


    async findMember(
        permission: Permission,
        tenant: Tenant,
        email: string,
    ): Promise<User> {
        permission.isAuthorized(
            Action.Read,
            SubjectEnum.TENANT,
            {id: tenant.id},
        );

        // Find the user by email
        const user = await this.userRepository.findOneBy({
            email,
        });
        if (!user) {
            throw new NotFoundException(`User with email ${email} not found`);
        }

        // Check if the user is a member of the given tenant
        const tenantMember = await this.tenantMemberRepository.findOne({
            where: {
                tenantId: tenant.id,
                userId: user.id,
            },
        });

        if (!tenantMember) {
            throw new NotFoundException(
                `User with email ${email} is not a member of tenant ${tenant.id}`,
            );
        }

        return user;
    }

    private async createCliClient(tenantId: string, domain: string): Promise<void> {
        const alias = `${domain}.${CLI_CLIENT_ALIAS}`;
        // Taken if someone registered this as the domain of a tenant. No reason to refuse the new one.
        if (alias.length > 253 || await this.clientRepository.exists({where: {alias}})) {
            return;
        }
        await this.clientRepository.save(this.clientRepository.create({
            ...CLI_CLIENT, alias, tenantId, clientId: randomUUID(), clientSecrets: [],
        }));
    }

    private async createDefaultClient(tenantId: string, domain: string): Promise<Client> {
        const baseUrl: string = this.configService.get('BASE_URL', '');
        const adminUiCallbackUri = baseUrl ? `${baseUrl.replace(/\/+$/, '')}/oauth/callback` : null;

        const client = this.clientRepository.create({
            clientId: randomUUID(),
            alias: domain,
            isPublic: true,
            allowPasswordGrant: false,
            allowedScopes: 'openid profile email',
            name: 'Default Client',
            redirectUris: adminUiCallbackUri ? [adminUiCallbackUri] : [],
            grantTypes: 'authorization_code',
            responseTypes: 'code',
            tokenEndpointAuthMethod: 'none',
            requirePkce: false,
            clientSecrets: [],
            tenantId,
        });
        return this.clientRepository.save(client);
    }
}

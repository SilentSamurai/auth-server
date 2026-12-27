import {BadRequestException, ConflictException, Injectable, NotFoundException} from "@nestjs/common";
import {Environment} from "../config/environment.service";
import {InjectRepository} from "@nestjs/typeorm";
import {In, Repository} from "typeorm";
import {Tenant} from "../entity/tenant.entity";
import {Role} from "../entity/role.entity";
import {User} from "../entity/user.entity";
import {UserRole} from "../entity/user.roles.entity";
import {Permission} from "../auth/auth.decorator";
import {Action} from "../casl/actions.enum";
import {SubjectEnum} from "../entity/subjectEnum";
import {RoleEnum} from "../entity/roleEnum";
import {App} from "../entity/app.entity";
import {Subscription, SubscriptionStatus} from "../entity/subscription.entity";

@Injectable()
export class RoleService {
    constructor(
        private readonly configService: Environment,
        @InjectRepository(User) private usersRepository: Repository<User>,
        @InjectRepository(Role) private roleRepository: Repository<Role>,
        @InjectRepository(UserRole)
        private userRoleRepository: Repository<UserRole>,
        @InjectRepository(App)
        private appRepository: Repository<App>,
        @InjectRepository(Subscription)
        private subscriptionRepository: Repository<Subscription>,
    ) {
    }

    async create(
        permission: Permission,
        name: string,
        tenant: Tenant,
        removable: boolean = true,
    ): Promise<Role> {
        permission.isAuthorized(
            Action.Create,
            SubjectEnum.ROLE,
        );
        if (removable) {
            this.assertCustomRoleName(name);
        }
        await this.assertNameIsUsable(name, tenant.id);

        const role = this.roleRepository.create({
            name,
            tenant,
            removable,
            description: null,
        });
        return this.roleRepository.save(role);
    }

    /**
     * Role names are part of the role addresses (/role/:name). Browsers resolve "." and ".." there as folder steps,
     * so a role with such a name could not be addressed, and a request meant for it would reach something else.
     */
    private async assertNameIsUsable(name: string, tenantId: string): Promise<void> {
        if (!name.trim()) {
            throw new BadRequestException("Role name is required");
        }
        if (name === "." || name === "..") {
            throw new BadRequestException(`"${name}" can't be used as a role name`);
        }
        if (await this.roleRepository.exists({where: {name, tenant: {id: tenantId}}})) {
            throw new ConflictException(`A role named "${name}" already exists`);
        }
    }

    async updateRole(
        permission: Permission,
        roleId: string,
        name: string,
        newDescription: string,
        appId?: string,
    ): Promise<Role> {
        const role = await this.findById(permission, roleId);

        permission.isAuthorized(
            Action.Update,
            SubjectEnum.TENANT,
            {id: role.tenant.id},
        );

        if (newDescription !== undefined && newDescription !== null) {
            role.description = newDescription;
        }
        if (name && name !== role.name) {
            if (!role.removable) {
                // Permissions depend on these names
                throw new BadRequestException(`The built-in role ${role.name} can't be renamed`);
            }
            this.assertCustomRoleName(name);
            await this.assertNameIsUsable(name, role.tenant.id);
            role.name = name;
        }
        if (typeof appId !== 'undefined') {
            if (appId) {
                // Only the owner of an app defines its roles: they name the app in tokens ({clientAlias}:{roleName}).
                role.app = await this.appRepository.findOne({where: {id: appId, owner: {id: role.tenant.id}}});
                if (!role.app) {
                    throw new BadRequestException("app not found");
                }
            } else {
                role.app = null;
            }
        }
        return this.roleRepository.save(role);
    }

    /**
     * Applications tell a role's origin by its name in the token, so a tenant's own role can neither be named
     * like an internal role nor like the role of an app ({clientAlias}:{roleName}).
     */
    private assertCustomRoleName(name: string): void {
        if (name.includes(":")) {
            throw new BadRequestException("A role name cannot contain ':'");
        }
        if (Object.values(RoleEnum).includes(name as RoleEnum)) {
            throw new BadRequestException(`${name} is a built-in role`);
        }
    }

    async findById(permission: Permission, id: string) {
        let role: Role = await this.roleRepository.findOne({
            where: {id: id},
            relations: {
                tenant: true,
                app: true,
            },
        });
        if (role === null) {
            throw new NotFoundException("role not found");
        }
        permission.isAuthorized(
            Action.Read,
            SubjectEnum.ROLE,
            {tenantId: role.tenant.id},
        );
        return role;
    }

    async deleteByTenant(
        permission: Permission,
        tenantId: string,
    ): Promise<number> {
        permission.isAuthorized(
            Action.Delete,
            SubjectEnum.ROLE,
            {tenantId},
        );

        // By column: a search by relation would find nothing once the tenant itself is deleted
        const roles = await this.roleRepository.createQueryBuilder("role")
            .where("role.tenant_id = :tenantId", {tenantId})
            .getMany();
        const roleIds = roles.map((role) => role.id);
        // Members of other tenants can have these roles too, through an app
        await this.userRoleRepository.delete({roleId: In(roleIds)});

        const deleteResult = await this.roleRepository.delete({id: In(roleIds)});
        return deleteResult.affected;
    }

    async countByRole(permission: Permission, role: Role): Promise<number> {
        permission.isAuthorized(
            Action.Read,
            SubjectEnum.ROLE,
            {tenantId: role.tenant.id},
        );

        const count: number = await this.usersRepository.count({
            where: {
                roles: {id: role.id},
            },
            relations: {
                roles: true,
            },
        });
        return count;
    }

    async isUserAssignedToRole(permission: Permission, role: Role) {
        let count = await this.countByRole(permission, role);
        return count > 0;
    }

    async deleteById(permission: Permission, id: string): Promise<Role> {
        let role: Role = await this.findById(permission, id);
        const count = await this.countByRole(permission, role);
        permission.isAuthorized(
            Action.Delete,
            SubjectEnum.ROLE,
            {tenantId: role.tenant.id},
        );

        if (count > 0 || !role.removable) {
            throw new BadRequestException(
                "role is assigned to members | role is protected",
            );
        }
        return this.roleRepository.remove(role);
    }

    async findByNameAndTenant(
        permission: Permission,
        name: string,
        tenant: Tenant,
    ): Promise<Role> {
        permission.isAuthorized(
            Action.Read,
            SubjectEnum.TENANT,
            {id: tenant.id},
        );

        let role: Role = await this.roleRepository.findOne({
            where: {
                name,
                tenant: {id: tenant.id},
            },
            relations: {
                tenant: true,
            },
        });

        if (role === null) {
            throw new NotFoundException("role not found");
        }
        return role;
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

        return this.roleRepository.find({
            where: {
                tenant: {id: tenant.id},
            },
        });
    }

    async getMemberRoles(
        permission: Permission,
        tenant: Tenant,
        user: User,
    ): Promise<Role[]> {
        permission.isAuthorized(
            Action.Read,
            SubjectEnum.ROLE,
            {tenantId: tenant.id},
        );
        return this.roleRepository.find({
            where: {
                tenant: {id: tenant.id},
                users: {id: user.id},
            },
            relations: ['app'],
        });
    }

    async hasAllRoles(
        permission: Permission,
        roles: string[],
        tenant: Tenant,
        user: User,
    ): Promise<boolean> {
        permission.isAuthorized(
            Action.Read,
            SubjectEnum.TENANT,
            {id: tenant.id},
        );

        for (let name of roles) {
            let role = await this.findByNameAndTenant(
                permission,
                name,
                tenant,
            );
            const hasRole = await this.userRoleRepository.exist({
                where: {
                    tenantId: tenant.id,
                    userId: user.id,
                    roleId: role.id,
                },
            });
            if (!hasRole) return false;
        }
        return true;
    }

    async hasAnyOfRoles(
        permission: Permission,
        roles: string[],
        tenant: Tenant,
        user: User,
    ): Promise<boolean> {
        permission.isAuthorized(
            Action.Read,
            SubjectEnum.TENANT,
            {id: tenant.id},
        );

        for (let name of roles) {
            let role = await this.findByNameAndTenant(
                permission,
                name,
                tenant,
            );
            const hasRole = await this.userRoleRepository.exist({
                where: {
                    tenantId: tenant.id,
                    userId: user.id,
                    roleId: role.id,
                },
            });
            if (hasRole) return true;
        }
        return false;
    }

    async updateUserRoles(
        permission: Permission,
        roles: string[],
        tenant: Tenant,
        user: User,
    ): Promise<Role[]> {
        permission.isAuthorized(
            Action.Update,
            SubjectEnum.TENANT,
            {id: tenant.id},
        );

        let memberRoles = await this.getMemberRoles(permission, tenant, user);
        const previousRoleMap: Map<string, Role> = new Map<string, Role>();
        const currentRoleMap: Map<string, string> = new Map<string, string>();
        memberRoles.forEach((role) => previousRoleMap.set(role.name, role));
        roles.forEach((name) => currentRoleMap.set(name, name));

        const removeRoles = [];
        const addRoles = [];
        roles.forEach((name) => {
            if (!previousRoleMap.has(name)) {
                addRoles.push(name);
            }
        });

        previousRoleMap.forEach((value, key, map) => {
            if (!currentRoleMap.has(key)) {
                removeRoles.push(value.name);
            }
        });

        await this.addRoles(permission, user, tenant, addRoles);
        await this.removeRoles(permission, user, tenant, removeRoles);

        return this.getMemberRoles(permission, tenant, user);
    }

    /** Administering a tenant is not enough to give or take SUPER_ADMIN: that needs a super admin */
    assertMayAssign(permission: Permission, roles: (string | Role)[]): void {
        if (roles.some((role) => (typeof role === "string" ? role : role.name) === RoleEnum.SUPER_ADMIN)) {
            permission.isAuthorized(Action.Manage, "all");
        }
    }

    async removeRoles(
        permission: Permission,
        user: User,
        tenant: Tenant,
        roles: string[] | Role[],
        from_group = false,
    ) {
        permission.isAuthorized(
            Action.Update,
            SubjectEnum.TENANT,
            {id: tenant.id},
        );
        this.assertMayAssign(permission, roles);

        const results: void[] = [];
        for (const roleInput of roles) {
            let role: string | Role = roleInput;
            if (typeof role == "string") {
                let name = role as string;
                role = await this.roleRepository.findOne({
                    where: {
                        name,
                        tenant: {id: tenant.id},
                    },
                    relations: {
                        users: true,
                    },
                });
            }
            if (role !== null) {
                const roleId = (role as Role).id;
                let userRole = await this.userRoleRepository.findOne({
                    where: {
                        tenantId: tenant.id,
                        userId: user.id,
                        roleId,
                        from_group: from_group,
                    },
                });
                if (userRole) {
                    await this.userRoleRepository.remove(userRole);
                } else if (!from_group && await this.userRoleRepository.exists({
                    where: {tenantId: tenant.id, userId: user.id, roleId, from_group: true},
                })) {
                    throw new BadRequestException(
                        `Role ${(role as Role).name} comes from a group. Remove the member from that group instead.`,
                    );
                }
            }
            results.push(undefined);
        }
        return results;
    }

    async addRoles(
        permission: Permission,
        user: User,
        tenant: Tenant,
        roles: string[] | Role[],
        from_group = false,
    ) {
        permission.isAuthorized(
            Action.Update,
            SubjectEnum.TENANT,
            {id: tenant.id},
        );
        this.assertMayAssign(permission, roles);

        return await Promise.all(
            roles.map(async (role: string | Role) => {
                if (typeof role == "string") {
                    let name = role as string;
                    role = await this.roleRepository.findOne({
                        where: {
                            name,
                            tenant: {id: tenant.id},
                        },
                        relations: {
                            users: true,
                        },
                    });
                }
                if (role !== null) {
                    let userRole = this.userRoleRepository.create({
                        userId: user.id,
                        tenantId: tenant.id,
                        roleId: role.id,
                        from_group: from_group,
                    });
                    await this.userRoleRepository.save(userRole);
                }
            }),
        );
    }

    async getAppOwnedRolesForMember(
        permission: Permission,
        tenantId: string,
        userId: string,
    ): Promise<{ id: string; name: string; appId: string; appName: string }[]> {
        permission.isAuthorized(Action.Read, SubjectEnum.TENANT, {id: tenantId});

        const userRoles = await this.userRoleRepository.find({
            where: {tenantId, userId},
        });
        if (userRoles.length === 0) return [];

        const results: { id: string; name: string; appId: string; appName: string }[] = [];
        for (const ur of userRoles) {
            const role = await this.roleRepository.findOne({
                where: {id: ur.roleId},
                relations: ['app'],
            });
            if (role?.app) {
                results.push({id: role.id, name: role.name, appId: role.app.id, appName: role.app.name});
            }
        }
        return results;
    }

    async addAppOwnedRoles(
        permission: Permission,
        userId: string,
        subscriberTenantId: string,
        roleNames: string[],
    ): Promise<void> {
        permission.isAuthorized(Action.Update, SubjectEnum.TENANT, {id: subscriberTenantId});

        for (const namespacedName of roleNames) {
            const separatorIndex = namespacedName.indexOf(':');
            if (separatorIndex === -1) continue;
            const alias = namespacedName.substring(0, separatorIndex);
            const roleName = namespacedName.substring(separatorIndex + 1);
            if (!alias || !roleName) continue;

            const app = await this.appRepository.findOne({where: {client: {alias}}, relations: ['owner', 'client']});
            if (!app) continue;

            const role = await this.roleRepository.findOne({
                where: {name: roleName, app: {id: app.id}, tenant: {id: app.owner.id}},
                relations: ['app'],
            });
            if (!role) continue;

            const hasSubscription = await this.subscriptionRepository.exists({
                where: {
                    subscriber: {id: subscriberTenantId},
                    app: {id: role.app.id},
                    status: SubscriptionStatus.SUCCESS,
                },
            });
            if (!hasSubscription) continue;

            const exists = await this.userRoleRepository.exists({
                where: {tenantId: subscriberTenantId, userId, roleId: role.id},
            });
            if (!exists) {
                await this.userRoleRepository.save({
                    userId,
                    tenantId: subscriberTenantId,
                    roleId: role.id,
                    from_group: false,
                });
            }
        }
    }

    async removeAppOwnedRoles(
        permission: Permission,
        userId: string,
        subscriberTenantId: string,
        roleNames: string[],
    ): Promise<void> {
        permission.isAuthorized(Action.Update, SubjectEnum.TENANT, {id: subscriberTenantId});

        for (const namespacedName of roleNames) {
            const separatorIndex = namespacedName.indexOf(':');
            if (separatorIndex === -1) continue;
            const alias = namespacedName.substring(0, separatorIndex);
            const roleName = namespacedName.substring(separatorIndex + 1);
            if (!alias || !roleName) continue;

            const app = await this.appRepository.findOne({where: {client: {alias}}, relations: ['owner', 'client']});
            if (!app) continue;

            const role = await this.roleRepository.findOne({
                where: {name: roleName, app: {id: app.id}, tenant: {id: app.owner.id}},
            });
            if (!role) continue;

            await this.userRoleRepository.delete({
                tenantId: subscriberTenantId,
                userId,
                roleId: role.id,
            });
        }
    }

    async getAvailableAppOwnedRoles(
        permission: Permission,
        tenantId: string,
    ): Promise<{ id: string; name: string; appId: string; appName: string }[]> {
        permission.isAuthorized(Action.Read, SubjectEnum.TENANT, {id: tenantId});

        const subscriptions = await this.subscriptionRepository.find({
            where: {
                subscriber: {id: tenantId},
                status: SubscriptionStatus.SUCCESS,
            },
            relations: ['app'],
        });

        const results: { id: string; name: string; appId: string; appName: string }[] = [];
        for (const sub of subscriptions) {
            const roles = await this.roleRepository.find({
                where: {app: {id: sub.app.id}},
            });
            for (const role of roles) {
                results.push({id: role.id, name: role.name, appId: sub.app.id, appName: sub.app.name});
            }
        }
        return results;
    }
}

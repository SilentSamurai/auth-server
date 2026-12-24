import {BadRequestException, Injectable, Logger, NotFoundException} from '@nestjs/common';
import {Tenant} from '../entity/tenant.entity';
import {User} from '../entity/user.entity';
import {SubjectEnum} from '../entity/subjectEnum';
import {Action} from '../casl/actions.enum';
import {SecurityService} from '../casl/security.service';
import {Permission} from '../auth/auth.decorator';
import {AuthService} from '../auth/auth.service';
import {Environment} from '../config/environment.service';
import {MailService} from '../mail/mail.service';
import {RoleService} from './role.service';
import {TenantService} from './tenant.service';
import {UsersService} from './users.service';

/** The tenant after members were added. Someone who was a member already is in neither list. */
export type MembersAdded = Tenant & { emailed: string[]; notEmailed: string[] };

/** Adds people to a tenant and tells them by email how to get in. */
@Injectable()
export class MemberInvitationService {
    private readonly logger = new Logger(MemberInvitationService.name);

    constructor(
        private readonly tenantService: TenantService,
        private readonly usersService: UsersService,
        private readonly roleService: RoleService,
        private readonly securityService: SecurityService,
        private readonly authService: AuthService,
        private readonly mailService: MailService,
        private readonly configService: Environment,
    ) {
    }

    /**
     * Someone without an account on this server gets one. A person who is a member already gets the roles, but no
     * email. An email that can't be sent undoes nothing: it can be sent again.
     */
    async addMembers(
        permission: Permission, tenantId: string, emails: string[], roles: string[] = [],
    ): Promise<MembersAdded> {
        const tenant = await this.tenantService.findById(permission, tenantId);
        permission.isAuthorized(Action.Update, SubjectEnum.TENANT, {id: tenant.id});
        await this.assertRolesExist(permission, tenant, roles);

        const userPermission = this.securityService.createPermissionForMemberManagement(tenant.id);
        const added: User[] = [];
        for (const email of new Set(emails)) {
            if (!(await this.usersService.existByEmail(userPermission, email))) {
                await this.usersService.createShadowUser(userPermission, email, email);
            }
            const user = await this.usersService.findByEmail(userPermission, email);
            if (!(await this.tenantService.isMember(permission, tenant.id, user))) {
                await this.tenantService.addMember(permission, tenant.id, user);
                added.push(user);
            }
            if (roles.length > 0) {
                await this.roleService.addRoles(permission, user, tenant, roles);
            }
        }

        const sent = await Promise.all(added.map((user) => this.sendEmail(tenant, user)));
        return {
            ...await this.tenantService.findById(permission, tenant.id),
            emailed: added.filter((_, index) => sent[index]).map(({email}) => email),
            notEmailed: added.filter((_, index) => !sent[index]).map(({email}) => email),
        };
    }

    /** Sends a member the email again. Returns whether it was sent. */
    async sendAgain(permission: Permission, tenantId: string, userId: string): Promise<boolean> {
        const tenant = await this.tenantService.findById(permission, tenantId);
        permission.isAuthorized(Action.Update, SubjectEnum.TENANT, {id: tenant.id});
        // An account of another tenant is answered exactly like one that doesn't exist
        if (!(await this.tenantService.isMember(permission, tenant.id, {id: userId}))) {
            throw new NotFoundException('user is not a member of this tenant');
        }
        const userPermission = this.securityService.createPermissionForMemberManagement(tenant.id);
        return this.sendEmail(tenant, await this.usersService.findById(userPermission, userId));
    }

    /** RoleService skips a role that it doesn't know, and the person would get in without it. */
    private async assertRolesExist(permission: Permission, tenant: Tenant, roles: string[]): Promise<void> {
        if (roles.length === 0) return;
        this.roleService.assertMayAssign(permission, roles);
        const existing = (await this.roleService.getTenantRoles(permission, tenant)).map(({name}) => name);
        const unknown = roles.filter((role) => !existing.includes(role));
        if (unknown.length > 0) {
            throw new BadRequestException(`This tenant has no role named ${unknown.map((role) => `"${role}"`).join(', ')}`);
        }
    }

    /**
     * Whoever has not confirmed their address yet sets up the account through the link, which confirms it. Everyone
     * else signs in as usual. The link must reach the person by email only: it proves that the address is theirs.
     */
    private async sendEmail(tenant: Tenant, user: User): Promise<boolean> {
        const baseUrl = this.configService.get('BASE_URL');
        const client = `client_id=${encodeURIComponent(tenant.domain)}`;
        try {
            const sent = user.verified
                ? await this.mailService.sendAddedToTenantMail(user, tenant, `${baseUrl}/login?${client}`)
                : await this.mailService.sendInvitationMail(
                    user, tenant, `${baseUrl}/invitation/${await this.authService.createInvitationToken(user)}?${client}`,
                );
            if (!sent) {
                this.logger.warn(`User ${user.id} was not told about tenant ${tenant.id} (mail error or rate limit)`);
            }
            return sent;
        } catch (error: any) {
            this.logger.error(`Error telling user ${user.id} about tenant ${tenant.id}: ${error?.message ?? error}`);
            return false;
        }
    }
}

import {
    BadRequestException,
    Body,
    ClassSerializerInterceptor,
    ConflictException,
    Controller,
    Headers,
    Post,
    Request,
    ServiceUnavailableException,
    UseGuards,
    UseInterceptors,
} from "@nestjs/common";

import {User} from "../entity/user.entity";
import {UsersService} from "../services/users.service";
import {AuthService} from "../auth/auth.service";
import {MailService} from "../mail/mail.service";
import {JwtAuthGuard} from "../auth/jwt-auth.guard";
import {ValidationPipe} from "../validation/validation.pipe";
import {ValidationSchema} from "../validation/validation.schema";
import {TenantService} from "../services/tenant.service";
import {SecurityService} from "../casl/security.service";
import * as argon2 from "argon2";
import {ClientService} from "../services/client.service";
import {InjectRepository} from "@nestjs/typeorm";
import {Repository} from "typeorm";
import {Environment} from "../config/environment.service";
import {CurrentPermission, CurrentUser, Permission} from "../auth/auth.decorator";
import {RegisterDomainSchema, SignUpSchema as RegistrationSignUpSchema} from "../dto/registration.dto";

@Controller("api")
@UseInterceptors(ClassSerializerInterceptor)
export class RegisterController {

    constructor(
        private readonly usersService: UsersService,
        private readonly authService: AuthService,
        private readonly tenantService: TenantService,
        private readonly mailService: MailService,
        private readonly securityService: SecurityService,
        private readonly configService: Environment,
        private readonly clientService: ClientService,
        @InjectRepository(User) private usersRepository: Repository<User>,
    ) {
    }

    @Post("/register-domain")
    async registerDomain(
        @Headers() headers,
        @Request() request,
        @Body(new ValidationPipe(RegisterDomainSchema))
        body: {
            name: string;
            password: string;
            email: string;
            orgName: string;
            domain: string;
        },
    ): Promise<{ success: boolean }> {
        const existingUser = await this.usersRepository.findOne({
            where: {email: body.email},
        });
        if (existingUser) {
            throw new ConflictException('Email is already being used');
        }

        const permission = this.securityService.createPermissionForRegistration();

        const isPresent = await this.tenantService.existByDomain(
            permission,
            body.domain,
        );
        if (isPresent) {
            throw new BadRequestException("Domain already exists");
        }

        const hashedPassword = await argon2.hash(body.password);
        let user = this.usersRepository.create({
            ...body,
            password: hashedPassword,
        });
        user = await this.usersRepository.save(user);

        // The tenant's default client, created below, has the domain as its alias
        const link = await this.verificationLink(user, body.domain);

        const sent = await this.mailService.sendVerificationMail(user, link);
        if (!sent) {
            await this.usersRepository.remove(user);
            throw new ServiceUnavailableException('Mail service error');
        }

        const tenant = await this.tenantService.create(
            permission,
            body.orgName,
            body.domain,
            user,
        );

        return {success: true};
    }

    @Post("/signup")
    async signup(
        @Headers() headers,
        @Request() request,
        @Body(new ValidationPipe(RegistrationSignUpSchema))
        body: {
            name: string;
            password: string;
            email: string;
            client_id: string;
        },
    ): Promise<{ success: boolean }> {
        const permission = this.securityService.createPermissionForRegistration();
        let tenant;
        let clientAlias: string;
        try {
            const client = await this.clientService.findByClientIdOrAlias(body.client_id);
            tenant = client.tenant;
            clientAlias = client.alias;
        } catch {
            tenant = await this.tenantService.findByDomain(permission, body.client_id);
            clientAlias = tenant.domain;
        }
        if (!tenant.allowSignUp) {
            throw new BadRequestException("Sign up not allowed by admin");
        }

        const existingUser = await this.usersRepository.existsBy({
            email: body.email,
        });
        let user: User;
        if (!existingUser) {
            const hashedPassword = await argon2.hash(body.password);
            user = this.usersRepository.create({
                ...body,
                password: hashedPassword,
            });
            user = await this.usersRepository.save(user);

            const link = await this.verificationLink(user, clientAlias);

            const sent = await this.mailService.sendVerificationMail(
                user,
                link,
            );
            if (!sent) {
                await this.usersRepository.remove(user);
                throw new ServiceUnavailableException('Mail service error');
            }
        } else {
            user = await this.usersService.findByEmailSecure(
                permission,
                body.email,
                body.password,
            );
        }

        if (
            !(await this.tenantService.isMember(permission, tenant.id, user))
        ) {
            await this.tenantService.addMember(permission, tenant.id, user);
        }

        return {success: true};
    }

    /** The link of the verification mail. It leads on to the login of the given client. */
    private async verificationLink(user: User, clientAlias: string): Promise<string> {
        const token = await this.authService.createVerificationToken(user);
        const baseBackendUrl = this.configService.get('BASE_BACKEND_URL');
        return `${baseBackendUrl}/api/oauth/verify-email/${token}?client_id=${encodeURIComponent(clientAlias)}`;
    }

    @Post("/signdown")
    @UseGuards(JwtAuthGuard)
    async signdown(
        @CurrentPermission() permission: Permission,
        @CurrentUser() user: User,
        @Body(new ValidationPipe(ValidationSchema.SignDownSchema))
        body: { password: string },
    ): Promise<{ status: boolean }> {
        await this.usersService.deleteSecure(permission, user.id, body.password);

        return {status: true};
    }
}

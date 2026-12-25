import {Body, Controller, Get, HttpCode, Param, Post} from "@nestjs/common";
import {ModuleRef} from "@nestjs/core";
import {InjectRepository} from "@nestjs/typeorm";
import {DataSource, IsNull, Repository} from "typeorm";
import {LoginSession} from "../src/entity/login-session.entity";
import {AuthCode} from "../src/entity/auth_code.entity";
import {User} from "../src/entity/user.entity";
import {Tenant} from "../src/entity/tenant.entity";
import {RefreshToken} from "../src/entity/refresh-token.entity";
import {hashToken} from "../src/auth/refresh-token.service";
import {CliClientForEveryTenant1800000000010} from "../src/migrations/1800000000010-cli-client-for-every-tenant";
import {TenantService} from "../src/services/tenant.service";
import {SecurityService} from "../src/casl/security.service";
import {SigningAlgorithm} from "../src/core/signing-algorithms";

/**
 * Test-only controller that exposes internal state manipulation endpoints.
 * Registered in global-setup.ts alongside the AppModule — never included in production builds.
 *
 * These endpoints allow integration tests using SharedTestFixture (HTTP-only,
 * no direct DB access) to set up edge-case scenarios like expired sessions
 * or seeded user records.
 */
@Controller("api/test-utils")
export class TestUtilsController {

    constructor(
        @InjectRepository(LoginSession)
        private readonly loginSessionRepo: Repository<LoginSession>,
        @InjectRepository(AuthCode)
        private readonly authCodeRepo: Repository<AuthCode>,
        @InjectRepository(User)
        private readonly userRepo: Repository<User>,
        @InjectRepository(Tenant)
        private readonly tenantRepo: Repository<Tenant>,
        @InjectRepository(RefreshToken)
        private readonly refreshTokenRepo: Repository<RefreshToken>,
        private readonly moduleRef: ModuleRef,
        private readonly dataSource: DataSource,
    ) {
    }

    /**
     * Force-expire a login session by setting its expiresAt to the past.
     */
    @Post("sessions/:sid/expire")
    @HttpCode(204)
    async expireSession(@Param("sid") sid: string): Promise<void> {
        await this.loginSessionRepo.update({sid}, {expiresAt: new Date(Date.now() - 1000)});
    }

    /**
     * Moves the ends of a refresh token closer, as if days had passed since it was issued.
     */
    @Post("refresh-tokens/age")
    @HttpCode(204)
    async ageRefreshToken(@Body() {refresh_token, days}: { refresh_token: string; days: number }): Promise<void> {
        const record = await this.refreshTokenRepo.findOneByOrFail({tokenHash: hashToken(refresh_token)});
        const earlier = (date: Date) => new Date(date.getTime() - days * 24 * 60 * 60 * 1000);
        await this.refreshTokenRepo.update(record.id, {
            expiresAt: earlier(record.expiresAt), absoluteExpiresAt: earlier(record.absoluteExpiresAt),
        });
    }

    /**
     * Runs the migration that registers auth-idp in the tenants that exist already. The tests start with an empty
     * database, so at startup it has no tenants to work on.
     */
    @Post("migrations/cli-client-for-every-tenant")
    @HttpCode(204)
    async registerCliClients(): Promise<void> {
        const queryRunner = this.dataSource.createQueryRunner();
        try {
            await new CliClientForEveryTenant1800000000010().up(queryRunner);
        } finally {
            await queryRunner.release();
        }
    }

    /**
     * Look up the sid associated with an auth code.
     */
    @Get("auth-codes/:code/sid")
    async getAuthCodeSid(@Param("code") code: string): Promise<{ sid: string | null }> {
        const authCode = await this.authCodeRepo.findOne({where: {code}});
        return {sid: authCode?.sid ?? null};
    }

    /**
     * Create or update a user record for test seeding.
     * Accepts raw field values (including pre-hashed passwords).
     */
    @Post("users")
    async upsertUser(@Body() body: Partial<User>): Promise<User> {
        const existing = body.email
            ? await this.userRepo.findOne({where: {email: body.email}})
            : null;
        if (existing) {
            Object.assign(existing, body);
            return this.userRepo.save(existing);
        }
        return this.userRepo.save(this.userRepo.create(body));
    }

    /**
     * Look up a user by email, returning internal fields (emailCount, emailCountResetAt).
     */
    @Get("users/by-email/:email")
    async getUserByEmail(@Param("email") email: string): Promise<Partial<User> | null> {
        const user = await this.userRepo.findOne({where: {email}});
        if (!user) return null;
        return {
            id: user.id,
            email: user.email,
            name: user.name,
            emailCount: user.emailCount,
            emailCountResetAt: user.emailCountResetAt,
            verified: user.verified,
            locked: user.locked,
        };
    }

    /**
     * Create a login session for test seeding.
     * Returns the created session with all fields.
     */
    @Post("sessions")
    async createSession(@Body() body: { userId: string; tenantId: string; authTime?: number }): Promise<LoginSession> {
        const sid = crypto.randomUUID();
        const authTime = body.authTime ?? Math.floor(Date.now() / 1000);
        const expiresAt = new Date(Date.now() + 86400000); // 24 hours from now

        const session = this.loginSessionRepo.create({
            sid,
            userId: body.userId,
            tenantId: body.tenantId,
            authTime,
            expiresAt,
            invalidatedAt: null,
        });

        return this.loginSessionRepo.save(session);
    }

    /**
     * List all sessions for a user+tenant pair.
     * Returns sessions with all fields for verification.
     */
    @Get("sessions/user/:userId/tenant/:tenantId")
    async listSessions(
        @Param("userId") userId: string,
        @Param("tenantId") tenantId: string,
    ): Promise<LoginSession[]> {
        return this.loginSessionRepo.find({
            where: {userId, tenantId},
            order: {authTime: "DESC"},
        });
    }

    /**
     * Invalidate all sessions for a user+tenant pair.
     * Delegates to LoginSessionService.invalidateAllSessions.
     */
    @Post("sessions/user/:userId/tenant/:tenantId/invalidate-all")
    @HttpCode(204)
    async invalidateAllSessions(
        @Param("userId") userId: string,
        @Param("tenantId") tenantId: string,
    ): Promise<void> {
        await this.loginSessionRepo.update(
            {userId, tenantId, invalidatedAt: IsNull()},
            {invalidatedAt: new Date()},
        );
    }

    /**
     * Save a bare tenant row, the way app onboarding without a user used to
     * create tenants: no signing keys, default client, roles or members.
     * `createdAt` (ISO 8601) backdates it past the repair's grace period;
     * `signingAlgorithm` overrides the stored algorithm (column default RS256,
     * which migration 1800000000008 left on such tenants).
     */
    @Post("tenants/without-signing-keys")
    async createTenantWithoutSigningKeys(
        @Body() body: { name: string; domain: string; createdAt?: string; signingAlgorithm?: SigningAlgorithm },
    ): Promise<{ id: string; domain: string }> {
        const tenant = await this.tenantRepo.save(this.tenantRepo.create({
            name: body.name,
            domain: body.domain,
            members: [],
            roles: [],
            ...(body.signingAlgorithm ? {signingAlgorithm: body.signingAlgorithm} : {}),
        }));
        if (body.createdAt) {
            await this.tenantRepo.update(tenant.id, {createdAt: new Date(body.createdAt)});
        }
        return {id: tenant.id, domain: tenant.domain};
    }

    /**
     * Run the startup repair (TenantService.completeTenantsWithoutSigningKeys)
     * now, with the startup seed permission, as StartUpService does on boot.
     */
    @Post("tenants/complete-without-signing-keys")
    @HttpCode(200)
    async completeTenantsWithoutSigningKeys(): Promise<{ completed: { id: string; domain: string }[] }> {
        const tenantService = this.moduleRef.get(TenantService, {strict: false});
        const permission = this.moduleRef.get(SecurityService, {strict: false}).createPermissionForStartupSeed();
        const completed = await tenantService.completeTenantsWithoutSigningKeys(permission);
        return {completed: completed.map(({id, domain}) => ({id, domain}))};
    }

    /**
     * Set a tenant's stored signing algorithm directly. The API refuses to
     * switch a tenant to a deprecated name (EdDSA), so this is how a test gets a
     * tenant that was already on it; a plain rotation then creates its keys.
     */
    @Post("tenants/:id/signing-algorithm")
    @HttpCode(204)
    async setSigningAlgorithm(
        @Param("id") id: string,
        @Body() body: { algorithm: SigningAlgorithm },
    ): Promise<void> {
        await this.tenantRepo.update(id, {signingAlgorithm: body.algorithm});
    }

    /**
     * Set the skip_session_confirm flag on a tenant.
     */
    @Post("tenants/:id/skip-session-confirm")
    @HttpCode(204)
    async setSkipSessionConfirm(
        @Param("id") id: string,
        @Body() body: { skip: boolean },
    ): Promise<void> {
        await this.tenantRepo.update(id, {skipSessionConfirm: body.skip} as any);
    }

    /**
     * Create an auth code for test seeding.
     * Returns the created auth code with all fields.
     */
    @Post("auth-codes")
    async createAuthCode(@Body() body: {
        userId: string;
        tenantId: string;
        clientId: string;
        codeChallenge: string;
        method: string;
        sid?: string;
        requireAuthTime?: boolean;
        redirectUri?: string | null;
        scope?: string | null;
        nonce?: string | null;
        resource?: string | null;
    }): Promise<AuthCode> {
        const code = Math.random().toString(36).substring(2, 8).toUpperCase();
        const expiresAt = new Date(Date.now() + 5 * 60 * 1000); // 5 minutes from now

        const authCode = this.authCodeRepo.create({
            code,
            codeChallenge: body.codeChallenge,
            method: body.method,
            userId: body.userId,
            tenantId: body.tenantId,
            clientId: body.clientId,
            sid: body.sid || null,
            requireAuthTime: body.requireAuthTime || false,
            used: false,
            expiresAt,
            redirectUri: (body.redirectUri ?? null) as any,
            scope: (body.scope ?? null) as any,
            nonce: (body.nonce ?? null) as any,
            resource: body.resource ?? null,
        });

        return this.authCodeRepo.save(authCode);
    }

    /**
     * Force-expire an auth code by setting its expiresAt to the past.
     */
    @Post("auth-codes/:code/expire")
    @HttpCode(204)
    async expireAuthCode(@Param("code") code: string): Promise<void> {
        await this.authCodeRepo.update({code}, {expiresAt: new Date(Date.now() - 60_000)});
    }

    /**
     * Look up an auth code by its code string, returning all fields.
     */
    @Get("auth-codes/:code")
    async getAuthCode(@Param("code") code: string): Promise<AuthCode | null> {
        return this.authCodeRepo.findOne({where: {code}});
    }
}

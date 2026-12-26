/**
 * AuthService - Core authentication service handling user and client authentication.
 *
 * This service is responsible for:
 * - Validating user credentials (email/password)
 * - Validating client credentials (client_id/client_secret)
 * - Creating access tokens (JWT) for users and technical clients
 * - Creating security context from tokens
 *
 * It implements OAuth 2.0 token validation per RFC 6749 and JWT token handling.
 */
import {randomUUID} from "crypto";
import {HttpException, Inject, Injectable, Logger, UnauthorizedException} from "@nestjs/common";
import {OAuthException} from "../exceptions/oauth-exception";
import {ExpiredTokenException} from "../exceptions/expired-token.exception";
import {Environment} from "../config/environment.service";
import {UsersService} from "../services/users.service";
import {User} from "../entity/user.entity";
import * as argon2 from "argon2";
import {JwtSignOptions} from "@nestjs/jwt";
import {Tenant} from "../entity/tenant.entity";
import {ValidationPipe} from "../validation/validation.pipe";
import {SecurityService} from "../casl/security.service";
import {GRANT_TYPES} from "../casl/grant-types";
import {
    ChangeEmailToken,
    EmailVerificationToken,
    ResetPasswordToken,
    TechnicalToken,
    TenantToken,
    Token,
} from "../casl/token-types";
import {AuthUserService} from "../casl/authUser.service";
import * as yup from "yup";
import {TechnicalTokenService} from "../core/technical-token.service";
import {
    HS256_TOKEN_GENERATOR,
    TokenService,
    TokenSigner,
    TokenVerifier,
    TOKEN_SIGNING_SERVICE,
    TOKEN_VERIFICATION_SERVICE,
} from "../core/token-abstraction";
import {decodeJwtPayload} from "../core/jwt-decode";
import {tenantIssuer} from "../core/tenant-issuer";
import {SubscriptionService} from "../services/subscription.service";
import {ClientService} from "../services/client.service";
import {Client} from "../entity/client.entity";
import {FailedLoginService} from "./failed-login.service";
import {Permission} from "./auth.decorator";

/**
 * The `purpose` claim bound into each single-use emailed-link token. A verify-email token and a
 * reset-password token are otherwise byte-identical (`{sub: email}` signed with the user's password
 * hash), so without this claim a link minted for one flow would be accepted by the other — letting a
 * leaked (even already-used) verification link set a new password. Each redemption path accepts only
 * its own purpose (RFC 8725 §3.11, distinct-token-types).
 */
const EMAIL_VERIFICATION_PURPOSE = 'verify-email';
const RESET_PASSWORD_PURPOSE = 'reset-password';

const SecurityContextSchema = yup.object().shape({
    sub: yup.string().required("token is invalid"),
    aud: yup.array().of(yup.string()).required("token is invalid").min(1, "token is invalid"),
    jti: yup.string().required("token is invalid"),
    scope: yup.string().defined(),
    client_id: yup.string().required("token is invalid"),
    tenant_id: yup.string().required("token is invalid").uuid("tenant_id must be a valid UUID"),
    grant_type: yup.string().required("token is invalid"),
    tenant: yup.object().shape({
        id: yup.string().required("token is invalid").uuid("tenant id must be a valid UUID"),
        name: yup.string().required("token is invalid"),
        domain: yup.string().required("token is invalid"),
    }),
});

@Injectable()
export class AuthService {
    private readonly LOGGER = new Logger("AuthService");

    constructor(
        private readonly configService: Environment,
        private readonly securityService: SecurityService,
        private readonly authUserService: AuthUserService,
        private readonly userService: UsersService,
        private readonly technicalTokenService: TechnicalTokenService,
        @Inject(HS256_TOKEN_GENERATOR)
        private readonly hs256TokenGenerator: TokenService,
        @Inject(TOKEN_SIGNING_SERVICE)
        private readonly tokenSigningService: TokenSigner,
        @Inject(TOKEN_VERIFICATION_SERVICE)
        private readonly tokenVerificationService: TokenVerifier,
        private readonly subscriptionService: SubscriptionService,
        private readonly clientService: ClientService,
        private readonly failedLoginService: FailedLoginService,
    ) {
        this.LOGGER = new Logger(AuthService.name);
    }

    /**
     * Validate the email and password.
     *
     * A missing user and a wrong password are reported identically
     * (invalid_grant, never 404) and both perform an argon2 verification so the
     * response time does not reveal whether the account exists — closing the
     * account-enumeration channel and matching RFC 6749 §5.2.
     *
     * After too many wrong passwords for the email it refuses with 429, see FailedLoginService.
     */
    async validate(email: string, password: string): Promise<User> {
        await this.failedLoginService.refuseIfBlocked(email);

        let user: User | null;
        try {
            user = await this.authUserService.findUserByEmail(email);
        } catch {
            user = null;
        }

        const hashToVerify = user ? user.password : await AuthService.enumerationGuardHash();

        let valid = false;
        try {
            valid = await argon2.verify(hashToVerify, password);
        } catch {
            valid = false;
        }

        // The right password of a locked account counts as a wrong one: both get the same answer
        if (!user || !valid || user.locked) {
            await this.failedLoginService.countWrongPassword(email);
        }
        if (!user || !valid) {
            throw OAuthException.invalidGrant('Invalid email or password');
        }
        if (user.locked) {
            throw OAuthException.invalidGrant('Account is locked');
        }
        await this.failedLoginService.acceptRightPassword(email);
        return user;
    }

    /**
     * Validate the password of an email that has an account already, for the sign-up to another
     * tenant. Nobody is signed in there either, so its wrong passwords count like those of validate().
     */
    async validateForSignUp(permission: Permission, email: string, password: string): Promise<User> {
        await this.failedLoginService.refuseIfBlocked(email);

        let user: User;
        try {
            user = await this.userService.findByEmailSecure(permission, email, password);
        } catch (error) {
            if (error instanceof UnauthorizedException) {
                await this.failedLoginService.countWrongPassword(email);
            }
            throw error;
        }
        await this.failedLoginService.acceptRightPassword(email);
        return user;
    }

    /**
     * A stable dummy argon2 hash used to equalize verification time when no user
     * exists. Computed once against a random secret; the password will never
     * match it, so verify() returns false after doing the real hashing work.
     */
    private static enumerationGuardHashPromise: Promise<string> | null = null;

    private static enumerationGuardHash(): Promise<string> {
        if (!AuthService.enumerationGuardHashPromise) {
            AuthService.enumerationGuardHashPromise = argon2.hash(randomUUID() + randomUUID());
        }
        return AuthService.enumerationGuardHashPromise;
    }

    async validateAccessToken(token: string): Promise<Token> {
        try {
            const rawDecoded = decodeJwtPayload(token);

            // Reject tokens missing any required claim before further processing
            const requiredClaims = ['iss', 'sub', 'aud', 'exp', 'iat', 'nbf', 'jti'];
            for (const claim of requiredClaims) {
                if (rawDecoded[claim] === undefined || rawDecoded[claim] === null) {
                    throw new Error(`Missing required claim: ${claim}`);
                }
            }

            // Enforce aud is an array (reject bare strings)
            if (!Array.isArray(rawDecoded.aud)) {
                throw new Error('aud must be a JSON array');
            }

            let decoded = await new ValidationPipe(SecurityContextSchema).transform(
                rawDecoded,
                null,
            );

            // Apply clock skew tolerance for time-based claim validation
            const clockSkew = parseInt(this.configService.get("JWT_CLOCK_SKEW_SECONDS", "30"), 10);
            const verifiedToken = await this.tokenVerificationService.verify(
                token,
                rawDecoded.tenant_id,
                {clockTolerance: clockSkew},
            );
            const payload: Token = verifiedToken.isTechnical ? TechnicalToken.create(verifiedToken) : TenantToken.create(verifiedToken)

            this.LOGGER.log("token verified with public Key");
            if (payload.isTechnicalToken()) {
                if (payload.sub !== "oauth") {
                    throw "Invalid Token";
                }
            } else {
                // Look up user by sub (UUID) instead of by email
                const user = await this.authUserService.findUserById(payload.sub);
                if (user.locked) {
                    throw new UnauthorizedException('Invalid credentials');
                }
                // Populate email, name, and userId on TenantToken from DB lookup
                const tenantToken = payload as TenantToken;
                tenantToken.email = user.email;
                tenantToken.name = user.name;
                tenantToken.userId = user.id;

                // Membership verification for TenantToken
                const membershipCheckEnabled = this.configService.get('MEMBERSHIP_CHECK_ENABLED', true);
                if (membershipCheckEnabled) {
                    try {
                        const isMember = await this.authUserService.isMember(tenantToken.tenant_id, tenantToken.sub);
                        if (!isMember) {
                            // Check subscription fallback for subscribed users
                            const isSubscribed = await this.checkSubscriptionAccess(user, tenantToken.tenant_id);
                            if (!isSubscribed) {
                                this.LOGGER.warn(
                                    `Membership verification failed: sub=${tenantToken.sub}, ` +
                                    `tenant_id=${tenantToken.tenant_id}, jti=${tenantToken.jti}`
                                );
                                throw OAuthException.invalidToken('The access token is invalid or has expired');
                            }
                        }
                    } catch (error) {
                        // Re-throw OAuthException as-is (membership failure)
                        if (error instanceof OAuthException) {
                            throw error;
                        }
                        // Database failure - fail closed with HTTP 503
                        this.LOGGER.error(`Database error during membership verification: ${error.message}`);
                        throw new HttpException('Service temporarily unavailable', 503);
                    }
                }
            }
            return payload;
        } catch (e) {
            this.LOGGER.error("Token Validation Failed: ", e.stack);
            throw OAuthException.invalidToken('The access token is invalid or has expired');
        }
    }

    /**
     * Validate client credentials for confidential clients.
     * Resolves the Client entity by clientId or alias and validates the secret
     * using timing-safe comparison via ClientService.validateClientSecret.
     *
     * Requirements: 2.1, 2.2, 2.4, 2.5, 2.6
     */
    async validateClientCredentials(
        clientId: string,
        clientSecret: string,
    ): Promise<Client> {
        // Resolve Client entity by clientId (UUID) or alias (domain)
        let client: Client;
        try {
            client = await this.clientService.findByClientIdOrAlias(clientId);
        } catch {
            throw OAuthException.invalidClient('Client authentication failed');
        }

        // Public clients cannot authenticate with a secret
        if (client.isPublic) {
            throw OAuthException.invalidClient('Public clients cannot use client_secret');
        }

        // Validate the secret using timing-safe comparison
        const valid = this.clientService.validateClientSecret(client, clientSecret);
        if (!valid) {
            throw OAuthException.invalidClient('Client authentication failed');
        }

        return client;
    }

    /**
     * Validate that a public client exists by its client_id.
     *
     * Per RFC 6749 §6, public clients cannot authenticate with a secret
     * but must still provide a valid client_id so the server can verify
     * the refresh token was issued to that client.
     *
     * Requirements: 2.3, 2.5
     */
    async validatePublicClient(clientId: string): Promise<Client> {
        // Resolve Client entity by clientId (UUID) or alias (domain)
        let client: Client;
        try {
            client = await this.clientService.findByClientIdOrAlias(clientId);
        } catch {
            throw OAuthException.invalidClient('Client authentication failed');
        }

        // Verify the client is marked as public
        if (!client.isPublic) {
            throw OAuthException.invalidClient('Confidential clients must provide client_secret');
        }

        return client;
    }

    createTechnicalToken(client: Client, roles: string[]): TechnicalToken {
        return this.technicalTokenService.createTechnicalToken(client, roles);
    }

    async createTechnicalAccessToken(
        client: Client,
        roles: string[],
        audience?: string[],
    ): Promise<string> {
        return this.technicalTokenService.createTechnicalAccessToken(client, roles, audience);
    }

    /**
     * Create an access token for the user.
     */
    async createUserAccessToken(
        user: User,
        tenant: Tenant,
        scopes: string[] = [],
        roles: string[] = [],
        grant_type: GRANT_TYPES = GRANT_TYPES.PASSWORD,
        audience?: string[],
        clientId?: string,
    ): Promise<{ accessToken: string; scopes: string[] }> {
        if (!user.verified) {
            throw new UnauthorizedException('Email not verified');
        }

        const uniqueScopes = [...new Set(scopes)].sort();
        // Filter offline_access from JWT scope claim per Requirements 7.1, 7.2
        const jwtScopes = uniqueScopes.filter(s => s !== 'offline_access');

        const accessTokenPayload = TenantToken.create({
            sub: user.id,
            tenant: {
                id: tenant.id,
                name: tenant.name,
                domain: tenant.domain,
            },
            roles: [...new Set(roles)].sort(),
            grant_type,
            aud: audience || [this.configService.get("SUPER_TENANT_DOMAIN")],
            jti: randomUUID(),
            nbf: Math.floor(Date.now() / 1000),
            scope: jwtScopes.join(' '),
            client_id: clientId,
            tenant_id: tenant.id,
        });

        const accessToken = await this.tokenSigningService.signForTenant(
            tenant.id,
            accessTokenPayload.asPlainObject(),
            {issuer: tenantIssuer(this.configService.get("ISSUER"), tenant.domain)},
        );

        // Return full scopes (including offline_access) for Token_Response scope field
        return {accessToken, scopes: uniqueScopes};
    }

    /**
     * Create an access token for a subscribed user.
     * This method is specifically for users who are accessing a different tenant than their own.
     */
    async createSubscribedUserAccessToken(
        user: User,
        issuingTenant: Tenant,
        userTenant: Tenant,
        scopes: string[] = [],
        roles: string[] = [],
        grant_type: GRANT_TYPES = GRANT_TYPES.PASSWORD,
        audience?: string[],
        clientId?: string,
    ): Promise<{ accessToken: string; scopes: string[] }> {
        if (!user.verified) {
            throw new UnauthorizedException('Email not verified');
        }

        const uniqueScopes = [...new Set(scopes)].sort();
        // Filter offline_access from JWT scope claim per Requirements 7.1, 7.2
        const jwtScopes = uniqueScopes.filter(s => s !== 'offline_access');

        const accessTokenPayload = TenantToken.create({
            sub: user.id,
            tenant: {
                id: issuingTenant.id,
                name: issuingTenant.name,
                domain: issuingTenant.domain,
            },
            roles: [...new Set(roles)].sort(),
            grant_type,
            aud: audience || [this.configService.get("SUPER_TENANT_DOMAIN")],
            jti: randomUUID(),
            nbf: Math.floor(Date.now() / 1000),
            scope: jwtScopes.join(' '),
            client_id: clientId,
            tenant_id: issuingTenant.id,
        });
        accessTokenPayload.userTenant = {
            id: userTenant.id,
            name: userTenant.name,
            domain: userTenant.domain,
        };

        const accessToken = await this.tokenSigningService.signForTenant(
            issuingTenant.id,
            accessTokenPayload.asPlainObject(),
            {issuer: tenantIssuer(this.configService.get("ISSUER"), issuingTenant.domain)},
        );

        // Return full scopes (including offline_access) for Token_Response scope field
        return {accessToken, scopes: uniqueScopes};
    }

    /**
     * Create a verification token for the user.
     */
    async createVerificationToken(user: User): Promise<string> {
        const payload: EmailVerificationToken = {
            sub: user.email,
            purpose: EMAIL_VERIFICATION_PURPOSE,
        };
        return this.hs256TokenGenerator.sign(payload, {
            secret: user.password,
            expiresIn: this.configService.get("TOKEN_VERIFICATION_EXPIRATION_TIME"),
        });
    }

    /**
     * Verify the user's email. A good link may be opened again: the address is verified, so that
     * is a success too, even after the link has expired.
     */
    async verifyEmail(token: string): Promise<boolean> {
        let payload: EmailVerificationToken & { exp?: number };
        try {
            payload = this.hs256TokenGenerator.decode(token) as EmailVerificationToken;
            const user: User = await this.authUserService.findUserByEmail(payload.sub);
            payload = await this.hs256TokenGenerator.verify(token, {
                secret: user.password,
                ignoreExpiration: true,
            }) as EmailVerificationToken & { exp?: number };
        } catch (exception: any) {
            throw new UnauthorizedException('Invalid token');
        }

        // Reject a token minted for another flow (e.g. a reset-password link) replayed here.
        if (payload.purpose !== EMAIL_VERIFICATION_PURPOSE) {
            this.LOGGER.warn('Rejected an emailed-link token at verify-email: wrong purpose');
            throw new UnauthorizedException('Invalid token');
        }

        const authContext = await this.securityService.getUserAuthContext(
            payload.sub,
        );
        const permission = this.securityService.createPermission(authContext);

        const user: User = await this.userService.findByEmail(
            permission,
            payload.sub,
        );
        if (user.verified) {
            return true;
        }
        if (!payload.exp || payload.exp <= Math.floor(Date.now() / 1000)) {
            throw new ExpiredTokenException();
        }

        await this.userService.updateVerified(permission, user.id, true);

        return true;
    }

    /**
     * The alias of the client an email link is for, or null if the server doesn't know the client.
     * The value comes from an address or a request body, so only a known one goes on into an email
     * or a redirect.
     */
    async knownClientAlias(clientId: unknown): Promise<string | null> {
        if (typeof clientId !== 'string' || !clientId) {
            return null;
        }
        try {
            return (await this.clientService.findByClientIdOrAlias(clientId)).alias;
        } catch {
            return null;
        }
    }

    /**
     * The user an emailed token names, before its signature is checked. An address without an
     * account gives the same error as a wrong token: anyone can write an address into a token.
     */
    private async findUserOfToken(payload: { sub?: string } | null): Promise<User> {
        if (!payload?.sub) {
            throw new UnauthorizedException('Invalid token');
        }
        try {
            return await this.authUserService.findUserByEmail(payload.sub);
        } catch {
            throw new UnauthorizedException('Invalid token');
        }
    }

    /**
     * Create the token of an invitation: one to set the password, but good for days. Nobody waits for it.
     */
    async createInvitationToken(user: User): Promise<string> {
        return this.createResetPasswordToken(user, this.configService.get('TOKEN_INVITATION_EXPIRATION_TIME', '7d'));
    }

    /**
     * Create a reset password token for the user.
     */
    async createResetPasswordToken(
        user: User,
        expiresIn: JwtSignOptions['expiresIn'] = this.configService.get('TOKEN_RESET_PASSWORD_EXPIRATION_TIME'),
    ): Promise<string> {
        const payload: ResetPasswordToken = {
            sub: user.email,
            purpose: RESET_PASSWORD_PURPOSE,
        };

        // Use the user's current password's hash for signing the token.
        // All tokens generated before a successful password change would get invalidated.
        return this.hs256TokenGenerator.sign(payload, {
            secret: user.password,
            expiresIn,
        });
    }

    /**
     * Reset the user's password, and set their name if one is given.
     */
    async resetPassword(token: string, password: string, name?: string): Promise<boolean> {
        // Get the user. A malformed token decodes to null; guard it so the
        // caller gets a clean 401 rather than a 500 from dereferencing null.
        let payload: ResetPasswordToken;
        try {
            payload = this.hs256TokenGenerator.decode(token) as ResetPasswordToken;
        } catch {
            payload = null;
        }
        const user: User = await this.findUserOfToken(payload);

        // The token is signed with the user's current password's hash.
        // A successful password change will invalidate the token.
        payload = null;
        try {
            payload = await this.hs256TokenGenerator.verify(token, {
                secret: user.password,
            }) as ResetPasswordToken;
        } catch (exception: any) {
            throw new UnauthorizedException('Invalid token');
        }

        // Reject a token minted for another flow (e.g. a verify-email link, even an already-used one)
        // replayed here to set a password.
        if (payload.purpose !== RESET_PASSWORD_PURPOSE) {
            this.LOGGER.warn('Rejected an emailed-link token at reset-password: wrong purpose');
            throw new UnauthorizedException('Invalid token');
        }

        const authContext = await this.securityService.getUserAuthContext(
            payload.sub,
        );
        const permission = this.securityService.createPermission(authContext);

        // Password reset via an email link proves email ownership.
        // Auto-verify the email for users who haven't completed verification yet
        // (e.g., newly onboarded customers). For already-verified users this is a no-op.
        if (!user.verified) {
            await this.userService.updateVerified(permission, user.id, true);
        }

        if (name) {
            await this.userService.updateName(permission, user.id, name);
        }
        await this.userService.updatePassword(permission, user.id, password);

        return true;
    }

    /**
     * Create a change email token for the user.
     */
    async createChangeEmailToken(user: User, email: string): Promise<string> {
        const payload: ChangeEmailToken = {
            sub: user.email,
            updatedEmail: email,
        };
        return this.hs256TokenGenerator.sign(payload, {
            secret: this.changeEmailTokenSecret(user),
            expiresIn: this.configService.get("TOKEN_CHANGE_EMAIL_EXPIRATION_TIME")
        });
    }

    /**
     * Signing key for change-email tokens.
     *
     * Binds the password hash (secret, unlike the email address itself) so the
     * token is unforgeable, and the current email so that a successful change —
     * or a password change — invalidates any token issued beforehand.
     */
    private changeEmailTokenSecret(user: User): string {
        return `${user.password}:${user.email}`;
    }

    /**
     * Confirm the user's email change.
     */
    async confirmEmailChange(token: string): Promise<boolean> {
        // Get the user. A malformed token decodes to null; guard it so the
        // caller gets a clean 401 rather than a 500 from dereferencing null.
        let payload: ChangeEmailToken;
        try {
            payload = this.hs256TokenGenerator.decode(token) as ChangeEmailToken;
        } catch {
            payload = null;
        }
        const user: User = await this.findUserOfToken(payload);

        payload = null;
        try {
            payload = await this.hs256TokenGenerator.verify(token, {
                secret: this.changeEmailTokenSecret(user),
            }) as ChangeEmailToken;
        } catch (exception: any) {
            throw new UnauthorizedException('Invalid token');
        }

        const authContext = await this.securityService.getUserAuthContext(
            payload.sub,
        );
        const permission = this.securityService.createPermission(authContext);

        await this.userService.updateEmail(
            permission,
            user.id,
            payload.updatedEmail,
        );

        return true;
    }

    public decodeToken(token: string): any {
        return decodeJwtPayload(token);
    }

    /**
     * Check if a user has subscription-based access to a tenant.
     * This is used as a fallback when the user is not a direct member of the tenant.
     * @param user The user entity (already fetched from DB)
     * @param tenantId The tenant ID to check subscription access for
     * @returns true if the user has subscription-based access, false otherwise
     */
    private async checkSubscriptionAccess(user: User, tenantId: string): Promise<boolean> {
        const tenant = await this.authUserService.findTenantById(tenantId);
        const permission = this.securityService.createPermissionForTokenIssuance(tenantId);
        return this.subscriptionService.isUserSubscribedToTenant(permission, user, tenant);
    }
}

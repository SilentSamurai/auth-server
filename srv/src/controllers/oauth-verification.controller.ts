/**
 * OAuthVerificationController - Handles OAuth authorization code verification.
 *
 * This controller provides endpoints for:
 * - Verifying authorization codes before token issuance
 * - Validating that auth codes belong to the correct client
 * - Token verification for protected resources
 *
 * It works with OAuthTokenController to complete the authorization code flow.
 */
import {Body, ClassSerializerInterceptor, Controller, Logger, Post, UseFilters, UseInterceptors,} from "@nestjs/common";

import {AuthService} from "../auth/auth.service";
import {ValidationPipe} from "../validation/validation.pipe";
import {ValidationSchema} from "../validation/validation.schema";
import {AuthCodeService} from "../auth/auth-code.service";
import {Token} from "../casl/token-types";
import {AuthUserService} from "../casl/authUser.service";
import {OAuthException} from "../exceptions/oauth-exception";
import {OAuthExceptionFilter} from "../exceptions/filter/oauth-exception.filter";
import {ClientService} from "../services/client.service";

@Controller("api/oauth")
@UseFilters(OAuthExceptionFilter)
@UseInterceptors(ClassSerializerInterceptor)
export class OAuthVerificationController {
    private readonly logger = new Logger(OAuthVerificationController.name);

    constructor(
        private readonly authService: AuthService,
        private readonly authCodeService: AuthCodeService,
        private readonly authUserService: AuthUserService,
        private readonly clientService: ClientService,
    ) {
    }

    @Post("/verify-auth-code")
    async authCode(
        @Body(new ValidationPipe(ValidationSchema.VerifyAuthCodeSchema))
        body: { auth_code: string, client_id: string }
    ) {
        if (!body.client_id) {
            throw OAuthException.invalidRequest("client_id is required");
        }
        const authCodeObj = await this.authCodeService.findByCode(body.auth_code);

        // Reject used or expired authorization codes before any other validation
        // Requirements: 2.3, 2.4, 3.1, 3.4
        if (authCodeObj.used === true) {
            throw OAuthException.invalidGrant("The authorization code has already been used");
        }
        if (authCodeObj.expiresAt < new Date()) {
            throw OAuthException.invalidGrant("The authorization code has expired");
        }

        // Resolve Client entity via ClientService instead of AuthUserService
        // Requirements: 2.4, 5.5
        let client;
        try {
            client = await this.clientService.findByClientIdOrAlias(body.client_id);
        } catch {
            throw OAuthException.invalidClient("Unknown client_id");
        }

        // The code must have been issued to *this* client, not merely to some
        // client in the same tenant. Mirror the token endpoint's exact client_id
        // binding (handleCodeGrant) so a different same-tenant client cannot use
        // this endpoint to read the code's associated user email.
        if (authCodeObj.clientId !== body.client_id) {
            throw OAuthException.invalidGrant("auth_code does not belong to the provided client_id");
        }

        const tenant = client.tenant;
        if (authCodeObj.tenantId !== tenant.id) {
            throw OAuthException.invalidGrant("auth_code does not belong to the provided client_id");
        }
        const user = await this.authUserService.findUserById(authCodeObj.userId);
        return {
            authentication_code: body.auth_code,
            status: true,
            email: user.email,
        };
    }

    @Post("/verify")
    async verifyAccessToken(
        @Body(new ValidationPipe(ValidationSchema.VerifyTokenSchema))
        body: {
            access_token: string;
            client_id: string;
            client_secret: string;
        },
    ): Promise<object> {
        // Validate client credentials and get the Client entity
        // Requirements: 2.1, 2.4
        const client = await this.authService.validateClientCredentials(
            body.client_id,
            body.client_secret,
        );

        const securityContext: Token = await this.authService.validateAccessToken(body.access_token);

        // Tenant isolation, mirroring /api/oauth/introspect: a client may only
        // verify tokens issued by its own tenant. This applies to user tokens
        // and client_credentials tokens alike. Both the tenant_id claim (which
        // selected the verification key) and the tenant object returned to the
        // caller must match. A mismatch is reported exactly like any other
        // invalid token, so callers cannot learn that a token is valid elsewhere.
        const tokenTenantId = OAuthVerificationController.tokenTenantId(securityContext);
        if (
            !tokenTenantId ||
            tokenTenantId !== client.tenantId ||
            securityContext.tenant_id !== client.tenantId
        ) {
            this.logger.warn(
                `Token verification tenant mismatch: token tenant ${tokenTenantId} ` +
                `!= client tenant ${client.tenantId}, jti=${securityContext.jti}`,
            );
            throw OAuthException.invalidToken("The access token is invalid or has expired");
        }
        return securityContext;
    }

    private static tokenTenantId(token: Token): string | undefined {
        if (token.isTenantToken()) {
            return token.asTenantToken().tenant?.id;
        }
        if (token.isTechnicalToken()) {
            return token.asTechnicalToken().tenant?.id;
        }
        return undefined;
    }
}

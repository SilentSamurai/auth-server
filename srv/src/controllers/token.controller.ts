import {
    Body,
    ClassSerializerInterceptor,
    Controller,
    HttpCode,
    Logger,
    Post,
    Req,
    Res,
    UseFilters,
    UseInterceptors,
} from "@nestjs/common";
import {Request as ExpressRequest, Response} from "express";

import {AuthService} from "../auth/auth.service";
import {ValidationPipe} from "../validation/validation.pipe";
import {ValidationSchema} from "../validation/validation.schema";
import {AuthCodeService} from "../auth/auth-code.service";
import {GRANT_TYPES} from "../casl/grant-types";
import {AuthUserService} from "../casl/authUser.service";
import {TokenIssuanceService} from "../auth/token-issuance.service";
import {OAuthException} from "../exceptions/oauth-exception";
import {OAuthExceptionFilter} from "../exceptions/filter/oauth-exception.filter";
import {User} from "../entity/user.entity";
import {CryptUtil} from "../util/crypt.util";
import {parseBasicAuthHeader} from "../util/http.util";
import {Client} from "../entity/client.entity";
import {ClientService} from "../services/client.service";
import {CorsOriginService} from "../services/cors-origin.service";
import {ResourceIndicatorValidator} from "../auth/resource-indicator.validator";
import {familyIdOfCode, RefreshTokenService} from "../auth/refresh-token.service";
import {AuthCode} from "../entity/auth_code.entity";
import {SecurityEventLogger} from "../security/security-event-logger.service";

const logger = new Logger("TokenController");

@Controller("api/oauth")
@UseFilters(OAuthExceptionFilter)
@UseInterceptors(ClassSerializerInterceptor)
export class TokenController {
    constructor(
        private readonly authService: AuthService,
        private readonly authCodeService: AuthCodeService,
        private readonly authUserService: AuthUserService,
        private readonly tokenIssuanceService: TokenIssuanceService,
        private readonly clientService: ClientService,
        private readonly refreshTokenService: RefreshTokenService,
        private readonly corsOriginService: CorsOriginService,
        private readonly securityEventLogger: SecurityEventLogger,
    ) {
    }

    @HttpCode(200)
    @Post("/token")
    async oauthToken(
        @Req() req: ExpressRequest,
        @Res({passthrough: true}) res: Response,
        @Body() body: any,
    ): Promise<any> {
        let clientId = body.client_id;
        let clientSecret = body.client_secret;
        const basicCredentials = parseBasicAuthHeader(req.headers.authorization);
        if (basicCredentials) {
            clientId = basicCredentials.username;
            clientSecret = basicCredentials.password;
        }
        body.client_id = clientId;
        body.client_secret = clientSecret;

        const origin = req.headers.origin;
        if (origin && clientId) {
            try {
                if (await this.corsOriginService.isOriginAllowedForClient(origin, clientId)) {
                    res.setHeader("Access-Control-Allow-Origin", origin);
                    res.setHeader("Access-Control-Allow-Credentials", "true");
                    res.setHeader("Vary", "Origin");
                }
            } catch {
            }
        }

        switch (body.grant_type) {
            case GRANT_TYPES.CODE:
                return this.handleCodeGrant(body);
            case GRANT_TYPES.PASSWORD:
                return this.handlePasswordGrant(body);
            case GRANT_TYPES.CLIENT_CREDENTIALS:
                return this.handleClientCredentialsGrant(body);
            case GRANT_TYPES.REFRESH_TOKEN:
                return this.handleRefreshTokenGrant(body);
            default:
                throw OAuthException.unsupportedGrantType("grant type not recognised.");
        }
    }

    @Post("/exchange")
    async exchangeAccessToken(
        @Body(new ValidationPipe(ValidationSchema.ExchangeTokenSchema))
        body: {
            access_token: string;
            client_id: string;
            client_secret: string;
        },
    ): Promise<object> {
        let tenantToken = await this.authService.validateAccessToken(body.access_token);
        if (tenantToken.grant_type !== GRANT_TYPES.PASSWORD) {
            throw OAuthException.invalidGrant("The grant type of the source token is not permitted for exchange");
        }

        const client = await this.authService.validateClientCredentials(
            body.client_id,
            body.client_secret,
        );

        const user = await this.authUserService.findUserByEmail(
            tenantToken.asTenantToken().email,
        );

        const tenant = client.tenant;

        return this.tokenIssuanceService.issueToken(user, tenant);
    }

    private async handleCodeGrant(body: any): Promise<any> {
        let validationPipe = new ValidationPipe(
            ValidationSchema.CodeGrantSchema,
        );
        await validationPipe.transform(body, null);

        let authCode: AuthCode;
        try {
            authCode = await this.authCodeService.redeemAuthCode(body.code);
        } catch (refusal) {
            await this.revokeTokensOfUsedCode(body);
            throw refusal;
        }
        await this.checkCodeGrantRequest(body, authCode);

        const user = await this.authUserService.findUserById(authCode.userId);
        const tenant = await this.authUserService.findTenantById(authCode.tenantId);

        return this.tokenIssuanceService.issueToken(user, tenant, {
            subscriberTenantHint: authCode.subscriberTenantHint,
            // What the user agreed to. The token request of this grant has no scope of its own (RFC 6749 §4.1.3)
            requestedScope: authCode.scope,
            nonce: authCode.nonce ?? undefined,
            sid: authCode.sid ?? undefined,
            grant_type: GRANT_TYPES.CODE,
            requireAuthTime: authCode.requireAuthTime,
            resource: authCode.resource ?? undefined,
            oauthClientId: authCode.clientId,
            familyId: familyIdOfCode(authCode.code),
        });
    }

    /**
     * RFC 6749 §4.1.2: when a code is used a second time, the refresh tokens of its first use are revoked, because either of
     * the two requests may come from a thief. Only a request that could have redeemed the code itself does this. Otherwise
     * anyone who finds a used code, in a log for example, could end the user's sign-in.
     */
    private async revokeTokensOfUsedCode(body: any): Promise<void> {
        const authCode = await this.authCodeService.findUsedCode(body.code);
        if (!authCode) {
            return;
        }
        try {
            await this.checkCodeGrantRequest(body, authCode);
        } catch (error) {
            logger.warn(`Used auth code presented again by a request that fails the checks, nothing is revoked (client_id '${authCode.clientId}'): ${error.message}`);
            return;
        }

        const familyId = familyIdOfCode(authCode.code);
        this.securityEventLogger.authCodeReplayDetected({
            familyId,
            clientId: authCode.clientId,
            userId: authCode.userId,
            tenantId: authCode.tenantId,
        });
        await this.refreshTokenService.revokeFamily(familyId);
    }

    /** Checks that the request comes from the client that the code was issued to. Throws if not. */
    private async checkCodeGrantRequest(body: any, authCode: AuthCode): Promise<void> {
        if (body.client_id !== authCode.clientId) {
            logger.warn(`Auth code grant mismatch: stored client_id '${authCode.clientId}' does not match request client_id '${body.client_id}'`);
            throw OAuthException.invalidGrant("The authorization code was not issued to this client or the client_id is invalid.");
        }

        // RFC 6749 §4.1.3: the server must authenticate confidential clients at the token endpoint.
        // Without this, a stolen authorization code (the client_id and redirect_uri are public, carried
        // in every sign-in URL) could be redeemed by an attacker who never held the client_secret.
        // Public clients hold no secret, so the client_id is sufficient for them. On failure, §5.2
        // requires invalid_client. The secret may arrive in the body or via HTTP Basic (§2.3.1), both
        // already normalised into body.client_secret by oauthToken().
        const client = await this.clientService.findByClientIdOrAlias(body.client_id);
        if (!client.isPublic) {
            if (!body.client_secret || !this.clientService.validateClientSecret(client, body.client_secret)) {
                logger.warn(`Auth code grant: client authentication failed for confidential client_id '${body.client_id}'`);
                throw OAuthException.invalidClient("Client authentication failed");
            }
        }

        if (authCode.redirectUri) {
            if (!body.redirect_uri) {
                throw OAuthException.invalidGrant(
                    'The redirect_uri parameter is required when it was included in the authorization request'
                );
            }
            if (body.redirect_uri !== authCode.redirectUri) {
                throw OAuthException.invalidGrant(
                    'The redirect_uri does not match the value used in the authorization request'
                );
            }
        }

        if (authCode.codeChallenge) {
            if (!body.code_verifier) {
                throw OAuthException.invalidGrant("code_verifier is required when code_challenge was provided in the authorization request");
            }
            const generatedChallenge = CryptUtil.generateCodeChallenge(body.code_verifier, authCode.method);
            if (generatedChallenge !== authCode.codeChallenge) {
                throw OAuthException.invalidGrant("The authorization code is invalid or the code verifier does not match");
            }
        } else if (body.code_verifier) {
            // RFC 9700 §4.8: a code_verifier presented for an authorization code that was issued
            // without a code_challenge signals a PKCE downgrade / login-CSRF attempt. The verifier
            // must have a matching stored challenge, so refuse rather than silently ignore it.
            logger.warn(`PKCE downgrade rejected: code_verifier presented for an authorization code issued without a code_challenge (client_id '${body.client_id}')`);
            throw OAuthException.invalidGrant("A code_verifier was presented but the authorization code was issued without a code_challenge");
        }
    }

    private async handlePasswordGrant(body: any): Promise<any> {
        let validationPipe = new ValidationPipe(
            ValidationSchema.PasswordGrantSchema,
        );
        await validationPipe.transform(body, null);

        logger.warn(`Password grant requested by client_id '${body.client_id}'. The password grant is deprecated per OAuth 2.1.`);

        let client: Client;
        try {
            client = await this.clientService.findByClientIdOrAlias(body.client_id);
        } catch {
            throw OAuthException.unauthorizedClient('The password grant is not permitted for this client');
        }

        if (!client.allowPasswordGrant) {
            throw OAuthException.unauthorizedClient('The password grant is not permitted for this client');
        }

        // RFC 6749 §4.3.2 requires confidential clients (and clients issued
        // credentials) to authenticate at the token endpoint. Public clients
        // cannot safely hold a secret, so client_id is sufficient for them.
        if (!client.isPublic) {
            if (!body.client_secret || !this.clientService.validateClientSecret(client, body.client_secret)) {
                throw OAuthException.invalidClient('Client authentication failed');
            }
        }

        const user: User = await this.authService.validate(
            body.username,
            body.password
        );

        const tenant = client.tenant;

        const resource = await this.validateResourceForTokenRequest(body.resource, body.client_id);

        return this.tokenIssuanceService.issueToken(user, tenant, {
            subscriberTenantHint: body.subscriber_tenant_hint,
            requestedScope: body.scope,
            grant_type: GRANT_TYPES.PASSWORD,
            resource,
            oauthClientId: body.client_id,
        });
    }

    private async handleClientCredentialsGrant(body: any): Promise<any> {
        let validationPipe = new ValidationPipe(
            ValidationSchema.ClientCredentialGrantSchema,
        );
        await validationPipe.transform(body, null);

        const client: Client =
            await this.authService.validateClientCredentials(
                body.client_id,
                body.client_secret,
            );

        let resource: string | undefined;
        if (body.resource) {
            if (!ResourceIndicatorValidator.isValidResourceUri(body.resource)) {
                throw OAuthException.invalidTarget('The resource parameter must be an absolute URI without a fragment component');
            }

            const allowedResources = client.allowedResources
                ? (typeof client.allowedResources === 'string'
                    ? JSON.parse(client.allowedResources)
                    : client.allowedResources)
                : null;
            ResourceIndicatorValidator.validateResource(body.resource, allowedResources);
            resource = body.resource;
        }

        return this.tokenIssuanceService.issueClientCredentialsToken(
            client,
            body.scope ?? null,
            resource,
        );
    }

    private async handleRefreshTokenGrant(body: any): Promise<any> {
        const validationPipe = new ValidationPipe(
            ValidationSchema.RefreshTokenGrantSchema,
        );
        await validationPipe.transform(body, null);

        let client: Client;
        try {
            client = await this.clientService.findByClientIdOrAlias(body.client_id);
        } catch {
            throw OAuthException.invalidClient('Client authentication failed');
        }

        if (client.isPublic) {
        } else {
            if (!body.client_secret) {
                throw OAuthException.invalidClient('Confidential clients must provide client_secret');
            }
            if (!this.clientService.validateClientSecret(client, body.client_secret)) {
                throw OAuthException.invalidClient('Client authentication failed');
            }
        }

        const resource = await this.validateResourceForTokenRequest(body.resource, body.client_id);

        return this.tokenIssuanceService.refreshToken(
            body.refresh_token,
            client,
            body.scope,
            resource,
            body.client_id,
        );
    }

    private async validateResourceForTokenRequest(
        resource: string | undefined,
        clientId: string,
    ): Promise<string | undefined> {
        if (!resource) {
            return undefined;
        }

        const client = await this.clientService.findByClientIdOrAlias(clientId);
        const allowedResources = client.allowedResources
            ? (typeof client.allowedResources === 'string'
                ? JSON.parse(client.allowedResources)
                : client.allowedResources)
            : null;

        ResourceIndicatorValidator.validateResource(resource, allowedResources);
        return resource;
    }
}

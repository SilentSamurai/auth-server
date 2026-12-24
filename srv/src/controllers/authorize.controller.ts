import {
    Body,
    ClassSerializerInterceptor,
    Controller,
    Get,
    Header,
    HttpStatus,
    Logger,
    Post,
    Query,
    Req,
    Res,
    UseFilters,
    UseInterceptors,
} from "@nestjs/common";
import {Request as ExpressRequest, Response} from "express";

import {User} from "../entity/user.entity";
import {AuthService} from "../auth/auth.service";
import {ValidationPipe} from "../validation/validation.pipe";
import {ValidationSchema} from "../validation/validation.schema";
import {OAuthException} from "../exceptions/oauth-exception";
import {AuthorizeRedirectException} from "../exceptions/authorize-redirect.exception";
import {OAuthExceptionFilter} from "../exceptions/filter/oauth-exception.filter";
import {AuthorizeQueryParams, AuthorizeService} from "../auth/authorize.service";
import {Client} from "../entity/client.entity";
import {LoginSessionService} from "../auth/login-session.service";
import {ConsentService} from "../auth/consent.service";
import {ScopeResolverService} from "../casl/scope-resolver.service";
import {ClientService} from "../services/client.service";
import {Environment} from "../config/environment.service";
import {TenantAmbiguityService, TenantInfo} from "../auth/tenant-ambiguity.service";
import {FirstPartyResolver} from "../auth/first-party-resolver";
import {OFFLINE_ACCESS_SCOPE} from "../auth/offline-access";
import {AppClientAuditLogger} from "../log/app-client-audit.logger";
import {AppService} from "../services/app.service";
import {FlowIdCookieService} from "../auth/flow-id-cookie.service";
import {CsrfTokenService} from "../auth/csrf-token.service";
import {SessionHelperService} from "../auth/session-helper.service";

const logger = new Logger("AuthorizeController");

@Controller("api/oauth")
@UseFilters(OAuthExceptionFilter)
@UseInterceptors(ClassSerializerInterceptor)
export class AuthorizeController {
    constructor(
        private readonly authService: AuthService,
        private readonly authorizeService: AuthorizeService,
        private readonly loginSessionService: LoginSessionService,
        private readonly consentService: ConsentService,
        private readonly scopeResolverService: ScopeResolverService,
        private readonly clientService: ClientService,
        private readonly tenantAmbiguityService: TenantAmbiguityService,
        private readonly firstPartyResolver: FirstPartyResolver,
        private readonly appClientAuditLogger: AppClientAuditLogger,
        private readonly appService: AppService,
        private readonly flowIdCookieService: FlowIdCookieService,
        private readonly csrfTokenService: CsrfTokenService,
        private readonly sessionHelper: SessionHelperService,
    ) {
    }

    @Get("/authorize")
    async authorize(
        @Query() query: AuthorizeQueryParams,
        @Req() req: ExpressRequest,
        @Res() res: Response,
    ): Promise<void> {
        try {
            const validated = await this.authorizeService.validateAuthorizeRequest(query);

            if (query.consent_denied === 'true') {
                return this.sessionHelper.redirectWithError(
                    res,
                    validated.redirectUri,
                    'access_denied',
                    'The user denied the authorization request.',
                    validated.state,
                );
            }

            // OIDC Core 1.0 §3.1.2.1: max_age=0 is equivalent to prompt=login
            const asksForLogin = validated.prompt === 'login' || Number(validated.maxAge) === 0;
            const session = await this.sessionHelper.resolveSession(req, asksForLogin ? undefined : validated.maxAge);
            const needsLogin = this.flowIdCookieService.needsFreshLogin(req, res, validated, asksForLogin, session);

            if (query.from_logout === 'true') {
                const flowId = this.flowIdCookieService.mintIfAbsent(req, res);
                return this.sessionHelper.redirectToAuthorizeUI(res, query, validated, 'login', flowId);
            }

            const supportedPrompts = ['none', 'login', 'consent', undefined];
            if (validated.prompt && !supportedPrompts.includes(validated.prompt)) {
                return this.sessionHelper.redirectWithError(
                    res, validated.redirectUri,
                    'invalid_request',
                    `Unsupported prompt value: ${validated.prompt}. Supported values: none, login, consent`,
                    validated.state,
                );
            }

            if (!session || needsLogin) {
                if (validated.prompt === 'none') {
                    return this.sessionHelper.redirectWithError(
                        res, validated.redirectUri, 'login_required', 'No valid session', validated.state,
                    );
                }
                const flowId = this.flowIdCookieService.mintIfAbsent(req, res);
                return this.sessionHelper.redirectToAuthorizeUI(res, query, validated, 'login', flowId);
            }

            const client = await this.clientService.findByClientIdOrAlias(query.client_id!);

            const isFirstParty = this.firstPartyResolver.isFirstParty(client, validated.redirectUri);

            const linkedApp = await this.appService.findByClientId(client.id);
            if (linkedApp) {
                this.appClientAuditLogger.logAuthorizeResolved({
                    appId: linkedApp.id,
                    clientId: client.clientId,
                    alias: client.alias || '',
                    userId: session.userId,
                    correlationId: '',
                });
            }

            // Login asks for the tenant and checks the pick, but a user with a live session does not
            // pass through login, and the hint can be changed in this URL.
            let tenantSelectionRequired = false;
            if (validated.subscriberTenantHint) {
                const isValidHint = await this.tenantAmbiguityService.validateHint(
                    session.userId, client, validated.subscriberTenantHint,
                );
                if (!isValidHint) {
                    logger.warn(`Rejected subscriber_tenant_hint for user ${session.userId} and client ${client.clientId}`);
                    return this.sessionHelper.redirectWithError(
                        res, validated.redirectUri,
                        'invalid_request', 'Invalid subscriber_tenant_hint',
                        validated.state,
                    );
                }
            } else {
                const subscriberTenants = await this.tenantAmbiguityService.findSubscriberTenants(session.userId, client);
                tenantSelectionRequired = subscriberTenants.length > 1;
            }

            // OIDC Core 1.0 §3.1.2.1: prompt=none must not show any UI.
            if (tenantSelectionRequired && validated.prompt === 'none') {
                return this.sessionHelper.redirectWithError(
                    res, validated.redirectUri,
                    'interaction_required',
                    'The user must select a tenant. Send subscriber_tenant_hint to select it without user interaction.',
                    validated.state,
                );
            }

            const resolvedScopes = this.scopeResolverService.resolveScopes(
                validated.scope, client.allowedScopes || 'openid profile email',
            );

            let consentGranted = true;
            // OIDC Core 1.0 §11: offline access always needs the user's consent
            if (!isFirstParty || resolvedScopes.includes(OFFLINE_ACCESS_SCOPE)) {
                const consentCheck = await this.consentService.checkConsent(
                    session.userId, client.clientId, resolvedScopes,
                );
                consentGranted = !consentCheck.consentRequired;
            }

            const skipConfirm = client.tenant?.skipSessionConfirm === true;
            const confirmed = query.session_confirmed === 'true';

            // Only propagate session_confirmed to the consent URL when the
            // session was freshly created by a login in this flow (authTime
            // within 60s). Pre-existing sessions should re-confirm after
            // granting consent.
            const isFreshSession = confirmed && Math.floor(Date.now() / 1000) - session.authTime < 60;

            if (validated.prompt === 'consent') {
                if (!skipConfirm && !confirmed) {
                    const flowId = this.flowIdCookieService.mintIfAbsent(req, res);
                    return this.sessionHelper.redirectToAuthorizeUI(res, query, validated, 'session-confirm', flowId);
                }
                if (!isFreshSession) {
                    query.session_confirmed = undefined;
                }
                const flowId = this.flowIdCookieService.mintIfAbsent(req, res);
                return this.sessionHelper.redirectToAuthorizeUI(res, query, validated, 'consent', flowId);
            }

            if (!consentGranted) {
                if (!isFreshSession) {
                    query.session_confirmed = undefined;
                }
                const flowId = this.flowIdCookieService.mintIfAbsent(req, res);
                return this.sessionHelper.redirectToAuthorizeUI(res, query, validated, 'consent', flowId);
            }

            if (skipConfirm || confirmed) {
                // The token endpoint rejects a code that does not say which of several tenants to use.
                if (tenantSelectionRequired) {
                    const flowId = this.flowIdCookieService.mintIfAbsent(req, res);
                    return this.sessionHelper.redirectToAuthorizeUI(res, query, validated, 'tenant-selection', flowId);
                }
                this.flowIdCookieService.freshLoginUsed(req, res, validated);
                return this.sessionHelper.issueCodeAndRedirect(res, session, client, query, validated);
            }
            const flowId = this.flowIdCookieService.mintIfAbsent(req, res);
            return this.sessionHelper.redirectToAuthorizeUI(res, query, validated, 'session-confirm', flowId);

        } catch (error) {
            if (error instanceof AuthorizeRedirectException) {
                return this.sessionHelper.redirectWithError(
                    res,
                    error.redirectUri,
                    error.errorCode,
                    error.errorDescription,
                    error.state,
                );
            }
            this.flowIdCookieService.clear(res);

            // Browser navigations (Accept: text/html) should see the UI error
            // page rather than a raw JSON body. API/non-HTML clients still get
            // the RFC 6749 §4.1.2.1 JSON 400 response from OAuthExceptionFilter.
            // Never redirect to the client's redirect_uri here — it has not
            // been validated at this phase.
            if (error instanceof OAuthException && this.isHtmlNavigation(req)) {
                return this.sessionHelper.redirectToAuthorizeUIError(
                    res,
                    error.errorCode,
                    error.errorDescription,
                );
            }

            throw error;
        }
    }

    /**
     * What the login, consent and sign-up pages show about the app a client_id belongs to. They
     * ask here because a name in the address could be anybody's. A name need not be unique, the
     * alias is: it starts with the domain of the tenant that owns the client.
     */
    @Get("/client-info")
    @Header('Cache-Control', 'no-store')
    async clientInfo(
        @Query('client_id') clientId?: string,
    ): Promise<{ client_id: string; name: string; login_here: boolean; app_url?: string }> {
        if (typeof clientId !== 'string' || !clientId) {
            throw OAuthException.invalidRequest('client_id is required');
        }
        let client: Client;
        try {
            client = await this.clientService.findByClientIdOrAlias(clientId);
        } catch {
            throw OAuthException.invalidRequest('Unknown client_id');
        }

        const uiCallback = `${String(Environment.get('BASE_URL', '')).replace(/\/+$/, '')}/oauth/callback`;
        const app = await this.appService.findByClientId(client.id);
        return {
            client_id: client.alias,
            // Every tenant's default client has the same name
            name: this.firstPartyResolver.isDefaultClient(client) ? client.tenant.name : client.name || client.alias,
            // Whether this server's own UI can log in with the client, or only the app itself
            login_here: (client.redirectUris || []).includes(uiCallback),
            ...(/^https?:\/\//i.test(app?.appUrl ?? '') ? {app_url: app!.appUrl} : {}),
        };
    }

    private isHtmlNavigation(req: ExpressRequest): boolean {
        const accept = req.headers.accept ?? '';
        return accept.includes('text/html');
    }

    @Post("/login")
    async login(
        @Req() req: ExpressRequest,
        @Res({passthrough: true}) res: Response,
        @Body(new ValidationPipe(ValidationSchema.LoginSchema))
        body: {
            client_id: string;
            password: string;
            email: string;
            csrf_token: string;
            subscriber_tenant_hint?: string;
        },
    ): Promise<{ success: true } | { requires_tenant_selection: true; tenants: TenantInfo[] }> {
        this.csrfTokenService.verifyOrThrow(
            req.signedCookies?.flow_id,
            body.csrf_token,
        );

        const user: User = await this.authService.validate(body.email, body.password);
        // Only after the password was right: this says that the account exists
        if (!user.verified) {
            throw new OAuthException('email_not_verified', 'The email address has not been verified yet', HttpStatus.BAD_REQUEST);
        }

        let client: Client;
        try {
            client = await this.clientService.findByClientIdOrAlias(body.client_id);
        } catch {
            throw OAuthException.invalidClient('Unknown client_id');
        }

        const isDefaultClient = this.firstPartyResolver.isDefaultClient(client);

        if (!isDefaultClient && !body.subscriber_tenant_hint) {
            const subscriberTenants = await this.tenantAmbiguityService.findSubscriberTenants(user.id, client);

            if (subscriberTenants.length > 1) {
                logger.log(`User ${user.email} has ${subscriberTenants.length} subscriber tenants for client ${body.client_id} — requiring selection`);
                return {
                    requires_tenant_selection: true,
                    tenants: subscriberTenants,
                };
            }
        }

        if (body.subscriber_tenant_hint) {
            const isValidHint = await this.tenantAmbiguityService.validateHint(
                user.id,
                client,
                body.subscriber_tenant_hint,
            );
            if (!isValidHint) {
                throw OAuthException.invalidRequest('Invalid subscriber_tenant_hint');
            }
        }

        const tenant = client.tenant;

        const session = await this.loginSessionService.createSession(user.id, tenant.id);

        const durationSeconds = parseInt(
            Environment.get('LOGIN_SESSION_DURATION_SECONDS', '1296000'),
            10,
        );

        res.cookie('sid', session.sid, this.sessionHelper.getSidCookieOptions(durationSeconds));

        return {success: true};
    }
}

import {
    ClassSerializerInterceptor,
    Controller,
    Get,
    Header,
    Logger,
    Query,
    Req,
    Res,
    UnauthorizedException,
    UseFilters,
    UseInterceptors,
} from "@nestjs/common";
import {Request as ExpressRequest, Response} from "express";

import {OAuthExceptionFilter} from "../exceptions/filter/oauth-exception.filter";
import {LoginSessionService} from "../auth/login-session.service";
import {AuthUserService} from "../casl/authUser.service";
import {Environment} from "../config/environment.service";
import {ClientService} from "../services/client.service";
import {IdTokenHintValidator} from "../auth/id-token-hint.validator";
import {CsrfTokenService} from "../auth/csrf-token.service";
import {FlowIdCookieService} from "../auth/flow-id-cookie.service";
import {TenantAmbiguityService, TenantInfo} from "../auth/tenant-ambiguity.service";
import {LoginSession} from "../entity/login-session.entity";
import {OAuthException} from "../exceptions/oauth-exception";
import {decodeJwtComplete} from "../core/jwt-decode";
import {idTokenHintAlgorithmsForClient} from "../core/signing-algorithms";
import {Client} from "../entity/client.entity";

const logger = new Logger("SessionController");

@Controller("api/oauth")
@UseFilters(OAuthExceptionFilter)
@UseInterceptors(ClassSerializerInterceptor)
export class SessionController {
    constructor(
        private readonly loginSessionService: LoginSessionService,
        private readonly authUserService: AuthUserService,
        private readonly clientService: ClientService,
        private readonly idTokenHintValidator: IdTokenHintValidator,
        private readonly tenantAmbiguityService: TenantAmbiguityService,
        private readonly flowIdCookieService: FlowIdCookieService,
        private readonly csrfTokenService: CsrfTokenService,
    ) {
    }

    @Get("/session-info")
    @Header('Cache-Control', 'no-store')
    async sessionInfo(
        @Req() req: ExpressRequest,
    ): Promise<{ email: string }> {
        const session = await this.requireSession(req);
        const user = await this.authUserService.findUserById(session.userId);
        return {email: user.email};
    }

    /**
     * The tenants the session's user can pick from to log in to a client. The UI shows them when
     * GET /authorize redirects to view=tenant-selection.
     */
    @Get("/session-tenants")
    @Header('Cache-Control', 'no-store')
    async sessionTenants(
        @Req() req: ExpressRequest,
        @Query('client_id') clientId?: string,
    ): Promise<{ tenants: TenantInfo[] }> {
        const session = await this.requireSession(req);
        if (!clientId) {
            throw OAuthException.invalidRequest('client_id is required');
        }

        let client: Client;
        try {
            client = await this.clientService.findByClientIdOrAlias(clientId);
        } catch {
            throw OAuthException.invalidRequest('Unknown client_id');
        }

        return {tenants: await this.tenantAmbiguityService.findSubscriberTenants(session.userId, client)};
    }

    private async requireSession(req: ExpressRequest): Promise<LoginSession> {
        const sid = (req as any).signedCookies?.sid;
        if (!sid) {
            throw new UnauthorizedException('No session');
        }

        const session = await this.loginSessionService.findSessionBySid(sid);
        if (!session) {
            throw new UnauthorizedException('Session expired');
        }
        return session;
    }

    /**
     * GET /api/oauth/logout — the end_session_endpoint (OIDC RP-Initiated Logout 1.0).
     *
     * Checks the request and hands over to the logout page of the UI, which ends the session with
     * POST /api/oauth/logout. The page gets the csrf_token for that request here, the way the login page gets it
     * from GET /authorize, so it also comes here without any parameter when the user opens it directly.
     *
     * The page asks the user first unless `confirmed` is set (§2: the OP MUST ask if there is no id_token_hint or if
     * the ID token does not belong to the current session). Without that question a link on any site could
     * sign the user out.
     */
    @Get("/logout")
    async rpInitiatedLogout(
        @Query() query: { post_logout_redirect_uri?: string; state?: string; id_token_hint?: string; client_id?: string },
        @Req() req: ExpressRequest,
        @Res() res: Response,
    ): Promise<void> {
        res.set('Cache-Control', 'no-store');
        try {
            const params = await this.validateLogoutRequest(req, query);
            params.set('csrf_token', this.csrfTokenService.computeFromFlowId(this.flowIdCookieService.mintIfAbsent(req, res)));
            res.redirect(302, `${Environment.get('BASE_URL', '')}/logout?${params.toString()}`);
        } catch (error) {
            // A person sees the error on the logout page. It is never sent to the client: its address is not validated.
            if (error instanceof OAuthException && (req.headers.accept ?? '').includes('text/html')) {
                logger.warn(`Logout request refused: ${error.errorDescription}`);
                res.redirect(302, `${Environment.get('BASE_URL', '')}/logout?error=${error.errorCode}`);
                return;
            }
            throw error;
        }
    }

    /** The validated parameters for the logout page. Throws invalid_request for a request that cannot be carried out. */
    private async validateLogoutRequest(
        req: ExpressRequest,
        {post_logout_redirect_uri, state, id_token_hint, client_id}: {
            post_logout_redirect_uri?: string; state?: string; id_token_hint?: string; client_id?: string
        },
    ): Promise<URLSearchParams> {
        let client: Client | null = client_id ? await this.clientService.findLogoutClient(client_id) : null;
        let hint: Record<string, any> | null = null;

        if (id_token_hint) {
            const aud = [].concat(decodeJwtComplete(id_token_hint).payload.aud ?? []);
            client = client ?? await this.findClientOfAudience(aud);
            // Validate the id_token_hint signature, algorithm and audience. The audience is the client_id that the
            // client signed in with: its clientId or its alias.
            hint = (await this.idTokenHintValidator.validate(
                id_token_hint,
                aud.includes(client.alias) ? client.alias : client.clientId,
                idTokenHintAlgorithmsForClient(client.idTokenSignedResponseAlg),
            )).payload;
        }

        const params = new URLSearchParams();
        if (client) {
            params.set('client_id', client.clientId);
        }
        if (post_logout_redirect_uri) {
            await this.clientService.resolvePostLogoutRedirect(client?.clientId, post_logout_redirect_uri, state);
            params.set('post_logout_redirect_uri', post_logout_redirect_uri);
        }
        if (state) {
            params.set('state', state);
        }

        const sid = (req as any).signedCookies?.sid;
        const session = sid ? await this.loginSessionService.findSessionBySid(sid) : null;
        if (!session || (hint && hint.sub === session.userId && (!hint.sid || hint.sid === session.sid))) {
            params.set('confirmed', 'true');
        }
        return params;
    }

    private async findClientOfAudience(aud: string[]): Promise<Client> {
        for (const candidate of aud) {
            try {
                return await this.clientService.findByClientIdOrAlias(candidate);
            } catch {
                // Not a client: try the next audience
            }
        }
        throw OAuthException.invalidRequest('The id_token_hint does not name a known client as its audience');
    }
}

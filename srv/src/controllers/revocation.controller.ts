import {Body, Controller, Get, Header, HttpCode, Post, Req, Res, UseGuards} from '@nestjs/common';
import {Request, Response} from 'express';
import {TokenRevocationService} from '../auth/token-revocation.service';
import {JwtAuthGuard} from '../auth/jwt-auth.guard';
import {CurrentTenantId} from '../auth/auth.decorator';
import {OAuthException} from '../exceptions/oauth-exception';
import {Environment} from '../config/environment.service';
import {AuthService} from '../auth/auth.service';
import {CsrfTokenService} from '../auth/csrf-token.service';
import {FlowIdCookieService} from '../auth/flow-id-cookie.service';
import {ClientService} from '../services/client.service';
import {Token} from '../casl/token-types';
import {ExtractJwt} from 'passport-jwt';

/**
 * RFC 7009 Token Revocation and Logout endpoints.
 */
@Controller('api/oauth')
export class RevocationController {
    constructor(
        private readonly revocationService: TokenRevocationService,
        private readonly authService: AuthService,
        private readonly csrfTokenService: CsrfTokenService,
        private readonly clientService: ClientService,
    ) {
    }

    /**
     * POST /api/oauth/revoke
     *
     * Revokes a refresh token and its entire family.
     * Tenant is derived from the authenticated security context.
     *
     * Body:
     *   - `token`           (required) — the token string to revoke
     *   - `token_type_hint` (optional) — hint about the token type
     *
     * Returns HTTP 200 with `{}` for all requests where auth succeeds.
     */
    @Post('revoke')
    @UseGuards(JwtAuthGuard)
    @HttpCode(200)
    @Header('Cache-Control', 'no-store')
    @Header('Pragma', 'no-cache')
    async revoke(
        @CurrentTenantId() tenantId: string,
        @Body() body: { token?: string; token_type_hint?: string },
    ): Promise<Record<string, never>> {
        if (!body.token || body.token.trim() === '') {
            throw OAuthException.invalidRequest('The "token" parameter is required');
        }

        await this.revocationService.revoke(tenantId, body.token);
        return {};
    }

    /**
     * POST /api/oauth/logout
     *
     * Invalidates the server-side login session and revokes the refresh token family.
     *
     * Authentication rules:
     *   - Valid Bearer JWT present → use tenant from token, proceed with logout → 200
     *   - No valid JWT, session of the signed `sid` cookie → a `csrf_token` is required → 200, or 403 without one
     *   - No valid JWT, `sid` in the body of a caller without cookies → sid-only logout → 200
     *   - Neither JWT nor sid → 400 (bad request — nothing to identify the session)
     *
     * CSRF enforcement (Req 7.4, 12.1–12.4):
     *   - The browser attaches the `sid` cookie by itself, so a request that relies on it must also prove that
     *     it comes from a page of the auth server: with the `csrf_token` bound to the signed `flow_id` cookie,
     *     which GET /authorize and GET /logout hand to that page. The `sid` is then resolved exclusively
     *     from the signed `sid` cookie — any `sid` value in the body is ignored.
     *   - No other site can attach a Bearer token, so a valid one needs no `csrf_token`. A leftover `flow_id`
     *     cookie of an unfinished sign-in makes no difference.
     *   - A `csrf_token` that is sent is always verified.
     *
     * With `post_logout_redirect_uri` and `client_id` the answer contains the address to send the user to, if the
     * client registered it (OIDC RP-Initiated Logout 1.0 §3). If it did not, the request is refused (400) and
     * nothing is ended.
     *
     * Logout remains idempotent (Req 12.7): a second POST after a successful
     * logout is a no-op and still returns 200.
     *
     * Does not return 401 — logout is idempotent and we don't gate it on session validity.
     * The sid cookie is cleared in the response on 200, unless it belongs to another session than the one ended.
     */
    @Post('logout')
    @HttpCode(200)
    @Header('Cache-Control', 'no-store')
    @Header('Pragma', 'no-cache')
    async logout(
        @Req() req: Request,
        @Res({passthrough: true}) res: Response,
        @Body() body: {
            refresh_token?: string;
            sid?: string;
            csrf_token?: string;
            client_id?: string;
            post_logout_redirect_uri?: string;
            state?: string;
        },
    ): Promise<{ post_logout_redirect_uri?: string }> {
        const redirectTo = body.post_logout_redirect_uri
            ? await this.clientService.resolvePostLogoutRedirect(body.client_id, body.post_logout_redirect_uri, body.state)
            : undefined;

        const bearer = await this.resolveBearer(req);
        const flowIdCookie: string | undefined = (req as any).signedCookies?.[FlowIdCookieService.COOKIE_NAME] || undefined;
        const sidCookie: string | undefined = (req as any).signedCookies?.sid || undefined;
        const reliesOnCookies = !bearer && (!!flowIdCookie || (!!sidCookie && !body.sid));

        let sid = body.sid ?? sidCookie;
        if (reliesOnCookies || body.csrf_token !== undefined) {
            // Throws ForbiddenException (403) on missing/invalid token, before any
            // session invalidation side-effect.
            this.csrfTokenService.verifyOrThrow(flowIdCookie, body.csrf_token);
            sid = sidCookie; // Req 7.4. Without it the session is over already.
        } else if (!bearer && !sid) {
            throw OAuthException.invalidRequest('A Bearer token or sid is required to logout');
        }

        const tenantId = bearer?.isTenantToken() ? bearer.asTenantToken().tenant?.id ?? null : null;
        await this.revocationService.logout(tenantId, body.refresh_token, sid);

        // Clear the sid cookie. The cookie of another session stays: that session is still alive.
        if (!sidCookie || sidCookie === sid) {
            res.cookie('sid', '', {
                signed: true,
                httpOnly: true,
                secure: String(Environment.get('BASE_URL', '')).startsWith('https'),
                sameSite: 'lax' as const,
                path: '/api/oauth',
                maxAge: 0,
            });
        }

        return redirectTo ? {post_logout_redirect_uri: redirectTo} : {};
    }

    /** The valid Bearer token of the request, or null if it is absent or invalid. */
    private async resolveBearer(req: Request): Promise<Token | null> {
        const rawToken = ExtractJwt.fromAuthHeaderAsBearerToken()(req as any);
        if (!rawToken) {
            return null;
        }
        try {
            return await this.authService.validateAccessToken(rawToken);
        } catch {
            return null;
        }
    }

    /**
     * GET /api/oauth/revoke
     *
     * Returns 405 Method Not Allowed. Revocation requires POST.
     */
    @Get('revoke')
    @HttpCode(405)
    @Header('Allow', 'POST')
    getRevoke(): { error: string; error_description: string } {
        return {
            error: 'method_not_allowed',
            error_description: 'Use POST to revoke tokens.',
        };
    }
}

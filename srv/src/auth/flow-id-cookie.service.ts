/**
 * FlowIdCookieService — manages the `flow_id` cookie lifecycle for the
 * unified OAuth authorization flow.
 *
 * The `flow_id` cookie is a signed, HttpOnly, SameSite=Lax UUID that is
 * minted on the first `/api/oauth/authorize` hit (when absent) and kept
 * stable for the life of a single authorization flow. It binds a
 * stateless CSRF token (`HMAC-SHA256(COOKIE_SECRET, flow_id)`) across
 * every UI redirect (login, consent, session-confirm) and every
 * state-changing POST in that flow, without requiring any DB storage.
 *
 * Cookie options mirror `sid` (same path `/api/oauth`, same SameSite,
 * same HttpOnly, same signed, same `secure` gating on `BASE_URL` scheme).
 *
 * Requirements: 5.10, 5.11, 5.14, 12.6
 */
import {Injectable} from "@nestjs/common";
import {Request as ExpressRequest, Response} from "express";
import * as crypto from "crypto";

import {Environment} from "../config/environment.service";
import {LoginSession} from "../entity/login-session.entity";

/** An open authorization request that needs a new login. */
interface FreshLoginRequest {
    /** Names the request, see freshLoginKey() */
    key: string;
    /** The session the browser had when the request came in. It never counts as the new login. */
    sid: string;
    /** When the request came in, in seconds like LoginSession.authTime */
    since: number;
}

@Injectable()
export class FlowIdCookieService {
    static readonly COOKIE_NAME = "flow_id";
    /** 15 minutes — long enough for login + consent, short enough to bound replay risk. */
    static readonly TTL_MS = 15 * 60 * 1000;
    /** Scoped to the OAuth endpoints so the cookie never leaks to unrelated paths. */
    static readonly COOKIE_PATH = "/api/oauth";
    static readonly FRESH_LOGIN_COOKIE_NAME = "fresh_login";
    /** Longer than a flow: a request left open must still need its login after flow_id has expired. */
    static readonly FRESH_LOGIN_TTL_MS = 24 * 60 * 60 * 1000;
    /** Keeps the cookie small. The oldest request gives way. */
    static readonly MAX_FRESH_LOGIN_REQUESTS = 5;

    constructor(private readonly env: Environment) {
    }

    /**
     * Return the current flow id if the signed `flow_id` cookie is present,
     * otherwise mint a new UUIDv4, set it as a signed cookie with a 15-minute
     * TTL, and return the newly-minted value.
     *
     * Reused on subsequent `/authorize` hits within the same flow to avoid
     * rotating CSRF tokens between login, consent, and session-confirm.
     */
    mintIfAbsent(req: ExpressRequest, res: Response): string {
        const existing = (req as any).signedCookies?.[FlowIdCookieService.COOKIE_NAME];
        if (typeof existing === "string" && existing.length > 0) {
            return existing;
        }
        const flowId = crypto.randomUUID();
        res.cookie(
            FlowIdCookieService.COOKIE_NAME,
            flowId,
            this.cookieOptions(FlowIdCookieService.TTL_MS),
        );
        return flowId;
    }

    /**
     * Clear the `flow_id` cookie. Called on every external-client redirect
     * (success or OAuth error) to terminate the flow's CSRF context.
     */
    clear(res: Response): void {
        res.cookie(
            FlowIdCookieService.COOKIE_NAME,
            "",
            this.cookieOptions(0),
        );
    }

    /**
     * Whether an authorization request still needs a new login: it asked for one (OIDC Core
     * §3.1.2.1, `prompt=login`) and the user has not logged in since.
     *
     * The first time a request asks, it is noted in a signed cookie with the session the browser
     * has at that moment. From then on only a session from a later login satisfies the request,
     * also when it comes back without `prompt=login`: the address is under the user's control,
     * the cookie is not. Call freshLoginUsed() when the request gets its code.
     */
    needsFreshLogin(
        req: ExpressRequest,
        res: Response,
        request: { clientId: string; state: string },
        asked: boolean,
        session: LoginSession | null,
    ): boolean {
        const key = this.freshLoginKey(request);
        const open = this.freshLoginRequests(req);
        const known = open.find(entry => entry.key === key);
        if (known) {
            return !session || session.sid === known.sid || session.authTime < known.since;
        }
        if (!asked) {
            return false;
        }
        this.saveFreshLoginRequests(res, [
            ...open,
            {key, sid: session?.sid ?? "", since: Math.floor(Date.now() / 1000)},
        ]);
        return true;
    }

    /** Forget a request once it got its code, so that repeating it needs another login. */
    freshLoginUsed(req: ExpressRequest, res: Response, request: { clientId: string; state: string }): void {
        const key = this.freshLoginKey(request);
        const open = this.freshLoginRequests(req);
        const others = open.filter(entry => entry.key !== key);
        if (others.length < open.length) {
            this.saveFreshLoginRequests(res, others);
        }
    }

    /**
     * A request is recognised by its client and `state`. The app compares `state` with the value it
     * sent (RFC 6749 §10.12), so a request with another one is of no use to anybody.
     */
    private freshLoginKey(request: { clientId: string; state: string }): string {
        return crypto.createHash("sha256")
            .update(`${request.clientId} ${request.state}`)
            .digest("base64url");
    }

    private freshLoginRequests(req: ExpressRequest): FreshLoginRequest[] {
        // Signed and written by saveFreshLoginRequests(); cookie-parser gives false for a changed value
        const value = (req as any).signedCookies?.[FlowIdCookieService.FRESH_LOGIN_COOKIE_NAME];
        return Array.isArray(value) ? value : [];
    }

    private saveFreshLoginRequests(res: Response, requests: FreshLoginRequest[]): void {
        const latest = requests.slice(-FlowIdCookieService.MAX_FRESH_LOGIN_REQUESTS);
        res.cookie(
            FlowIdCookieService.FRESH_LOGIN_COOKIE_NAME,
            latest,
            this.cookieOptions(latest.length > 0 ? FlowIdCookieService.FRESH_LOGIN_TTL_MS : 0),
        );
    }

    private cookieOptions(maxAgeMs: number): Record<string, any> {
        return {
            signed: true,
            httpOnly: true,
            secure: String(this.env.get("BASE_URL", "")).startsWith("https"),
            sameSite: "lax" as const,
            path: FlowIdCookieService.COOKIE_PATH,
            maxAge: maxAgeMs,
        };
    }
}

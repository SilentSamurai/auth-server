import {Injectable, Logger} from "@nestjs/common";
import {InjectRepository} from "@nestjs/typeorm";
import {Repository} from "typeorm";
import * as crypto from "crypto";
import * as ms from "ms";
import {RefreshToken} from "../entity/refresh-token.entity";
import {Environment} from "../config/environment.service";
import {OAuthException} from "../exceptions/oauth-exception";
import {SecurityEventLogger} from "../security/security-event-logger.service";
import {HAS_OFFLINE_ACCESS_SQL, hasOfflineAccess} from "./offline-access";

const logger = new Logger("RefreshTokenService");

/**
 * Generate a cryptographically random opaque token with at least 32 bytes of entropy.
 * Returns a base64url-encoded string.
 */
export function generateOpaqueToken(): string {
    return crypto.randomBytes(32).toString("base64url");
}

/**
 * Compute the SHA-256 hash of a plaintext token string.
 * Returns the hash as a lowercase hex string.
 */
export function hashToken(plaintext: string): string {
    return crypto.createHash("sha256").update(plaintext).digest("hex");
}

/**
 * The refresh token family of an authorization code grant: the first 16 bytes of the code's SHA-256, written as a UUID.
 *
 * When a code is used a second time, the tokens of its first use must be found to revoke them (RFC 6749 §4.1.2). Deriving
 * the family from the code gives both requests the same id, so nothing has to be stored with the code. Codes are random,
 * so the id is unique and can't be guessed.
 */
export function familyIdOfCode(code: string): string {
    return hashToken(code).slice(0, 32).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
}

/**
 * Validate that the requested scope is a subset of the record's scope.
 * Scopes are space-delimited strings.
 * Returns the granted scope string if valid; throws OAuthException if not.
 */
export function validateScopeSubset(requestedScope: string, recordScope: string): string {
    const requestedSet = new Set(requestedScope.split(" ").filter(Boolean));
    const recordSet = new Set(recordScope.split(" ").filter(Boolean));

    for (const scope of requestedSet) {
        if (!recordSet.has(scope)) {
            throw OAuthException.invalidScope("The requested scope exceeds the granted scope");
        }
    }

    return [...requestedSet].join(" ");
}

/**
 * Compute the clamped expiry: min(now + slidingMs, absoluteExpiresAt).
 */
export function clampExpiry(slidingMs: number, absoluteExpiresAt: Date): Date {
    const slidingExpiry = new Date(Date.now() + slidingMs);
    return slidingExpiry < absoluteExpiresAt ? slidingExpiry : absoluteExpiresAt;
}

@Injectable()
export class RefreshTokenService {
    constructor(
        @InjectRepository(RefreshToken)
        private readonly repo: Repository<RefreshToken>,
        private readonly configService: Environment,
        private readonly securityEventLogger: SecurityEventLogger,
    ) {
    }

    /**
     * Generate a new opaque refresh token and persist its hash.
     * Called on initial authentication (login, auth code exchange).
     */
    async create(params: {
        userId: string;
        clientId: string;
        tenantId: string;
        subscriberTenantId?: string;
        scope: string;
        sid?: string;
        /** Random if absent. */
        familyId?: string;
    }): Promise<{ plaintext: string; record: RefreshToken }> {
        const plaintext = generateOpaqueToken();
        const tokenHash = hashToken(plaintext);
        const familyId = params.familyId ?? crypto.randomUUID();
        const now = new Date();
        const absoluteExpiresAt = new Date(now.getTime() + this.getAbsoluteExpiryMs(params.scope));
        const expiresAt = clampExpiry(this.getSlidingExpiryMs(params.scope), absoluteExpiresAt);

        const record = this.repo.create({
            tokenHash,
            familyId,
            parentId: null,
            userId: params.userId,
            clientId: params.clientId,
            tenantId: params.tenantId,
            subscriberTenantId: params.subscriberTenantId ?? null,
            scope: params.scope,
            sid: params.sid || null,
            expiresAt,
            absoluteExpiresAt,
            revoked: false,
            usedAt: null,
        });

        const saved = await this.repo.save(record);
        return {plaintext, record: saved};
    }

    /**
     * Consume an existing token and rotate to a new one.
     * Handles atomic consumption, replay detection, grace window, and scope down-scoping.
     */
    async consumeAndRotate(params: {
        plaintextToken: string;
        clientId: string;
        requestedScope?: string;
    }): Promise<{ plaintext: string; record: RefreshToken }> {
        const tokenHash = hashToken(params.plaintextToken);

        // Look up by token hash
        const existing = await this.repo.findOne({where: {tokenHash}});
        if (!existing) {
            throw OAuthException.invalidGrant("The refresh token is invalid or has expired");
        }

        // Check revoked before attempting consumption (Requirement 10.3)
        if (existing.revoked) {
            throw OAuthException.invalidGrant("The refresh token is invalid or has expired");
        }

        // Check sliding expiry
        const now = new Date();
        if (now > existing.expiresAt) {
            throw OAuthException.invalidGrant("The refresh token is invalid or has expired");
        }

        // Check absolute expiry
        if (now > existing.absoluteExpiresAt) {
            throw OAuthException.invalidGrant("The refresh token is invalid or has expired");
        }

        // Client binding verification (Requirement 6.1)
        if (existing.clientId !== params.clientId) {
            throw OAuthException.invalidGrant("The refresh token is invalid or has expired");
        }

        // If usedAt was already set before we tried, it's a replay — no need to hit the DB.
        if (existing.usedAt) {
            return this.handleReplay(existing, params.plaintextToken);
        }

        // One statement decides who uses the token: of several requests at the same moment only one changes the row.
        // It also refuses a token whose family has been revoked since it was read above. A revoked token anywhere in the
        // family is enough: a renewal that runs next to a sign-out can store its new token just after the family was
        // revoked, and that one is not marked itself.
        const {affected} = await this.repo
            .createQueryBuilder()
            .update(RefreshToken)
            .set({usedAt: now})
            .where("id = :id AND used_at IS NULL", {id: existing.id})
            .andWhere(
                "NOT EXISTS (SELECT 1 FROM refresh_tokens relative WHERE relative.family_id = :familyId AND relative.revoked = :revoked)",
                {familyId: existing.familyId, revoked: true},
            )
            .execute();

        if (!affected) {
            const current = await this.repo.findOne({where: {id: existing.id}});
            if (current?.usedAt && !current.revoked) {
                return this.handleReplay(current, params.plaintextToken);
            }
            throw OAuthException.invalidGrant("The refresh token is invalid or has expired");
        }

        // Compute scope
        const grantedScope = params.requestedScope
            ? validateScopeSubset(params.requestedScope, existing.scope)
            : existing.scope;

        // Generate new token
        const plaintext = generateOpaqueToken();
        const newTokenHash = hashToken(plaintext);
        const newExpiresAt = clampExpiry(this.getSlidingExpiryMs(grantedScope), existing.absoluteExpiresAt);

        const newRecord = this.repo.create({
            tokenHash: newTokenHash,
            familyId: existing.familyId,
            parentId: existing.id,
            userId: existing.userId,
            clientId: existing.clientId,
            tenantId: existing.tenantId,
            subscriberTenantId: existing.subscriberTenantId,
            scope: grantedScope,
            sid: existing.sid || null,
            expiresAt: newExpiresAt,
            absoluteExpiresAt: existing.absoluteExpiresAt,
            revoked: false,
            usedAt: null,
        });

        const saved = await this.repo.save(newRecord);
        return {plaintext, record: saved};
    }

    /**
     * Revoke all tokens in a family.
     */
    async revokeFamily(familyId: string): Promise<void> {
        await this.repo
            .createQueryBuilder()
            .update(RefreshToken)
            .set({revoked: true})
            .where("family_id = :familyId", {familyId})
            .execute();
    }

    /**
     * Revoke by plaintext token — hash, look up, revoke the family.
     */
    async revokeByToken(plaintextToken: string): Promise<void> {
        const tokenHash = hashToken(plaintextToken);
        const record = await this.repo.findOne({where: {tokenHash}});
        if (record) {
            await this.revokeFamily(record.familyId);
        }
    }

    /**
     * Revoke all refresh tokens that reference a given session sid, except those with offline access: they are meant
     * to outlive the session (OIDC Back-Channel Logout 1.0 §2.7).
     */
    async revokeBySid(sid: string): Promise<void> {
        await this.repo
            .createQueryBuilder()
            .update(RefreshToken)
            .set({revoked: true})
            .where("sid = :sid", {sid})
            .andWhere(`NOT ${HAS_OFFLINE_ACCESS_SQL}`)
            .execute();
    }

    /** How long a token may go unused. */
    private getSlidingExpiryMs(scope: string): number {
        return hasOfflineAccess(scope)
            ? this.getDuration("OFFLINE_ACCESS_SLIDING_EXPIRY", "90d")
            : this.getDuration("REFRESH_TOKEN_SLIDING_EXPIRY", "7d");
    }

    /** How long after the sign-in the last token of a family ends. */
    private getAbsoluteExpiryMs(scope: string): number {
        return hasOfflineAccess(scope)
            ? this.getDuration("OFFLINE_ACCESS_ABSOLUTE_EXPIRY", "365d")
            : this.getDuration("REFRESH_TOKEN_ABSOLUTE_EXPIRY", "30d");
    }

    private getDuration(key: string, defaultValue: string): number {
        return this.parseDuration(this.configService.get(key, defaultValue), key);
    }

    private parseDuration(raw: unknown, key: string): number {
        const duration = ms(String(raw) as ms.StringValue);
        if (typeof duration !== "number" || duration <= 0) {
            throw new Error(`${key} must be a positive duration`);
        }
        return duration;
    }

    private getGraceWindowSeconds(): number {
        const raw = parseInt(
            this.configService.get("REFRESH_TOKEN_GRACE_WINDOW_SECONDS", "0"),
            10,
        );
        if (isNaN(raw) || raw < 0) return 0;
        return Math.min(raw, 30);
    }

    /**
     * Handle replay detection: check grace window, return existing child or revoke family.
     *
     * Grace window strategy: when a replay is detected within the window, we return the
     * child record (which carries the correct scope/expiry metadata for the response) but
     * pair it with the *caller's own plaintext* — the consumed parent token they just sent.
     *
     * Why: we only store hashes, so we cannot recover the child's plaintext. Re-keying the
     * child (generating a new plaintext + updating its hash) would invalidate the token that
     * the first successful caller already received, which defeats the purpose of the grace
     * window. Returning the parent plaintext is safe because:
     *   - The first caller holds the child plaintext and will use that going forward.
     *   - The replaying caller (lost-response retry) gets back a token it already knows.
     *     On the next refresh attempt it will hit replay detection again; if still within
     *     the grace window it will succeed, otherwise the family is revoked as expected.
     */
    private async handleReplay(
        existing: RefreshToken,
        callerPlaintext: string,
    ): Promise<{ plaintext: string; record: RefreshToken }> {
        const graceWindowSeconds = this.getGraceWindowSeconds();

        if (graceWindowSeconds > 0 && existing.usedAt) {
            const graceDeadline = new Date(existing.usedAt.getTime() + graceWindowSeconds * 1000);
            if (new Date() <= graceDeadline) {
                const child = await this.repo.findOne({where: {parentId: existing.id}});
                if (child) {
                    // Return the child record for its metadata, but the caller's own plaintext
                    // so we don't invalidate the first caller's token.
                    return {plaintext: callerPlaintext, record: child};
                }
                // The other request has not stored its token yet. That is no reason to end the sign-in.
                throw OAuthException.invalidGrant("The refresh token is invalid or has expired");
            }
        }

        // Grace window elapsed or not enabled — revoke the entire family
        this.securityEventLogger.refreshTokenReplayDetected({
            familyId: existing.familyId,
            clientId: existing.clientId,
            userId: existing.userId,
            tenantId: existing.tenantId,
        });

        await this.revokeFamily(existing.familyId);
        throw OAuthException.invalidGrant("The refresh token is invalid or has expired");
    }
}

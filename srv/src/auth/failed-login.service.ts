/**
 * FailedLoginService - Limits how many wrong passwords are checked for one email address.
 *
 * RFC 6749 §4.3.2 demands protection against brute force attacks. After 10 wrong passwords within
 * 15 minutes, every attempt for the address is refused with 429 (RFC 6585 §4) for 15 minutes, also
 * one with the right password.
 *
 * All places where a stranger can try a password share the count: the login, the password grant and
 * the sign-up with an address that has an account. They
 *   1. call refuseIfBlocked() before they check the password, which saves the work,
 *   2. call countWrongPassword() or acceptRightPassword() afterwards. Both refuse once the limit is
 *      reached. Many attempts at once all get past the first step, and the answer must not tell
 *      which of them had the right password.
 *
 * An address without an account is treated the same, or the limit would tell which accounts exist.
 */
import {createHash} from "crypto";
import {Injectable, Logger} from "@nestjs/common";
import {Cron} from "@nestjs/schedule";
import {InjectRepository} from "@nestjs/typeorm";
import {Repository} from "typeorm";
import {FailedLogin} from "../entity/failed-login.entity";
import {User} from "../entity/user.entity";
import {OAuthException} from "../exceptions/oauth-exception";
import {SecurityEventLogger} from "../security/security-event-logger.service";

const MAX_WRONG_PASSWORDS = 10;
/** How long wrong passwords are counted from the first one on, and how long the address is blocked after the last. */
const PERIOD_SECONDS = 15 * 60;

@Injectable()
export class FailedLoginService {
    private readonly LOGGER = new Logger(FailedLoginService.name);

    constructor(
        @InjectRepository(FailedLogin) private readonly failedLoginRepository: Repository<FailedLogin>,
        @InjectRepository(User) private readonly usersRepository: Repository<User>,
        private readonly securityEventLogger: SecurityEventLogger,
    ) {
    }

    async refuseIfBlocked(email: string): Promise<void> {
        const now = FailedLoginService.now();
        const row = await this.failedLoginRepository.findOneBy({emailHash: FailedLoginService.hash(email)});
        if (row && row.failures >= MAX_WRONG_PASSWORDS && row.expiresAt > now) {
            throw FailedLoginService.tooManyWrongPasswords(row.expiresAt - now);
        }
    }

    /**
     * Counts a wrong password. Refuses if the limit was reached before it, so the caller reports
     * the wrong password itself only if this returns.
     */
    async countWrongPassword(email: string): Promise<void> {
        const emailHash = FailedLoginService.hash(email);
        const now = FailedLoginService.now();
        const end = now + PERIOD_SECONDS;

        // One statement, so that no attempt is lost when many arrive at once. The one that reaches
        // the limit starts the block; the ones after it do not make it longer.
        const [row] = await this.failedLoginRepository.sql`
            INSERT INTO failed_logins AS f (email_hash, failures, expires_at)
            VALUES (${emailHash}, 1, ${end})
            ON CONFLICT (email_hash) DO UPDATE SET
                failures = CASE WHEN f.expires_at <= ${now} THEN 1 ELSE f.failures + 1 END,
                expires_at = CASE WHEN f.expires_at <= ${now} OR f.failures + 1 = ${MAX_WRONG_PASSWORDS}
                                  THEN ${end} ELSE f.expires_at END
            RETURNING failures, expires_at`;

        if (row.failures === MAX_WRONG_PASSWORDS) {
            const user = await this.usersRepository.findOneBy({email});
            this.securityEventLogger.loginBlocked({emailHash, userId: user?.id, seconds: PERIOD_SECONDS});
        }
        if (row.failures > MAX_WRONG_PASSWORDS) {
            throw FailedLoginService.tooManyWrongPasswords(Number(row.expires_at) - now);
        }
    }

    /** Forgets the wrong passwords. Refuses if the limit was reached while the password was checked. */
    async acceptRightPassword(email: string): Promise<void> {
        await this.failedLoginRepository
            .createQueryBuilder()
            .delete()
            .where('email_hash = :emailHash AND (failures < :max OR expires_at <= :now)', {
                emailHash: FailedLoginService.hash(email),
                max: MAX_WRONG_PASSWORDS,
                now: FailedLoginService.now(),
            })
            .execute();
        await this.refuseIfBlocked(email);
    }

    @Cron("0 1 * * * *") // Every hour, at the start of the 1st minute.
    async deleteExpiredFailedLogins() {
        const result = await this.failedLoginRepository
            .createQueryBuilder()
            .delete()
            .where('expires_at <= :now', {now: FailedLoginService.now()})
            .execute();

        if (result.affected > 0) {
            this.LOGGER.log(`Deleted ${result.affected} expired counts of wrong passwords`);
        }
    }

    private static now(): number {
        return Math.floor(Date.now() / 1000);
    }

    /**
     * The address exactly as it was sent, because accounts are looked up like that. With one count for
     * all spellings, someone could sign up as Victim@... and reset the count of victim@... by logging in.
     */
    private static hash(email: string): string {
        return createHash('sha256').update(email).digest('hex');
    }

    private static tooManyWrongPasswords(seconds: number): OAuthException {
        const minutes = Math.ceil(seconds / 60);
        return OAuthException.tooManyAttempts(
            `Too many wrong passwords. Try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`,
            seconds,
        );
    }
}

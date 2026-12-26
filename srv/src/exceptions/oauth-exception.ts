import {HttpException, HttpStatus} from '@nestjs/common';

export class OAuthException extends HttpException {
    /** Sent as the Retry-After header. */
    retryAfterSeconds?: number;

    constructor(
        public readonly errorCode: string,
        public readonly errorDescription: string,
        statusCode: number,
    ) {
        super({error: errorCode, error_description: errorDescription}, statusCode);
    }

    static invalidRequest(description: string): OAuthException {
        return new OAuthException('invalid_request', description, HttpStatus.BAD_REQUEST);
    }

    static invalidClient(description: string): OAuthException {
        return new OAuthException('invalid_client', description, HttpStatus.UNAUTHORIZED);
    }

    static invalidGrant(description: string): OAuthException {
        return new OAuthException('invalid_grant', description, HttpStatus.BAD_REQUEST);
    }

    static unauthorizedClient(description: string): OAuthException {
        return new OAuthException('unauthorized_client', description, HttpStatus.BAD_REQUEST);
    }

    static unsupportedGrantType(description: string): OAuthException {
        return new OAuthException('unsupported_grant_type', description, HttpStatus.BAD_REQUEST);
    }

    static invalidScope(description: string): OAuthException {
        return new OAuthException('invalid_scope', description, HttpStatus.BAD_REQUEST);
    }

    static invalidToken(description: string): OAuthException {
        return new OAuthException('invalid_token', description, HttpStatus.UNAUTHORIZED);
    }

    static unsupportedResponseType(description: string): OAuthException {
        return new OAuthException('unsupported_response_type', description, HttpStatus.BAD_REQUEST);
    }

    static serverError(): OAuthException {
        return new OAuthException('server_error', 'An unexpected error occurred', HttpStatus.BAD_REQUEST);
    }

    static loginRequired(description: string): OAuthException {
        return new OAuthException('login_required', description, HttpStatus.BAD_REQUEST);
    }

    static consentRequired(description: string): OAuthException {
        return new OAuthException('consent_required', description, HttpStatus.BAD_REQUEST);
    }

    static interactionRequired(description: string): OAuthException {
        return new OAuthException('interaction_required', description, HttpStatus.BAD_REQUEST);
    }

    static invalidTarget(description: string): OAuthException {
        return new OAuthException('invalid_target', description, HttpStatus.BAD_REQUEST);
    }

    /** 429 as in RFC 6585 §4. RFC 6749 §5.2 has no error code of its own for it. */
    static tooManyAttempts(description: string, retryAfterSeconds: number): OAuthException {
        const exception = new OAuthException('temporarily_unavailable', description, HttpStatus.TOO_MANY_REQUESTS);
        exception.retryAfterSeconds = retryAfterSeconds;
        // The sign-up answers with the message, which would otherwise be the name of this class
        exception.message = description;
        return exception;
    }
}

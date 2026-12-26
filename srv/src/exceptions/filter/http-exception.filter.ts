/**
 * HttpExceptionFilter - Global exception filter for HTTP responses.
 *
 * This filter handles all unhandled exceptions and formats them as JSON responses.
 * It adds RFC 6750 compliant WWW-Authenticate headers for 403 errors on protected
 * resources (insufficient_scope error).
 *
 * The filter ensures consistent error response format with timestamp, URL, status, and message.
 *
 * Only the message of an HttpException is written for the caller. Any other error is logged and answered
 * with a generic message, except a value that must be unique and is already in use: that is a 409.
 */
import {ArgumentsHost, Catch, ConflictException, ExceptionFilter, HttpException, Logger, Type,} from "@nestjs/common";
import {Request, Response} from "express";
import {QueryFailedError} from "typeorm";
import {OAuthException} from "../oauth-exception";

const UNEXPECTED_ERROR_MESSAGE = "An unexpected error occurred. Please try again later.";

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
    static exceptionResolver: Map<Type, Function> = new Map<Type, Function>();
    private static readonly LOGGER = new Logger(HttpExceptionFilter.name);

    // Exception may not be an HttpException.
    catch(exception: Error, host: ArgumentsHost) {
        const context = host.switchToHttp();
        const request = context.getRequest<Request>();
        const response = context.getResponse<Response>();
        HttpExceptionFilter.LOGGER.error(
            `${request.method} ${request.route?.path ?? ''}: ${exception?.message ?? exception}`, exception?.stack,
        );

        const httpException = HttpExceptionFilter.toHttpException(exception);
        if (httpException) {
            const body = httpException.getResponse();

            // RFC 6750 §3: Add WWW-Authenticate header for 403 on protected resource endpoints
            if (httpException.getStatus() === 403 && (request as any)["SECURITY_CONTEXT"]) {
                response.setHeader('WWW-Authenticate', 'Bearer realm="auth-server", error="insufficient_scope"');
            }

            if (httpException instanceof OAuthException && httpException.retryAfterSeconds) {
                response.setHeader('Retry-After', String(httpException.retryAfterSeconds));
            }

            response.status(httpException.getStatus()).json({
                ...(typeof body === "object" ? body : {}),
                message: httpException.message,
                url: request.url,
                timestamp: new Date().toISOString(),
                status: httpException.getStatus(),
            });
        } else {
            response.status(500).json({
                message: UNEXPECTED_ERROR_MESSAGE,
                status: 500,
                timestamp: new Date().toISOString(),
                url: request.url,
            });
        }
    }

    /** The answer to an error the caller can do something about; null for an unexpected one. */
    private static toHttpException(exception: any): HttpException | null {
        if (exception instanceof HttpException) {
            return exception;
        }
        const conflict = uniqueViolationMessage(exception);
        if (conflict) {
            return new ConflictException(conflict);
        }
        // Express refused the request (body too large, wrong charset, ...). `expose` marks its message as public.
        if (exception?.expose === true && exception.status >= 400 && exception.status < 500) {
            return new HttpException({message: exception.message}, exception.status);
        }
        return null;
    }
}

/**
 * Says which value is already in use if a unique constraint failed, or returns null.
 *
 *   PostgreSQL: code 23505, detail "Key (owner_tenant_id, name)=(…, …) already exists."
 *   SQLite:     message "UNIQUE constraint failed: apps.owner_tenant_id, apps.name"
 */
function uniqueViolationMessage(exception: unknown): string | null {
    if (!(exception instanceof QueryFailedError)) {
        return null;
    }
    const {code, detail, message} = exception.driverError as { code?: string; detail?: string; message?: string };
    const sqliteColumns = /UNIQUE constraint failed: (.+)$/.exec(message ?? "")?.[1];
    if (code !== "23505" && !sqliteColumns) {
        return null;
    }

    const columns = sqliteColumns ?? /\(([^)]*)\)=/.exec(detail ?? "")?.[1] ?? "";
    const fields = columns
        .split(",")
        .map((column) => column.trim().replace(/^\w+\./, "").replace(/"/g, ""))
        // The ids in a constraint are the scope of the value, not something the caller typed
        .filter((column) => /^\w+$/.test(column) && !/(^|_)id$/.test(column))
        .map((column) => column.replace(/_/g, " "));
    return fields.length > 0 ? `This ${fields.join(" and ")} is already in use` : "This entry already exists";
}

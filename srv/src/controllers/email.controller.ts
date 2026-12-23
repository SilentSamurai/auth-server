import {
    ClassSerializerInterceptor,
    Controller,
    Get,
    Param,
    Query,
    Request,
    Response,
    UseInterceptors,
} from "@nestjs/common";

import {Environment} from "../config/environment.service";
import {AuthService} from "../auth/auth.service";
import {ExpiredTokenException} from "../exceptions/expired-token.exception";

@Controller("api/oauth")
@UseInterceptors(ClassSerializerInterceptor)
export class EmailController {
    constructor(
        private readonly configService: Environment,
        private readonly authService: AuthService,
    ) {
    }

    @Get("/verify-email/:token")
    async verifyEmail(
        @Param("token") token: string,
        @Query("client_id") clientId: string | undefined,
        @Request() request,
        @Response() response,
    ): Promise<any> {
        return this.openLink(request, response, "verified", clientId, () => this.authService.verifyEmail(token));
    }

    @Get("/change-email/:token")
    async changeEmail(
        @Param("token") token: string,
        @Query("client_id") clientId: string | undefined,
        @Request() request,
        @Response() response,
    ): Promise<any> {
        return this.openLink(request, response, "emailChanged", clientId, () => this.authService.confirmEmailChange(token));
    }

    /**
     * Handle a link from an email and go to the login page of the UI, which tells the user how it
     * went. A failed link is an error only for a caller that is not a browser.
     */
    private async openLink(
        request: any,
        response: any,
        outcome: "verified" | "emailChanged",
        clientId: string | undefined,
        action: () => Promise<boolean>,
    ): Promise<void> {
        const baseUrl = this.configService.get("BASE_URL");
        const params = new URLSearchParams();
        try {
            const done = await action();
            if (!baseUrl) {
                response.send({status: done});
                return;
            }
            params.set(outcome, String(done));
        } catch (error) {
            if (!baseUrl || !(request.headers.accept ?? "").includes("text/html")) {
                throw error;
            }
            params.set(outcome, "false");
            if (error instanceof ExpiredTokenException) {
                params.set("reason", "expired");
            }
        }

        const alias = await this.authService.knownClientAlias(clientId);
        if (alias) {
            params.set("client_id", alias);
        }
        response.redirect(`${baseUrl}/login?${params.toString()}`);
    }
}

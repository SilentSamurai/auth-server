import {NestApplicationOptions} from "@nestjs/common/interfaces/nest-application-options.interface";
import {Environment} from "./config/environment.service";
import fs from "fs";
import {NestExpressApplication} from "@nestjs/platform-express";
import {NestFactory} from "@nestjs/core";
import {AppModule} from "./app.module";
import {HttpExceptionFilter} from "./exceptions/filter/http-exception.filter";
import * as express from "express";
import * as process from "node:process";
import {CorsInterceptor} from "./interceptors/cors.interceptor";
import * as cookieParser from "cookie-parser";
import {JsonConsoleLogger} from "./log/JsonConsoleLogger";
import {isWebUrl} from "./util/redirect-uri.validator";

// Hold reference to SMTP server (if started) so we can close it on shutdown
let smtpServerRef: { close(): Promise<void> } | null = null;

export async function prepareApp() {
    Environment.setup();

    let options: NestApplicationOptions = {
        httpsOptions: null,
        cors: false,
    };

    // https
    if (Environment.get("ENABLE_HTTPS")) {
        const keyPath = Environment.get("KEY_PATH");
        const certPath = Environment.get("CERT_PATH");

        // Protective check before reading files
        if (!fs.existsSync(keyPath) || !fs.existsSync(certPath)) {
            console.error(
                `HTTPS is enabled but missing key/cert. Key Path: ${keyPath}, Cert Path: ${certPath}`,
            );
            process.exit(1);
        }
        options.httpsOptions = {
            key: fs.readFileSync(keyPath),
            cert: fs.readFileSync(certPath),
        };
    }

    // smtp — launch external FakeSmtpServer as a separate process
    if (Environment.get("ENABLE_FAKE_SMTP_SERVER", false)) {
        const {launchFakeSmtpServer} = await import("./smtp/launch-fake-smtp");
        smtpServerRef = await launchFakeSmtpServer();
    }

    if (Environment.isProduction()) {
        (options as any).logger = new JsonConsoleLogger();
    }

    const app: NestExpressApplication =
        await NestFactory.create<NestExpressApplication>(AppModule, options);
    app.useGlobalFilters(new HttpExceptionFilter());

    // Cookie parser with signing secret
    // In production, COOKIE_SECRET is required. In development, fall back to a dev secret.
    let cookieSecret = Environment.get('COOKIE_SECRET', '');
    if (!cookieSecret) {
        if (Environment.isProduction()) {
            console.error('FATAL: COOKIE_SECRET environment variable is required in production. Refusing to start.');
            process.exit(1);
        }
        cookieSecret = 'dev-cookie-secret-do-not-use-in-prod';
        console.warn('WARNING: COOKIE_SECRET not set. Using insecure dev secret. Do NOT use in production.');
    }
    app.use(cookieParser(cookieSecret));

    // Over http everybody on the way can read passwords, tokens and the sign-in cookie: OpenID Connect requires TLS (Core §16.17),
    // and the cookies are marked "Secure" only if BASE_URL says https.
    if (Environment.isProduction() && !isWebUrl(Environment.get('BASE_URL', ''))) {
        console.error('FATAL: BASE_URL must start with https:// in production (http:// only for localhost). Refusing to start.');
        process.exit(1);
    }

    // OPTIONS preflight: allow all origins on public OIDC endpoints only (no auth needed)
    // All other endpoints: deny by default (no ACAO header)
    const PUBLIC_OIDC_PATHS = ['/api/oauth/token', '/api/oauth/userinfo', '/api/oauth/revoke'];
    app.use('/', (req, res, next) => {
        if (req.method === 'OPTIONS') {
            const isPublicOidc = PUBLIC_OIDC_PATHS.some(p => req.path.startsWith(p))
                || req.path.includes('/.well-known/');
            if (isPublicOidc) {
                res.setHeader("Access-Control-Allow-Origin", "*");
                res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
                res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, Accept");
            }
            return res.status(204).end();
        }
        next();
    });

    // HEAD / handler
    app.use('/', (req, res, next) => {
        if (req.method === 'HEAD' && req.path === '/') {
            return res.status(200).end();
        }
        next();
    });

    // Register CORS interceptor globally
    const corsInterceptor = app.get(CorsInterceptor);
    app.useGlobalInterceptors(corsInterceptor);

    app.use(
        express.json({
            limit: Environment.get("MAX_REQUEST_SIZE"),
        }),
    );

    app.use(
        express.urlencoded({
            limit: Environment.get("MAX_REQUEST_SIZE"),
            extended: true,
        }),
    );

    return app;
}

export async function run(app: NestExpressApplication) {
    // Graceful shutdown: on SIGTERM/SIGINT, close Nest app cleanly
    const signals: NodeJS.Signals[] = ["SIGINT", "SIGTERM"];
    signals.forEach((signal) => {
        process.on(signal, async () => {
            console.log(`Received ${signal}, closing Nest application...`);
            // Close SMTP server first (if running) to free ports
            if (smtpServerRef) {
                try {
                    await smtpServerRef.close();
                } catch (e) {
                    console.error("Error while closing SMTP server:", e);
                } finally {
                    smtpServerRef = null;
                }
            }
            await app.close();
            console.log("Nest application successfully closed.");
            process.exit(0);
        });
    });

    const port = Environment.get("PORT") || 9000;
    await app.listen(port);

    const url: string = await app.getUrl();
    console.log(`🚀 Service running on: ${url}`);
}

import {INestApplication, LoggerService} from '@nestjs/common';
import {Test} from '@nestjs/testing';
import * as superTest from 'supertest';
import {AppModule} from '../src/app.module';
import {Environment} from '../src/config/environment.service';

/**
 * The request log names each address that was called, but never a value that works as a credential:
 * reset and verification tokens in the path, codes and tokens in the query string, passwords in the
 * body. Runs its own app, since the log of the shared one is written in another process.
 */
describe('Request log redaction', () => {
    const TOKEN = 'eyJhbGciOiJIUzI1NiJ9.credential-value.signature';
    const lines: string[] = [];
    let app: INestApplication;

    beforeAll(async () => {
        process.env.ENV = 'testing';
        process.env.ENABLE_FAKE_SMTP_SERVER = 'false';
        Environment.setup();

        const record = (message: any) => {
            lines.push(String(message));
        };
        const logger: LoggerService = {log: record, error: record, warn: record};
        const moduleRef = await Test.createTestingModule({imports: [AppModule]}).compile();
        app = moduleRef.createNestApplication({logger});
        app.useLogger(logger);
        await app.init();
    });

    afterAll(async () => {
        await app.close();
    });

    beforeEach(() => {
        lines.length = 0;
    });

    /** The log line of the request, and all lines it caused */
    function logged(path: string): { request: string; all: string } {
        const request = lines.find((line) => line.includes(path));
        expect(request).toBeDefined();
        return {request: request!, all: lines.join('\n')};
    }

    it.each([
        ['get', '/api/oauth/verify-email/'],
        ['get', '/api/oauth/change-email/'],
        ['post', '/api/oauth/reset-password/'],
    ] as const)('masks the token in %s %s', async (method, path) => {
        await superTest(app.getHttpServer())[method](`${path}${TOKEN}?lang=en`).send();

        const {request, all} = logged(path);
        expect(request).toContain(`${path}[REDACTED]?lang=en`);
        expect(all).not.toContain('credential-value');
    });

    it.each([
        ['/api/oauth/authorize', 'id_token_hint'],
        ['/api/oauth/logout', 'id_token_hint'],
        ['/api/oauth/authorize', 'code'],
        ['/api/oauth/authorize', 'csrf_token'],
    ])('masks the value in %s?%s= and keeps the other parameters', async (path, parameter) => {
        await superTest(app.getHttpServer())
            .get(`${path}?client_id=shire.local&${parameter}=${TOKEN}&scope=openid&code_challenge=abc`)
            .send();

        const {request, all} = logged(path);
        expect(request).toContain(`${path}?client_id=shire.local&${parameter}=[REDACTED]&scope=openid&code_challenge=abc`);
        expect(all).not.toContain('credential-value');
    });

    it('masks every password of a password change', async () => {
        await superTest(app.getHttpServer())
            .patch('/api/users/me/password')
            .send({currentPassword: 'credential-value-1', newPassword: 'credential-value-2', confirmPassword: 'credential-value-3'});

        const {all} = logged('/api/users/me/password');
        expect(all).toContain('"newPassword":"[REDACTED]"');
        expect(all).not.toContain('credential-value');
    });
});

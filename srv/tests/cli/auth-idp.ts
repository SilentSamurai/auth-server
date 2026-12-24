import {spawn} from 'node:child_process';
import {existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {SharedTestFixture} from '../shared-test.fixture';
import {AuthorizeParams, TokenFixture} from '../token.fixture';

/** Built with "cargo build" in cli/. */
const PROGRAM = resolve(__dirname, '../../../cli/target/debug', process.platform === 'win32' ? 'auth-idp.exe' : 'auth-idp');

/** The other backend tests need no Rust, so without the program its tests are skipped. CI builds it and always runs them. */
export const isBuilt = existsSync(PROGRAM) || !!process.env.CI;

export interface Run {
    exitCode: number;
    stdout: string;
    stderr: string;
}

/** The real auth-idp, run as a program of its own with a home folder of its own, against the shared test server. */
export class AuthIdp {
    readonly home = mkdtempSync(join(tmpdir(), 'auth-idp-'));

    constructor(private readonly app: SharedTestFixture) {
    }

    run(...args: string[]): Promise<Run> {
        return this.start(args).done;
    }

    /** Runs a command that has to work, and returns what it prints as JSON. */
    async json(...args: string[]): Promise<any> {
        const {exitCode, stdout, stderr} = await this.run(...args, '--json');
        if (exitCode !== 0) throw new Error(`auth-idp ${args.join(' ')} ended with ${exitCode}: ${stderr}`);
        return JSON.parse(stdout);
    }

    /** Runs a command that has to fail, and returns the error it prints as JSON with its exit code. */
    async error(...args: string[]): Promise<{ exitCode: number; code: string; message: string; status?: number }> {
        const {exitCode, stdout, stderr} = await this.run(...args, '--json');
        expect(stdout).toEqual('');
        return {exitCode, ...JSON.parse(stderr).error};
    }

    /**
     * Signs in the way a person does: opens the address that the command prints, enters the password, agrees, and
     * lets the server send the browser back to the command.
     */
    async login(address: string, email: string, password = 'admin9000', ...options: string[]): Promise<Run> {
        const {address: url, done} = this.startLogin(address, ...options);
        const page = await this.finishInBrowser(await url, email, password);
        expect(page.status).toEqual(200);
        expect(page.text).toContain("You&#39;re signed in");
        return done;
    }

    startLogin(address: string, ...options: string[]): { address: Promise<string>; done: Promise<Run> } {
        const {stderr, done} = this.start(['login', address, '--no-browser', ...options]);
        return {address: firstUrl(stderr, done), done};
    }

    async finishInBrowser(url: string, email: string, password: string): Promise<{ status: number; text: string }> {
        const query = new URL(url).searchParams;
        const params: AuthorizeParams = {
            clientId: query.get('client_id')!,
            redirectUri: query.get('redirect_uri')!,
            scope: query.get('scope')!,
            state: query.get('state')!,
            nonce: query.get('nonce')!,
            codeChallenge: query.get('code_challenge')!,
            codeChallengeMethod: query.get('code_challenge_method')!,
        };
        const code = await new TokenFixture(this.app).fetchAuthCodeWithConsentFlow(email, password, params);
        const response = await fetch(`${params.redirectUri}?${new URLSearchParams({code, state: params.state})}`);
        return {status: response.status, text: await response.text()};
    }

    get sessionsFile(): string {
        return join(this.home, 'sessions.json');
    }

    /** Makes the saved access tokens look as if they had ended, as they do after an hour. */
    endAccessTokens(): void {
        const store = JSON.parse(readFileSync(this.sessionsFile, 'utf8'));
        for (const session of Object.values<any>(store.sessions)) session.accessTokenExpiresAt = 0;
        writeFileSync(this.sessionsFile, JSON.stringify(store));
    }

    remove(): void {
        rmSync(this.home, {recursive: true, force: true});
    }

    private start(args: string[]) {
        const child = spawn(PROGRAM, args, {
            env: {...process.env, AUTH_IDP_HOME: this.home, AUTH_IDP_TENANT: ''},
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        const run: Run = {exitCode: -1, stdout: '', stderr: ''};
        child.stdout.setEncoding('utf8').on('data', (text) => run.stdout += text);
        child.stderr.setEncoding('utf8').on('data', (text) => run.stderr += text);
        const done = new Promise<Run>((resolve, reject) => {
            child.on('error', reject);
            child.on('close', (exitCode) => resolve({...run, exitCode: exitCode ?? -1}));
        });
        return {stderr: child.stderr, done};
    }
}

function firstUrl(stderr: NodeJS.ReadableStream, done: Promise<Run>): Promise<string> {
    return new Promise((resolve, reject) => {
        let text = '';
        stderr.on('data', (chunk) => {
            text += chunk;
            const url = /^(http\S+)\r?\n/m.exec(text);
            if (url) resolve(url[1]);
        });
        done.then(({stderr}) => reject(new Error(`auth-idp login ended before it printed an address: ${stderr}`)), reject);
    });
}

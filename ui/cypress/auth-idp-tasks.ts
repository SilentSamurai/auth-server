/**
 * Cypress tasks that run the real auth-idp (cli/) as a program next to the browser, the way a tenant admin has it
 * open in a terminal.
 */
import {type ChildProcess, spawn} from 'node:child_process';
import {existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';

/** Built with "cargo build" in cli/. */
const PROGRAM = resolve(__dirname, '../../cli/target/debug', process.platform === 'win32' ? 'auth-idp.exe' : 'auth-idp');
/** The folder with the sign-ins, only for specs that run a command. */
let home: string | undefined;

export interface AuthIdpRun {
    exitCode: number;
    output: string;
}

let login: { child: ChildProcess; done: Promise<AuthIdpRun> } | undefined;

function start(args: string[]) {
    home ??= mkdtempSync(join(tmpdir(), 'auth-idp-e2e-'));
    const child = spawn(PROGRAM, args, {
        env: {...process.env, AUTH_IDP_HOME: home, AUTH_IDP_TENANT: ''},
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout.on('data', (text) => output += text);
    child.stderr.on('data', (text) => output += text);
    const done = new Promise<AuthIdpRun>((resolve, reject) => {
        child.on('error', reject);
        child.on('close', (exitCode) => resolve({exitCode: exitCode ?? -1, output}));
    });
    return {child, done};
}

/** After the last spec of a run. */
export function removeAuthIdpHome(): void {
    login?.child.kill();
    if (home) rmSync(home, {recursive: true, force: true});
}

export const authIdpTasks = {
    /** The other specs need no Rust, so without the program its spec is skipped. CI builds it and always runs it. */
    authIdpIsBuilt: (): boolean => existsSync(PROGRAM) || !!process.env['CI'],

    /** Runs a command to its end. */
    authIdp: (args: string[]): Promise<AuthIdpRun> => start(args).done,

    /** Starts "auth-idp login" and returns the address it wants opened. It goes on waiting for the browser. */
    authIdpLogin(args: string[]): Promise<string> {
        login?.child.kill();
        const {child, done} = login = start(['login', ...args, '--no-browser']);
        return new Promise((resolve, reject) => {
            let text = '';
            child.stderr!.on('data', (chunk) => {
                text += chunk;
                const url = /^(http\S+)\r?\n/m.exec(text);
                if (url) resolve(url[1]);
            });
            done.then(({output}) => reject(new Error(`auth-idp login ended before it printed an address: ${output}`)), reject);
        });
    },

    /** Makes the saved access token look as if it had ended, as it does after an hour. The next command renews it. */
    authIdpEndAccessToken(): null {
        const file = join(home!, 'sessions.json');
        const store = JSON.parse(readFileSync(file, 'utf8'));
        for (const session of Object.values<any>(store.sessions)) session.accessTokenExpiresAt = 0;
        writeFileSync(file, JSON.stringify(store));
        return null;
    },

    /** How the login that authIdpLogin started ended. */
    authIdpLoginResult: (): Promise<AuthIdpRun> => login!.done,
};

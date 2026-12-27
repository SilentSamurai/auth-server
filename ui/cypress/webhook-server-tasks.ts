/**
 * Cypress tasks that run the servers around a webhook test: the webhook of an honest app, one that is broken, the
 * webhook of an attacker, which redirects, and an internal service that only the auth server should be able to reach.
 */
import {createServer, type RequestListener, type Server} from 'node:http';
import type {AddressInfo} from 'node:net';

let servers: Server[] = [];
let internalRequests: string[] = [];

/** Starts a server on a free loopback port and gives its address. */
function start(answer: RequestListener): Promise<string> {
    const server = createServer((req, res) => {
        req.resume();
        answer(req, res);
    });
    servers.push(server);
    return new Promise((resolve, reject) => {
        server.on('error', reject);
        server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`));
    });
}

function answerWith(body: object): RequestListener {
    return (_req, res) => res.writeHead(200, {'Content-Type': 'application/json'}).end(JSON.stringify(body));
}

export const webhookServerTasks = {
    /** Starts all four. The internal service answers every request with the secret. */
    async startWebhookServers(secret: string): Promise<{ honest: string; failing: string; redirecting: string }> {
        internalRequests = [];
        const answerSecret = answerWith({SecretAccessKey: secret});
        const internal = await start((req, res) => {
            internalRequests.push(`${req.method} ${req.url}`);
            answerSecret(req, res);
        });
        return {
            honest: await start(answerWith({greeting: 'hello from the app'})),
            failing: await start((_req, res) => res.writeHead(500).end()),
            redirecting: await start((_req, res) => res.writeHead(302, {Location: `${internal}/latest/meta-data/role`}).end()),
        };
    },

    /** The requests that the internal service got, such as "GET /latest/meta-data/role". */
    internalServiceRequests: (): string[] => internalRequests,

    stopWebhookServers(): null {
        servers.forEach((server) => {
            server.close();
            server.closeAllConnections();
        });
        servers = [];
        return null;
    },
};

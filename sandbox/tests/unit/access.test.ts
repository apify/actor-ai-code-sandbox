/* eslint-disable @typescript-eslint/no-floating-promises -- node:test's describe/it return promises by design */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { IncomingHttpHeaders, IncomingMessage, Server } from 'node:http';
import { createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

import express from 'express';
import httpProxy from 'http-proxy';

import { dropSandboxSecret, hasSandboxSecret, isRequestAllowed, requireSandboxSecret } from '../../src/access.js';

describe('hasSandboxSecret', () => {
    it('accepts only the exact secret as a bearer token', () => {
        assert.equal(hasSandboxSecret({ authorization: 'Bearer s3cret' }, 's3cret'), true);
        assert.equal(hasSandboxSecret({ authorization: 'Bearer s3cre' }, 's3cret'), false);
        assert.equal(hasSandboxSecret({ authorization: 'Basic s3cret' }, 's3cret'), false);
        assert.equal(hasSandboxSecret({}, 's3cret'), false);
    });
});

describe('isRequestAllowed', () => {
    it('allows every request when no secret is configured', () => {
        assert.equal(isRequestAllowed({}, undefined), true);
    });

    it('allows only the holder of a configured secret', () => {
        assert.equal(isRequestAllowed({ authorization: 'Bearer s3cret' }, 's3cret'), true);
        assert.equal(isRequestAllowed({}, 's3cret'), false);
    });
});

describe('dropSandboxSecret', () => {
    const fakeRequest = (headers: IncomingHttpHeaders, rawHeaders: string[]) =>
        ({ headers, rawHeaders }) as IncomingMessage;

    it('removes the secret when one is configured', () => {
        const req = fakeRequest({ authorization: 'Bearer s3cret', host: 'sandbox' }, [
            'Host',
            'sandbox',
            'Authorization',
            'Bearer s3cret',
        ]);
        dropSandboxSecret(req, 's3cret');
        assert.deepEqual(req.headers, { host: 'sandbox' });
        assert.deepEqual(req.rawHeaders, ['Host', 'sandbox']);
    });

    it('keeps the header when no secret is configured, since it then belongs to the app', () => {
        const req = fakeRequest({ authorization: 'Basic dXNlcjpwYXNz' }, ['Authorization', 'Basic dXNlcjpwYXNz']);
        dropSandboxSecret(req, undefined);
        assert.deepEqual(req.headers, { authorization: 'Basic dXNlcjpwYXNz' });
        assert.deepEqual(req.rawHeaders, ['Authorization', 'Basic dXNlcjpwYXNz']);
    });
});

describe('requireSandboxSecret', () => {
    let server: Server;
    let base: string;

    before(async () => {
        const app = express();
        app.use(requireSandboxSecret('s3cret'));
        app.post('/exec', (req, res) => {
            res.json({ authorization: req.headers.authorization ?? null, rawHeaders: req.rawHeaders });
        });
        server = app.listen(0, '127.0.0.1');
        await once(server, 'listening');
        base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });

    after(() => {
        server.close();
    });

    it('answers 401 to a request without the secret', async () => {
        const res = await fetch(`${base}/exec`, { method: 'POST' });
        assert.equal(res.status, 401);
    });

    it('answers 401 to a wrong secret', async () => {
        const res = await fetch(`${base}/exec`, { method: 'POST', headers: { Authorization: 'Bearer nope' } });
        assert.equal(res.status, 401);
    });

    it('passes a request with the secret on to the route, without the secret', async () => {
        const res = await fetch(`${base}/exec`, { method: 'POST', headers: { Authorization: 'Bearer s3cret' } });
        assert.equal(res.status, 200);
        const body = (await res.json()) as { authorization: string | null; rawHeaders: string[] };
        assert.equal(body.authorization, null);
        assert.ok(!body.rawHeaders.some((h) => h.toLowerCase() === 'authorization'));
    });
});

// Wired as main.ts wires the secret check in front of a bridge.
describe('a bridge behind the secret', () => {
    const received: IncomingHttpHeaders[] = [];
    let target: Server;
    let sandbox: Server;
    let proxy: httpProxy;
    let port: number;

    before(async () => {
        target = createServer((req, res) => {
            received.push(req.headers);
            res.end('ok');
        });
        target.on('upgrade', (req, socket) => {
            received.push(req.headers);
            socket.end('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n');
        });
        target.listen(0, '127.0.0.1');
        await once(target, 'listening');

        proxy = httpProxy.createProxyServer({ target: `http://127.0.0.1:${(target.address() as AddressInfo).port}` });
        const app = express();
        app.use(requireSandboxSecret('s3cret'));
        app.use((req, res) => proxy.web(req, res));
        sandbox = createServer(app);
        sandbox.on('upgrade', (req, socket, head) => {
            if (!isRequestAllowed(req.headers, 's3cret')) {
                socket.destroy();
                return;
            }
            dropSandboxSecret(req, 's3cret');
            proxy.ws(req, socket, head);
        });
        sandbox.listen(0, '127.0.0.1');
        await once(sandbox, 'listening');
        port = (sandbox.address() as AddressInfo).port;
    });

    after(() => {
        proxy.close();
        sandbox.close();
        target.close();
    });

    it('does not pass the secret on to the target over HTTP', async () => {
        received.length = 0;
        const res = await fetch(`http://127.0.0.1:${port}/app`, { headers: { Authorization: 'Bearer s3cret' } });
        assert.equal(res.status, 200);
        assert.equal(received.length, 1);
        assert.equal(received[0].authorization, undefined);
    });

    it('does not pass the secret on to the target over a WebSocket upgrade', async () => {
        received.length = 0;
        const upgrade = request({
            port,
            host: '127.0.0.1',
            path: '/app/ws',
            headers: {
                Authorization: 'Bearer s3cret',
                Connection: 'Upgrade',
                Upgrade: 'websocket',
                'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
                'Sec-WebSocket-Version': '13',
            },
        });
        upgrade.end();
        const [res, socket] = await once(upgrade, 'upgrade');
        socket.destroy();
        assert.equal(res.statusCode, 101);
        assert.equal(received.length, 1);
        assert.equal(received[0].authorization, undefined);
    });
});

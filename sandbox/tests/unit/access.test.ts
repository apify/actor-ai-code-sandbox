/* eslint-disable @typescript-eslint/no-floating-promises -- node:test's describe/it return promises by design */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { IncomingHttpHeaders, IncomingMessage, Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

import express from 'express';

import { admitRequest, hasSandboxSecret, requireSandboxSecret } from '../../src/access.js';

describe('hasSandboxSecret', () => {
    it('accepts only the exact secret as a bearer token', () => {
        assert.equal(hasSandboxSecret({ authorization: 'Bearer s3cret' }, 's3cret'), true);
        assert.equal(hasSandboxSecret({ authorization: 'Bearer s3cre' }, 's3cret'), false);
        assert.equal(hasSandboxSecret({ authorization: 'Basic s3cret' }, 's3cret'), false);
        assert.equal(hasSandboxSecret({}, 's3cret'), false);
    });
});

describe('admitRequest', () => {
    const fakeRequest = (headers: IncomingHttpHeaders, rawHeaders: string[]) =>
        ({ headers, rawHeaders }) as IncomingMessage;

    it('admits the holder of a configured secret and removes the secret', () => {
        const req = fakeRequest({ authorization: 'Bearer s3cret', host: 'sandbox' }, [
            'Host',
            'sandbox',
            'Authorization',
            'Bearer s3cret',
        ]);
        assert.equal(admitRequest(req, 's3cret'), true);
        assert.deepEqual(req.headers, { host: 'sandbox' });
        assert.deepEqual(req.rawHeaders, ['Host', 'sandbox']);
    });

    it('refuses a request without the configured secret', () => {
        assert.equal(admitRequest(fakeRequest({}, []), 's3cret'), false);
        assert.equal(admitRequest(fakeRequest({ authorization: 'Bearer nope' }, []), 's3cret'), false);
    });

    it('admits every request when no secret is configured and keeps its header, since it then belongs to the app', () => {
        const req = fakeRequest({ authorization: 'Basic dXNlcjpwYXNz' }, ['Authorization', 'Basic dXNlcjpwYXNz']);
        assert.equal(admitRequest(req, undefined), true);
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

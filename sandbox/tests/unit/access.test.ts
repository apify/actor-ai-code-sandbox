/* eslint-disable @typescript-eslint/no-floating-promises -- node:test's describe/it return promises by design */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

import express from 'express';

import { hasSandboxSecret, isRequestAllowed, requireSandboxSecret } from '../../src/access.js';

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

describe('requireSandboxSecret', () => {
    let server: Server;
    let base: string;

    before(async () => {
        const app = express();
        app.use(requireSandboxSecret('s3cret'));
        app.post('/exec', (_req, res) => {
            res.json({ ok: true });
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

    it('passes a request with the secret on to the route', async () => {
        const res = await fetch(`${base}/exec`, { method: 'POST', headers: { Authorization: 'Bearer s3cret' } });
        assert.equal(res.status, 200);
    });
});

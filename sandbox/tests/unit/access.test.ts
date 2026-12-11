/* eslint-disable @typescript-eslint/no-floating-promises -- node:test's describe/it return promises by design */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
    accessCookie,
    accessRedirectPage,
    decideAccess,
    isSameSecret,
    presentedSecret,
    splitAccessParam,
} from '../../src/access.js';

const OWN_ORIGIN = 'https://abc.runs.apify.net';

describe('isSameSecret', () => {
    it('accepts only the exact secret', () => {
        assert.equal(isSameSecret('s3cret', 's3cret'), true);
        assert.equal(isSameSecret('s3cre', 's3cret'), false);
        assert.equal(isSameSecret('', 's3cret'), false);
        assert.equal(isSameSecret(undefined, 's3cret'), false);
    });
});

describe('presentedSecret', () => {
    it('reads the bearer header', () => {
        assert.equal(presentedSecret({ authorization: 'Bearer abc' }, OWN_ORIGIN), 'abc');
        assert.equal(presentedSecret({ authorization: 'Basic abc' }, OWN_ORIGIN), undefined);
    });

    it('reads the cookie that accessCookie sets', () => {
        const cookie = accessCookie('a b;c').split(';')[0];
        assert.equal(presentedSecret({ cookie: `other=1; ${cookie}` }, OWN_ORIGIN), 'a b;c');
    });

    it('ignores the cookie on a request another origin started', () => {
        const cookie = accessCookie('abc').split(';')[0];
        for (const site of ['same-site', 'cross-site']) {
            assert.equal(presentedSecret({ cookie, 'sec-fetch-site': site }, OWN_ORIGIN), undefined);
        }
        for (const site of ['same-origin', 'none']) {
            assert.equal(presentedSecret({ cookie, 'sec-fetch-site': site }, OWN_ORIGIN), 'abc');
        }
        // No Sec-Fetch-Site: fall back to the Origin header.
        assert.equal(presentedSecret({ cookie, origin: 'https://other.runs.apify.net' }, OWN_ORIGIN), undefined);
        assert.equal(presentedSecret({ cookie, origin: OWN_ORIGIN }, OWN_ORIGIN), 'abc');
        assert.equal(
            presentedSecret({ cookie, origin: 'http://localhost:4321', host: 'localhost:4321' }, OWN_ORIGIN),
            'abc',
        );
        // The bearer header is not sent by a browser on its own, so it always counts.
        assert.equal(
            presentedSecret({ authorization: 'Bearer abc', 'sec-fetch-site': 'cross-site' }, OWN_ORIGIN),
            'abc',
        );
    });

    it('ignores other cookies and malformed values', () => {
        assert.equal(presentedSecret({ cookie: 'other=abc; xsandbox_secret=abc' }, OWN_ORIGIN), undefined);
        assert.equal(presentedSecret({ cookie: 'sandbox_secret=%E0%A4%A' }, OWN_ORIGIN), undefined);
        assert.equal(presentedSecret({}, OWN_ORIGIN), undefined);
    });
});

describe('accessCookie', () => {
    it('is not readable by scripts and not sent from other sites', () => {
        const attributes = accessCookie('abc').split('; ');
        for (const attribute of ['HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/']) {
            assert.ok(attributes.includes(attribute), attribute);
        }
    });
});

describe('splitAccessParam', () => {
    it('removes the secret and keeps the other parameters', () => {
        assert.deepEqual(splitAccessParam('/shell?launch=claude&sandboxSecret=abc'), {
            secret: 'abc',
            url: '/shell?launch=claude',
        });
        assert.deepEqual(splitAccessParam('/?sandboxSecret=a%20b'), { secret: 'a b', url: '/' });
    });

    it('leaves URLs without the secret alone', () => {
        assert.deepEqual(splitAccessParam('/browse'), { secret: undefined, url: '/browse' });
        assert.deepEqual(splitAccessParam('/fs/a?download=1'), { secret: undefined, url: '/fs/a?download=1' });
    });
});

describe('accessRedirectPage', () => {
    it('escapes the target URL', () => {
        const page = accessRedirectPage('/shell?arg="><script>alert(1)</script>&x=1');
        assert.ok(!page.includes('<script>'));
        assert.ok(!page.includes('arg="'));
    });
});

describe('decideAccess', () => {
    const decide = (request: {
        method?: string;
        url?: string;
        headers?: Record<string, string>;
        isBridged?: boolean;
    }) =>
        decideAccess({ method: 'GET', url: '/exec', headers: {}, isBridged: false, ...request }, 's3cret', OWN_ORIGIN);
    const bearer = { authorization: 'Bearer s3cret' };

    it('gives every route to the holder of the secret', () => {
        assert.equal(decide({ method: 'POST', headers: bearer }), 'full');
        assert.equal(decide({ method: 'POST', headers: bearer, isBridged: true }), 'full');
    });

    it('denies a request without the secret', () => {
        assert.equal(decide({ method: 'POST' }), 'denied');
        assert.equal(decide({ method: 'POST', headers: { authorization: 'Bearer wrong' } }), 'denied');
        assert.equal(decide({ url: '/?sandboxSecret=wrong' }), 'denied');
    });

    it('never gives a built-in route to a request without the secret, bridged or not', () => {
        assert.equal(decide({ method: 'POST', isBridged: true }), 'bridgeOnly');
        assert.equal(decide({ url: '/shell/ws', isBridged: true }), 'bridgeOnly');
    });

    it('trades the secret in a GET link for the cookie, also when the cookie is already there', () => {
        const cookie = accessCookie('s3cret').split(';')[0];
        assert.equal(decide({ url: '/browse?sandboxSecret=s3cret' }), 'setCookie');
        assert.equal(decide({ url: '/browse?sandboxSecret=s3cret', headers: { cookie } }), 'setCookie');
        assert.equal(decide({ method: 'POST', url: '/exec?sandboxSecret=s3cret' }), 'denied');
    });

    it('refuses any other request with the secret in its URL, so the URL goes no further', () => {
        assert.equal(decide({ method: 'POST', url: '/app?sandboxSecret=s3cret', isBridged: true }), 'denied');
        assert.equal(decide({ method: 'POST', url: '/exec?sandboxSecret=s3cret', headers: bearer }), 'denied');
    });
});

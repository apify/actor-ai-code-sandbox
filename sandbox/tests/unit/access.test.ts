/* eslint-disable @typescript-eslint/no-floating-promises -- node:test's describe/it return promises by design */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { accessCookie, accessRedirectPage, isSameSecret, presentedSecret, splitAccessParam } from '../../src/access.js';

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
        assert.equal(presentedSecret({ authorization: 'Bearer abc' }), 'abc');
        assert.equal(presentedSecret({ authorization: 'Basic abc' }), undefined);
    });

    it('reads the cookie that accessCookie sets', () => {
        const cookie = accessCookie('a b;c').split(';')[0];
        assert.equal(presentedSecret({ cookie: `other=1; ${cookie}` }), 'a b;c');
    });

    it('ignores other cookies and malformed values', () => {
        assert.equal(presentedSecret({ cookie: 'other=abc; xsandbox_secret=abc' }), undefined);
        assert.equal(presentedSecret({ cookie: 'sandbox_secret=%E0%A4%A' }), undefined);
        assert.equal(presentedSecret({}), undefined);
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

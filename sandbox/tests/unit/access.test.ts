/* eslint-disable @typescript-eslint/no-floating-promises -- node:test's describe/it return promises by design */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { hasSandboxSecret } from '../../src/access.js';

describe('hasSandboxSecret', () => {
    it('accepts only the exact secret as a bearer token', () => {
        assert.equal(hasSandboxSecret({ authorization: 'Bearer s3cret' }, 's3cret'), true);
        assert.equal(hasSandboxSecret({ authorization: 'Bearer s3cre' }, 's3cret'), false);
        assert.equal(hasSandboxSecret({ authorization: 'Basic s3cret' }, 's3cret'), false);
        assert.equal(hasSandboxSecret({}, 's3cret'), false);
    });
});

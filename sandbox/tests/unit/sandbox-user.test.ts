/* eslint-disable @typescript-eslint/no-floating-promises -- node:test's describe/it return promises by design */
import assert from 'node:assert/strict';
import { homedir } from 'node:os';
import { describe, it } from 'node:test';

import { SANDBOX_USER, sandboxUserEnv, sandboxUserHome, sandboxUserSpawnOptions } from '../../src/sandbox-user.js';

describe('sandbox user', () => {
    it('starts children as the sandbox user when the Actor runs as root', () => {
        assert.deepEqual(sandboxUserSpawnOptions(0), { uid: SANDBOX_USER.uid, gid: SANDBOX_USER.gid });
        assert.notEqual(SANDBOX_USER.uid, 0);
        assert.equal(sandboxUserEnv(0).HOME, SANDBOX_USER.home);
        assert.equal(sandboxUserHome(0), SANDBOX_USER.home);
    });

    it('keeps the current user when the Actor does not run as root', () => {
        assert.deepEqual(sandboxUserSpawnOptions(1000), {});
        assert.deepEqual(sandboxUserEnv(1000), {});
        assert.equal(sandboxUserHome(1000), homedir());
    });
});

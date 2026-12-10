/**
 * The unprivileged user that sandboxed code runs as.
 *
 * The Actor's own process stays root: it holds the run's platform variables
 * and installs system packages. Code from /exec, the shell and MCP runs as
 * this user instead, so it cannot read the Actor process or change the image.
 * The Dockerfile creates the user with the same ids.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const SANDBOX_USER = { name: 'sandbox', uid: 1001, gid: 1001, home: '/home/sandbox' } as const;

/** Only root can switch users; a local run as a normal user keeps that user. */
const canSwitchUser = (uid = process.getuid?.()): boolean => uid === 0;

/** `spawn()` options that start a child as the sandbox user. */
export const sandboxUserSpawnOptions = (uid = process.getuid?.()): { uid?: number; gid?: number } =>
    canSwitchUser(uid) ? { uid: SANDBOX_USER.uid, gid: SANDBOX_USER.gid } : {};

/** Variables that tell a child who it runs as; without them tools would write to root's home. */
export const sandboxUserEnv = (uid = process.getuid?.()): NodeJS.ProcessEnv =>
    canSwitchUser(uid) ? { HOME: SANDBOX_USER.home, USER: SANDBOX_USER.name, LOGNAME: SANDBOX_USER.name } : {};

/** Home directory of whoever sandboxed code runs as. */
export const sandboxUserHome = (uid = process.getuid?.()): string =>
    canSwitchUser(uid) ? SANDBOX_USER.home : homedir();

/** Hand paths the Actor wrote over to the sandbox user, so sandboxed code can change them. */
export const giveToSandboxUser = async (...paths: string[]): Promise<void> => {
    if (!canSwitchUser()) return;
    await Promise.all(paths.map(async (p) => fs.lchown(p, SANDBOX_USER.uid, SANDBOX_USER.gid).catch(() => undefined)));
};

/** Same, for a whole tree. Symlinks are not followed. */
export const giveTreeToSandboxUser = async (...roots: string[]): Promise<void> => {
    if (!canSwitchUser()) return;
    await execFileAsync('chown', ['-Rh', `${SANDBOX_USER.uid}:${SANDBOX_USER.gid}`, ...roots]);
};

/** `mkdir -p` whose new directories belong to the sandbox user. */
export const mkdirForSandboxUser = async (dir: string): Promise<void> => {
    const firstCreated = await fs.mkdir(dir, { recursive: true });
    if (!firstCreated) return;
    const created = [dir];
    while (created[0] !== firstCreated && created[0] !== path.dirname(created[0])) {
        created.unshift(path.dirname(created[0]));
    }
    await giveToSandboxUser(...created);
};

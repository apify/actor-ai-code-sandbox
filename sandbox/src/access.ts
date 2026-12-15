/**
 * Optional secret for the sandbox's HTTP API (the `sandboxSecret` input).
 * Every request must send it as `Authorization: Bearer <secret>`.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import type { IncomingHttpHeaders, IncomingMessage } from 'node:http';

import type { NextFunction, Request, Response } from 'express';

const digest = (value: string): Buffer => createHash('sha256').update(value).digest();

/** Whether the request carries the secret. Hashing first gives timingSafeEqual equal lengths. */
export const hasSandboxSecret = (headers: IncomingHttpHeaders, sandboxSecret: string): boolean => {
    const bearer = /^Bearer (.+)$/i.exec(headers.authorization ?? '');
    return bearer !== null && timingSafeEqual(digest(bearer[1]), digest(sandboxSecret));
};

/**
 * Whether a request may reach the sandbox: any request without a secret configured, only its holder with one.
 * An admitted request loses the secret, so nothing behind the check receives it.
 * The MCP transport reads rawHeaders, the bridges and the shell read headers.
 */
export const admitRequest = (req: IncomingMessage, sandboxSecret: string | undefined): boolean => {
    if (!sandboxSecret) return true;
    if (!hasSandboxSecret(req.headers, sandboxSecret)) return false;
    delete req.headers.authorization;
    req.rawHeaders = req.rawHeaders.filter((_, i, raw) => raw[i - (i % 2)].toLowerCase() !== 'authorization');
    return true;
};

/** Answers 401 to a request without the secret and removes the secret from the rest. Register it before every route. */
export const requireSandboxSecret =
    (sandboxSecret: string | undefined) =>
    (req: Request, res: Response, next: NextFunction): void => {
        if (!admitRequest(req, sandboxSecret)) {
            res.status(401).json({ error: 'Sandbox secret required' });
            return;
        }
        next();
    };

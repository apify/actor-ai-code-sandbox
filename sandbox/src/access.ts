/**
 * Optional secret for the sandbox's HTTP API (the `sandboxSecret` input).
 * Every request must send it as `Authorization: Bearer <secret>`.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';

import type { NextFunction, Request, Response } from 'express';

const digest = (value: string): Buffer => createHash('sha256').update(value).digest();

/** Whether the request carries the secret. Hashing first gives timingSafeEqual equal lengths. */
export const hasSandboxSecret = (headers: IncomingHttpHeaders, sandboxSecret: string): boolean => {
    const bearer = /^Bearer (.+)$/i.exec(headers.authorization ?? '');
    return bearer !== null && timingSafeEqual(digest(bearer[1]), digest(sandboxSecret));
};

/** Whether a request may reach the sandbox: any request without a secret configured, only its holder with one. */
export const isRequestAllowed = (headers: IncomingHttpHeaders, sandboxSecret: string | undefined): boolean =>
    !sandboxSecret || hasSandboxSecret(headers, sandboxSecret);

/** Answers 401 to a request without the secret. Register it before every route. */
export const requireSandboxSecret =
    (sandboxSecret: string | undefined) =>
    (req: Request, res: Response, next: NextFunction): void => {
        if (!isRequestAllowed(req.headers, sandboxSecret)) {
            res.status(401).json({ error: 'Sandbox secret required' });
            return;
        }
        next();
    };

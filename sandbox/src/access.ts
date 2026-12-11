/**
 * Optional secret for the sandbox's HTTP API (the `sandboxSecret` input).
 * Every request must send it as `Authorization: Bearer <secret>`.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';

const digest = (value: string): Buffer => createHash('sha256').update(value).digest();

/** Whether the request carries the secret. Hashing first gives timingSafeEqual equal lengths. */
export const hasSandboxSecret = (headers: IncomingHttpHeaders, sandboxSecret: string): boolean => {
    const bearer = /^Bearer (.+)$/i.exec(headers.authorization ?? '');
    return bearer !== null && timingSafeEqual(digest(bearer[1]), digest(sandboxSecret));
};

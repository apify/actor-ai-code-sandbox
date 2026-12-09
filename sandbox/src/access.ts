/**
 * Optional secret for the sandbox's HTTP API (the `sandboxSecret` input).
 *
 * API clients send it as `Authorization: Bearer <secret>`. A browser opens any
 * page once with `?sandboxSecret=<secret>` and gets a cookie in exchange.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';

export const ACCESS_QUERY_PARAM = 'sandboxSecret';
const ACCESS_COOKIE_NAME = 'sandbox_secret';

const digest = (value: string): Buffer => createHash('sha256').update(value).digest();

/** Constant-time comparison; hashing first makes the lengths equal. */
export const isSameSecret = (presented: string | undefined, expected: string): boolean =>
    presented !== undefined && timingSafeEqual(digest(presented), digest(expected));

/** The secret a request carries: the bearer header, else the access cookie. */
export const presentedSecret = (headers: IncomingHttpHeaders): string | undefined => {
    const bearer = /^Bearer (.+)$/i.exec(headers.authorization ?? '');
    if (bearer) return bearer[1];

    for (const pair of (headers.cookie ?? '').split(';')) {
        const separator = pair.indexOf('=');
        if (separator !== -1 && pair.slice(0, separator).trim() === ACCESS_COOKIE_NAME) {
            try {
                return decodeURIComponent(pair.slice(separator + 1).trim());
            } catch {
                return undefined;
            }
        }
    }
    return undefined;
};

/**
 * Set-Cookie value for a browser that presented the secret. SameSite=Strict:
 * another site must not be able to ride the cookie, and a plain GET of
 * /shell?arg=... already runs a command.
 */
export const accessCookie = (secret: string): string =>
    `${ACCESS_COOKIE_NAME}=${encodeURIComponent(secret)}; Path=/; HttpOnly; Secure; SameSite=Strict`;

/** Split the secret off a request URL, so it does not stay in the address bar. */
export const splitAccessParam = (url: string): { secret: string | undefined; url: string } => {
    const queryStart = url.indexOf('?');
    if (queryStart === -1) return { secret: undefined, url };

    const params = new URLSearchParams(url.slice(queryStart + 1));
    const secret = params.get(ACCESS_QUERY_PARAM) ?? undefined;
    params.delete(ACCESS_QUERY_PARAM);
    const rest = params.toString();
    return { secret, url: url.slice(0, queryStart) + (rest ? `?${rest}` : '') };
};

const escapeHtml = (text: string): string => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/**
 * Page that sends the browser on to `url` after the cookie is set. A 302 would
 * not do: the browser withholds a SameSite=Strict cookie from a redirect that
 * started on another site.
 */
export const accessRedirectPage = (url: string): string =>
    `<!doctype html><meta http-equiv="refresh" content="0;url=${escapeHtml(url)}"><title>Apify AI Code Sandbox</title>`;

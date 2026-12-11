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

/**
 * Whether a page on another origin made the browser send this request. Other
 * sandboxes share this one's site, so SameSite=Strict does not keep the cookie
 * from them. `ownOrigin` covers browsers that send no Sec-Fetch-Site.
 */
const isFromOtherOrigin = (headers: IncomingHttpHeaders, ownOrigin: string): boolean => {
    const fetchSite = headers['sec-fetch-site'];
    if (fetchSite !== undefined) return fetchSite !== 'same-origin' && fetchSite !== 'none';
    const { origin, host } = headers;
    return origin !== undefined && origin !== ownOrigin && origin.replace(/^https?:\/\//, '') !== host;
};

/** The secret a request carries: the bearer header, else the access cookie. */
export const presentedSecret = (headers: IncomingHttpHeaders, ownOrigin: string): string | undefined => {
    const bearer = /^Bearer (.+)$/i.exec(headers.authorization ?? '');
    if (bearer) return bearer[1];
    if (isFromOtherOrigin(headers, ownOrigin)) return undefined;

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

/**
 * What a request may reach when a secret is configured:
 * - `full`: every route; the caller presented the secret.
 * - `setCookie`: a browser opened a link with the secret; answer with the cookie.
 * - `bridgeOnly`: no secret on a bridged path. A bridge exists to share a server
 *   running in the sandbox, so it stays open, but the request must go to the
 *   bridge alone: a bridge path can be a prefix of a built-in route.
 * - `denied`: everything else.
 */
export type AccessDecision = 'full' | 'setCookie' | 'bridgeOnly' | 'denied';

export const decideAccess = (
    request: { method?: string; url: string; headers: IncomingHttpHeaders; isBridged: boolean },
    sandboxSecret: string,
    ownOrigin: string,
): AccessDecision => {
    // Checked before the cookie, so a link with the secret never keeps it in the address bar.
    // Only a GET is answered with the cookie; any other request would go on to a log line or a
    // bridge with the secret still in its URL.
    const isSecretInUrl = isSameSecret(splitAccessParam(request.url).secret, sandboxSecret);
    if (isSecretInUrl) return request.method === 'GET' ? 'setCookie' : 'denied';
    if (isSameSecret(presentedSecret(request.headers, ownOrigin), sandboxSecret)) return 'full';
    return request.isBridged ? 'bridgeOnly' : 'denied';
};

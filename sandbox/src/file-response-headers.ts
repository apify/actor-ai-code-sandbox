/**
 * Headers for serving workspace files from /fs.
 *
 * Workspace files are untrusted (agents save scraped pages, repos bring their
 * own HTML/SVG), but they are served from the same origin as /exec. A file the
 * browser renders as an active document would run its script with full control
 * of the sandbox, so file responses are rendered inert: the CSP sandbox gives
 * the document an opaque origin with scripts disabled, and anything that is not
 * a known-inert type is sent as a download instead of rendered at all.
 */

/** Same policy raw.githubusercontent.com uses for user content: no scripts, no subresources, opaque origin. */
const FILE_CONTENT_SECURITY_POLICY = "default-src 'none'; style-src 'unsafe-inline'; sandbox";

const ACTIVE_TEXT_TYPES = new Set(['text/html', 'text/mathml']);

/**
 * True for types a browser displays without running anything: plain text,
 * JSON and non-SVG media. HTML, XML/XSLT, SVG and every other application/*
 * type are not inert.
 */
export const isInertMimeType = (mimeType: string): boolean => {
    const type = mimeType.split(';')[0].trim().toLowerCase();
    if (type.includes('xml') || ACTIVE_TEXT_TYPES.has(type)) return false;
    return /^(?:text|image|audio|video)\/[\w.+-]+$/.test(type) || type === 'application/json';
};

/**
 * Headers for a GET /fs file response, besides Content-Type and Content-Length.
 * `downloadName` is set for an explicit download (`?download=1`).
 */
export const fileResponseHeaders = (mimeType: string, downloadName?: string): Record<string, string> => {
    const headers: Record<string, string> = { 'X-Content-Type-Options': 'nosniff' };
    // A browser plays audio and video in a media page that the CSP sandbox breaks; these types run no script.
    if (!/^(?:audio|video)\//i.test(mimeType)) headers['Content-Security-Policy'] = FILE_CONTENT_SECURITY_POLICY;
    if (downloadName) {
        headers['Content-Disposition'] = `attachment; filename="${downloadName}"`;
    } else if (!isInertMimeType(mimeType)) {
        headers['Content-Disposition'] = 'attachment';
    }
    return headers;
};

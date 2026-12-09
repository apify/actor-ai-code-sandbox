/**
 * Type definitions for the Apify AI Code Sandbox Actor
 */

/**
 * A bridge exposes a local server (running inside the sandbox) at a public
 * URL path on the container.
 */
export interface Bridge {
    /** Exposed URL path on the container (e.g., /openclaw) */
    path: string;
    /** Full URL of the local service to forward to (e.g., http://127.0.0.1:18789/openclaw) */
    target: string;
}

export interface ActorInput {
    /**
     * Skill packages to install for the AI coding agent (SKILLS.md files).
     * Accepts one skill per line — a GitHub `owner/repo` (e.g. `anthropics/skills`)
     * or repo URL (e.g. `https://github.com/anthropics/skills`); blank lines and
     * `#` comments ignored — or a JSON array of skill name strings.
     */
    agentSkills?: string;

    /**
     * Node.js dependencies for JavaScript and TypeScript code execution.
     * Accepts either npm CLI-style lines (one `package@version` per line, missing
     * `@version` defaults to `latest`) or a JSON object (`{ "pkg": "version" }`).
     */
    nodeDependencies?: string;

    /**
     * Python requirements in requirements.txt format for Python code execution
     * Format: one package per line with optional version specifiers
     * Example: "requests==2.31.0\npandas>=2.0.0\nnumpy"
     */
    pythonRequirements?: string;

    /**
     * Optional bash script to customize the sandbox environment
     * Runs after dependency installation in /sandbox directory
     */
    initBashScript?: string;

    /**
     * Secret environment variables exposed ONLY to the init script; they are
     * dropped before the shell, MCP server, and code execution start. Accepts
     * either dotenv-style KEY=VALUE lines or a JSON object. Encrypted at rest by
     * Apify (isSecret in input schema).
     */
    envVars?: string;

    /**
     * Pass the Apify platform environment variables (ACTOR_* storage IDs, run
     * metadata, ...) to the sandbox: init script, shell, and code execution.
     * APIFY_TOKEN is always passed.
     * @default false
     */
    passPlatformEnvVars?: boolean;

    /**
     * When set, every request except those on bridged paths must carry this
     * secret: `Authorization: Bearer <secret>`, or the cookie a browser gets by
     * opening a page with `?sandboxSecret=<secret>`.
     */
    sandboxSecret?: string;

    /**
     * Graceful shutdown timeout in seconds if no activity is detected.
     * Activity includes HTTP requests and shell interaction.
     * @default 900 (15 minutes)
     */
    idleTimeoutSecs?: number;

    /**
     * Bridges exposing local servers at public URL paths on the container.
     * Maps exposed paths to local service URLs.
     * Example: [{ "path": "/openclaw", "target": "http://127.0.0.1:18789/openclaw" }]
     */
    bridges?: Bridge[];

    /**
     * MCP Connector IDs the Actor can use. At runtime the platform exposes
     * each Connector as a proxy at `${APIFY_MCP_PROXY_URL}/<connectorId>`,
     * and the sandbox writes the list to `/sandbox/mcp.json` on startup
     * so tools like `mcpc connect` can pick them up.
     */
    mcpConnectors?: string[];
}

// Environment setup for code execution (Node.js and Python)
import { exec, execFile, spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

import { log } from 'apify';

import {
    INIT_SCRIPT_HEARTBEAT_INTERVAL_MS,
    INIT_SCRIPT_TIMEOUT_MS,
    JS_TS_CODE_DIR,
    NODE_MODULES_DIR,
    PYTHON_BIN_DIR,
    PYTHON_CODE_DIR,
    PYTHON_VENV_DIR,
    SANDBOX_DIR,
} from './consts.js';
import { stripPlatformEnvVars } from './env-vars.js';
import { sandboxUserEnv } from './sandbox-user.js';
import { setStatusMessage } from './status.js';

const execAsync = promisify(exec);
const execFileAsync = promisify(execFile);

/**
 * Initialize code execution directories
 * Creates /sandbox/py and /sandbox/js-ts directories with 755 permissions
 */
export const initializeCodeDirectories = async (): Promise<void> => {
    log.debug('Initializing code execution directories');
    try {
        // Create Python code directory
        await fs.mkdir(PYTHON_CODE_DIR, { recursive: true, mode: 0o755 });
        log.debug('Python code directory created', { path: PYTHON_CODE_DIR });

        // Create JS/TS code directory
        await fs.mkdir(JS_TS_CODE_DIR, { recursive: true, mode: 0o755 });
        log.debug('JavaScript/TypeScript code directory created', { path: JS_TS_CODE_DIR });

        log.debug('Code execution directories initialized successfully');
    } catch (error) {
        const err = error as Error;
        log.error('Failed to initialize code directories', { error: err.message });
        throw error;
    }
};

/**
 * Initialize Node.js execution environment
 * Checks if environment is already set up (from Dockerfile) before creating
 */
export const initializeNodeEnvironment = async (): Promise<void> => {
    log.debug('Initializing Node.js environment');
    try {
        // Check if environment is already set up (from Dockerfile)
        const packageJsonPath = path.join(JS_TS_CODE_DIR, 'package.json');
        const nodeModulesPath = NODE_MODULES_DIR;

        try {
            await fs.stat(packageJsonPath);
            await fs.stat(nodeModulesPath);
            log.info('Node.js environment already set up (pre-installed from Dockerfile)', {
                path: JS_TS_CODE_DIR,
                nodeModules: nodeModulesPath,
            });
            return;
        } catch {
            // Environment not fully set up, create it
            log.debug('Node.js environment not found, creating...');
        }

        // Initialize code directories first
        await initializeCodeDirectories();

        // Create node_modules directory inside js-ts
        await fs.mkdir(NODE_MODULES_DIR, { recursive: true, mode: 0o755 });
        log.debug('Node modules directory created', { path: NODE_MODULES_DIR });

        // Create package.json
        const packageJson = {
            name: 'apify-sandbox-js-ts',
            version: '1.0.0',
            description: 'Sandbox for JS/TS code execution',
            type: 'module',
        };
        await fs.writeFile(packageJsonPath, JSON.stringify(packageJson, null, 2));
        log.debug('Created package.json', { path: packageJsonPath });

        log.info('Node.js environment initialized successfully');
    } catch (error) {
        const err = error as Error;
        log.error('Failed to initialize Node.js environment', { error: err.message });
        throw error;
    }
};

/**
 * Initialize Python virtual environment
 * Checks if venv is already set up (from Dockerfile) before creating
 */
export const initializePythonEnvironment = async (): Promise<void> => {
    log.debug('Initializing Python virtual environment');
    try {
        // Check if venv already exists (pre-installed from Dockerfile)
        try {
            await fs.stat(PYTHON_VENV_DIR);
            await fs.stat(PYTHON_CODE_DIR);
            log.info('Python venv already set up (pre-installed from Dockerfile)', {
                path: PYTHON_VENV_DIR,
                codeDir: PYTHON_CODE_DIR,
            });
            return;
        } catch {
            // venv doesn't exist, create it
            log.debug('Python venv not found, creating...');
        }

        // Initialize code directories first
        await initializeCodeDirectories();

        // Create Python venv with clean environment to avoid conflicts
        log.debug('Creating Python venv', { path: PYTHON_VENV_DIR });

        // Blank out PYTHONHOME/VIRTUAL_ENV so inherited values can't conflict
        const cleanEnv: NodeJS.ProcessEnv = { ...process.env, PYTHONHOME: '', VIRTUAL_ENV: '' };

        await execAsync(`python3 -m venv ${PYTHON_VENV_DIR}`, {
            env: cleanEnv,
        });

        log.info('Python virtual environment initialized successfully', {
            path: PYTHON_VENV_DIR,
        });
    } catch (error) {
        const err = error as Error;
        log.error('Failed to initialize Python environment', { error: err.message });
        throw error;
    }
};

/**
 * Install Node.js libraries via npm
 * Note: apify-client is pre-installed from Dockerfile
 * Dependencies object format: { "package-name": "version", ... }
 * Example: { "zod": "^3.0", "axios": "latest" }
 */
export const installNodeLibraries = async (
    dependencies: Record<string, string> | undefined,
): Promise<{
    success: boolean;
    installed: string[];
    failed: { library: string; error: string }[];
}> => {
    if (!dependencies || Object.keys(dependencies).length === 0) {
        log.debug('No Node.js dependencies to install');
        return { success: true, installed: [], failed: [] };
    }

    const packageSpecs = Object.entries(dependencies).map(([pkg, version]) => `${pkg}@${version}`);
    log.info('Installing Node.js dependencies', { count: packageSpecs.length, packages: packageSpecs });
    await setStatusMessage('Installing Node.js dependencies');

    const installed: string[] = [];
    const failed: { library: string; error: string }[] = [];

    for (const [packageName, version] of Object.entries(dependencies)) {
        const packageSpec = `${packageName}@${version}`;
        try {
            log.debug('Installing Node.js dependency', { package: packageSpec });
            // Install packages in /sandbox/js-ts/node_modules
            // execFile (no shell): specs like `pkg@>=1.0` or `pkg@1 || 2` must reach
            // npm verbatim, not be parsed as shell redirects/operators.
            await execFileAsync('npm', ['install', '--save', packageSpec], {
                cwd: JS_TS_CODE_DIR,
                timeout: 120000, // 2 minutes per library
                env: {
                    ...process.env,
                    NODE_PATH: NODE_MODULES_DIR,
                },
            });

            installed.push(packageSpec);
            log.debug('Node.js dependency installed successfully', { package: packageSpec });
        } catch (error) {
            const err = error as Error;
            log.warning('Failed to install Node.js dependency', { package: packageSpec, error: err.message });
            failed.push({ library: packageSpec, error: err.message });
        }
    }

    const success = failed.length === 0;
    log.info('Node.js dependencies installation completed', { installed: installed.length, failed: failed.length });

    return { success, installed, failed };
};

/**
 * Install Python libraries via pip
 * Note: apify-client is pre-installed from Dockerfile
 * Requirements format: requirements.txt style string with one package per line
 * Example: "requests==2.31.0\npandas>=2.0.0\nnumpy"
 */
export const installPythonLibraries = async (
    requirementsTxt: string | undefined,
): Promise<{
    success: boolean;
    installed: string[];
    failed: { library: string; error: string }[];
}> => {
    if (!requirementsTxt || requirementsTxt.trim().length === 0) {
        log.debug('No Python requirements to install');
        return { success: true, installed: [], failed: [] };
    }

    // Parse requirements.txt format
    const requirements = requirementsTxt
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.length > 0 && !line.startsWith('#'));

    if (requirements.length === 0) {
        log.debug('No Python requirements to install (after parsing)');
        return { success: true, installed: [], failed: [] };
    }

    log.info('Installing Python requirements', { count: requirements.length, requirements });
    await setStatusMessage('Installing Python dependencies');

    const installed: string[] = [];
    const failed: { library: string; error: string }[] = [];

    // Ensure Python venv exists
    await initializePythonEnvironment();

    const pipBinary = path.join(PYTHON_BIN_DIR, 'pip');

    for (const requirement of requirements) {
        try {
            log.debug('Installing Python requirement', { requirement });
            // execFile (no shell): `numpy>=1.24` through a shell would redirect stdout
            // to a file named `=1.24` and silently drop the version constraint.
            await execFileAsync(pipBinary, ['install', requirement], {
                cwd: PYTHON_CODE_DIR,
                timeout: 120000, // 2 minutes per requirement
            });

            installed.push(requirement);
            log.debug('Python requirement installed successfully', { requirement });
        } catch (error) {
            const err = error as Error;
            log.warning('Failed to install Python requirement', { requirement, error: err.message });
            failed.push({ library: requirement, error: err.message });
        }
    }

    const success = failed.length === 0;
    log.info('Python requirements installation completed', { installed: installed.length, failed: failed.length });

    return { success, installed, failed };
};

/**
 * Install skills via npx skills CLI
 * Skills are SKILL.md files that provide specialized instructions for AI agents
 * Uses: npx -y skills add --global --yes --all <skill>
 */
export const installSkills = async (
    skills: string[] | undefined,
): Promise<{
    success: boolean;
    installed: string[];
    failed: { skill: string; error: string }[];
}> => {
    if (!skills || skills.length === 0) {
        log.debug('No skills to install');
        return { success: true, installed: [], failed: [] };
    }

    log.info('Installing skills', { count: skills.length, skills });

    const installed: string[] = [];
    const failed: { skill: string; error: string }[] = [];

    for (const skill of skills) {
        try {
            log.debug('Installing skill', { skill });
            await execFileAsync('npx', ['-y', 'skills', 'add', '--global', '--yes', '--all', skill], {
                timeout: 120000, // 2 minutes per skill
                cwd: SANDBOX_DIR,
            });

            installed.push(skill);
            log.debug('Skill installed successfully', { skill });
        } catch (error) {
            const err = error as Error;
            log.warning('Failed to install skill', { skill, error: err.message });
            failed.push({ skill, error: err.message });
        }
    }

    const success = failed.length === 0;
    log.info('Skills installation completed', { installed: installed.length, failed: failed.length });

    return { success, installed, failed };
};

/**
 * Setup complete execution environment
 * Initializes both Node.js and Python environments and installs specified dependencies and skills
 * In local mode (MODE=local), skips sandbox initialization
 */
export const setupExecutionEnvironment = async (input: {
    skills?: string[];
    nodeDependencies?: Record<string, string>;
    pythonRequirements?: string;
}): Promise<{
    success: boolean;
    skillsSetup: { success: boolean; installed: string[]; failed: { skill: string; error: string }[] };
    nodeSetup: { success: boolean; installed: string[]; failed: { library: string; error: string }[] };
    pythonSetup: { success: boolean; installed: string[]; failed: { library: string; error: string }[] };
    errors: string[];
}> => {
    const isLocalMode = process.env.MODE === 'local';

    log.info('Setting up complete execution environment', { mode: isLocalMode ? 'local' : 'production' });

    // In local mode, skip sandbox initialization and just return success
    if (isLocalMode) {
        log.info('Local mode detected - skipping sandbox environment setup');
        return {
            success: true,
            skillsSetup: { success: true, installed: [], failed: [] },
            nodeSetup: { success: true, installed: [], failed: [] },
            pythonSetup: { success: true, installed: [], failed: [] },
            errors: [],
        };
    }

    const errors: string[] = [];

    try {
        // Initialize both environments
        await Promise.all([initializeNodeEnvironment(), initializePythonEnvironment()]);
    } catch (error) {
        const err = error as Error;
        errors.push(`Environment initialization failed: ${err.message}`);
        log.error('Environment initialization failed', { error: err.message });
    }

    // Install skills and dependencies
    const [skillsSetup, nodeSetup, pythonSetup] = await Promise.all([
        installSkills(input.skills),
        installNodeLibraries(input.nodeDependencies),
        installPythonLibraries(input.pythonRequirements),
    ]);

    const success = errors.length === 0 && skillsSetup.success && nodeSetup.success && pythonSetup.success;

    log.info('Execution environment setup completed', {
        success,
        skillsInstalled: skillsSetup.installed.length,
        skillsFailed: skillsSetup.failed.length,
        nodeDependenciesInstalled: nodeSetup.installed.length,
        nodeDependenciesFailed: nodeSetup.failed.length,
        pythonRequirementsInstalled: pythonSetup.installed.length,
        pythonRequirementsFailed: pythonSetup.failed.length,
    });

    return {
        success,
        skillsSetup,
        nodeSetup,
        pythonSetup,
        errors,
    };
};

/**
 * User-supplied environment variables (parsed from the secret `envVars` input).
 * Held in module scope so all execution paths share the same source of truth.
 */
let userEnvVars: Record<string, string> = {};

/**
 * Set the user-supplied environment variables. Called once during startup
 * after parsing the actor input.
 */
export const setUserEnvVars = (vars: Record<string, string>): void => {
    userEnvVars = { ...vars };
};

/**
 * Get the parsed user-supplied environment variables (read-only copy).
 */
export const getUserEnvVars = (): Record<string, string> => ({ ...userEnvVars });

/**
 * Whether Apify platform env vars (storage IDs, run metadata, ...) reach the
 * sandbox. APIFY_TOKEN is always passed. Off by default; set from the `passPlatformEnvVars` input.
 */
let passPlatformEnvVars = false;

export const setPassPlatformEnvVars = (pass: boolean): void => {
    passPlatformEnvVars = pass;
};

/**
 * Base environment for everything running inside the sandbox (init script,
 * code execution, shell): the Actor's process env, minus the Apify platform
 * variables (except APIFY_TOKEN) unless `passPlatformEnvVars` is enabled.
 */
export const getSandboxBaseEnvironment = (): NodeJS.ProcessEnv => ({
    ...(passPlatformEnvVars ? process.env : stripPlatformEnvVars(process.env)),
    ...sandboxUserEnv(),
});

/**
 * Get environment variables for code execution
 * Returns environment with paths to Python venv and Node modules
 */
export const getExecutionEnvironment = (): NodeJS.ProcessEnv => {
    // Layer user-supplied vars over the sandbox base env, before our infra paths
    // so the sandbox PATH/NODE_PATH/VIRTUAL_ENV/PYTHONHOME below always win.
    const env: NodeJS.ProcessEnv = { ...getSandboxBaseEnvironment(), ...userEnvVars };

    // Add Python venv to PATH
    const currentPath = env.PATH || '';
    env.PATH = `${PYTHON_BIN_DIR}:${currentPath}`;

    // Add Node modules to PATH
    env.PATH = `${path.join(NODE_MODULES_DIR, '.bin')}:${env.PATH}`;

    // Set Node.js to find modules in js-ts/node_modules
    env.NODE_PATH = NODE_MODULES_DIR;

    // Set Python to use the venv
    env.VIRTUAL_ENV = PYTHON_VENV_DIR;
    env.PYTHONHOME = '';

    return env;
};

/**
 * Buffers a text stream and forwards it to the log one complete line at a time,
 * each tagged with the given prefix. Partial lines are held until the newline
 * arrives; call flush() at the end to emit any trailing text.
 */
const createLineStreamer = (prefix: string) => {
    let buffer = '';
    return {
        push(text: string): void {
            buffer += text;
            const lines = buffer.split('\n');
            buffer = lines.pop() ?? '';
            for (const line of lines) {
                log.info(`${prefix} ${line}`);
            }
        },
        flush(): void {
            if (buffer.length > 0) {
                log.info(`${prefix} ${buffer}`);
                buffer = '';
            }
        },
    };
};

/**
 * Run a bash script, streaming its stdout/stderr to the log line-by-line as it
 * runs so progress is visible and failures are easy to pinpoint (instead of one
 * silent gap followed by a dump at the end). A heartbeat is logged periodically
 * so long, quiet steps (e.g. `npm install`) don't look like a hang. The full
 * output is still collected and returned for programmatic callers.
 */
const runScriptStreaming = async (
    scriptPath: string,
): Promise<{ stdout: string; stderr: string; exitCode: number | null; timedOut: boolean }> => {
    return new Promise((resolve) => {
        const child = spawn('bash', [scriptPath], {
            cwd: SANDBOX_DIR,
            env: getExecutionEnvironment(),
        });

        let stdout = '';
        let stderr = '';
        let timedOut = false;
        let settled = false;

        // stderr is streamed at info level too: tools like npm/apt/git write
        // normal progress there, so the exit code (not the stream) decides
        // success. Output is tagged so it's distinguishable from harness logs.
        const stdoutStreamer = createLineStreamer('[init]');
        const stderrStreamer = createLineStreamer('[init]');

        child.stdout?.on('data', (chunk: Buffer) => {
            const text = chunk.toString();
            stdout += text;
            stdoutStreamer.push(text);
        });
        child.stderr?.on('data', (chunk: Buffer) => {
            const text = chunk.toString();
            stderr += text;
            stderrStreamer.push(text);
        });

        const startedAt = Date.now();
        const heartbeat = setInterval(() => {
            log.info('Init script still running...', {
                elapsedSeconds: Math.round((Date.now() - startedAt) / 1000),
            });
        }, INIT_SCRIPT_HEARTBEAT_INTERVAL_MS);

        // spawn() has no built-in rejection on timeout (unlike the old exec
        // call), so enforce it here and kill the process if it overruns.
        const timer = setTimeout(() => {
            timedOut = true;
            child.kill('SIGKILL');
        }, INIT_SCRIPT_TIMEOUT_MS);

        const finish = (exitCode: number | null): void => {
            if (settled) return;
            settled = true;
            clearInterval(heartbeat);
            clearTimeout(timer);
            stdoutStreamer.flush();
            stderrStreamer.flush();
            resolve({ stdout, stderr, exitCode, timedOut });
        };

        // 'error' fires when bash itself can't be spawned (no 'close' follows).
        child.on('error', (err) => {
            stderr += err.message;
            finish(1);
        });
        child.on('close', (code) => finish(code));
    });
};

/**
 * Execute initialization bash script
 * Runs custom bash script in /sandbox directory to setup environment
 * In local mode (MODE=local), skips script execution
 */
export const executeInitScript = async (
    script: string,
): Promise<{
    success: boolean;
    stdout: string;
    stderr: string;
    exitCode: number;
}> => {
    const isLocalMode = process.env.MODE === 'local';
    log.debug('Executing init script', { scriptLength: script.length, mode: isLocalMode ? 'local' : 'production' });

    // In local mode, skip init script execution
    if (isLocalMode) {
        log.info('Local mode detected - skipping init script execution');
        return {
            success: true,
            stdout: '(skipped in local mode)',
            stderr: '',
            exitCode: 0,
        };
    }

    const tempFiles: string[] = [];

    try {
        // Validate script is not empty
        if (!script || script.trim().length === 0) {
            log.warning('Init script is empty');
            return {
                success: true,
                stdout: '',
                stderr: '',
                exitCode: 0,
            };
        }

        // Create temp file for script with unique ID
        const crypto = await import('node:crypto');
        const uniqueId = crypto.randomBytes(6).toString('hex');
        const tempFile = path.join('/tmp', `init-script-${uniqueId}.sh`);

        // Write script to temp file
        await fs.writeFile(tempFile, script, 'utf8');
        await fs.chmod(tempFile, 0o755);
        tempFiles.push(tempFile);

        log.debug('Init script written to temp file', { path: tempFile });

        // Execute the script, streaming output live so progress is visible and
        // failures are easy to locate (rather than dumping everything at the end).
        const startedAt = Date.now();
        const { stdout, stderr, exitCode, timedOut } = await runScriptStreaming(tempFile);
        const elapsedSeconds = ((Date.now() - startedAt) / 1000).toFixed(1);

        if (timedOut) {
            log.error('Init script timed out', {
                timeoutSeconds: INIT_SCRIPT_TIMEOUT_MS / 1000,
                elapsedSeconds,
            });
            return {
                success: false,
                stdout,
                stderr: stderr || `Init script timed out after ${INIT_SCRIPT_TIMEOUT_MS / 1000}s`,
                exitCode: exitCode ?? 1,
            };
        }

        if (exitCode === 0) {
            log.info('Init script execution completed', { elapsedSeconds });
            return { success: true, stdout, stderr, exitCode: 0 };
        }

        // Output was already streamed live above, so just summarise the failure.
        log.error('Init script execution failed', { exitCode, elapsedSeconds });
        return {
            success: false,
            stdout,
            stderr: stderr || 'Init script execution failed',
            exitCode: exitCode ?? 1,
        };
    } catch (error) {
        // Reaches here only if setup (e.g. writing the temp file) fails; the
        // script run itself reports failures via its exit code above.
        const err = error as Error;
        log.error('Failed to run init script', { error: err.message });
        return {
            success: false,
            stdout: '',
            stderr: err.message || 'Failed to run init script',
            exitCode: 1,
        };
    } finally {
        // Clean up temporary files
        for (const tempFile of tempFiles) {
            try {
                await fs.unlink(tempFile);
                log.debug('Cleaned up temp init script', { path: tempFile });
            } catch {
                log.debug('Failed to clean up temp init script', { path: tempFile });
            }
        }
    }
};

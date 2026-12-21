import { execFile, spawn, type ChildProcess } from "node:child_process";
import { rm } from "node:fs/promises";
import { createServer, type Server } from "node:net";
import { resolve } from "node:path";

const WORKER_DIR = resolve(import.meta.dirname, "..");
const WRANGLER_JS = resolve(WORKER_DIR, "node_modules", "wrangler", "bin", "wrangler.js");
const MAX_LOG_CHARS = 16_384;

function listenEphemeral(): Promise<{ readonly server: Server; readonly port: number }> {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (addr === null || typeof addr === "string") {
        server.close();
        reject(new Error("Failed to allocate port"));
        return;
      }
      resolvePort({ server, port: addr.port });
    });
  });
}

function closeServer(server: Server): Promise<void> {
  return new Promise((res, rej) => {
    server.close((err) => (err ? rej(err) : res()));
  });
}

/**
 * Allocates distinct HTTP and inspector ports while holding both sockets open until
 * distinct numbers are confirmed so the two calls cannot return the same port.
 */
async function allocateDistinctPorts(
  fixedHttpPort?: number,
): Promise<{ readonly port: number; readonly inspectorPort: number }> {
  const held: Server[] = [];
  const allocateInspector = async (port: number): Promise<number> => {
    const insp = await listenEphemeral();
    held.push(insp.server);
    return insp.port === port ? allocateInspector(port) : insp.port;
  };
  try {
    let port: number;
    if (fixedHttpPort !== undefined) {
      port = fixedHttpPort;
    } else {
      const http = await listenEphemeral();
      held.push(http.server);
      port = http.port;
    }
    const inspectorPort = await allocateInspector(port);
    return { port, inspectorPort };
  } finally {
    await Promise.all(held.map((s) => closeServer(s).catch(() => undefined)));
  }
}

async function waitForPortAvailable(port: number, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  const probeOnce = async (): Promise<void> => {
    const free = await new Promise<boolean>((res) => {
      const probe = createServer();
      probe.unref();
      probe.once("error", () => res(false));
      probe.listen(port, "127.0.0.1", () => {
        probe.close(() => res(true));
      });
    });
    if (free) return;
    if (Date.now() >= deadline) {
      throw new Error(`Port ${port} remained occupied after wrangler shutdown`);
    }
    await new Promise((r) => setTimeout(r, 75));
    await probeOnce();
  };
  await probeOnce();
}

async function killProcessTree(child: ChildProcess): Promise<void> {
  const pid = child.pid;
  if (pid === undefined) return;
  if (process.platform === "win32") {
    await new Promise<void>((res) => {
      execFile("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true }, () => res());
    });
    return;
  }
  try {
    child.kill("SIGKILL");
  } catch {
    // Process already exited.
  }
}

async function waitForHealth(
  baseUrl: string,
  child: ChildProcess,
  timeoutMs = 20_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  const poll = async (): Promise<void> => {
    if (child.exitCode !== null) {
      throw new Error(`wrangler dev exited early with code ${child.exitCode}`);
    }
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      throw new Error(`wrangler dev did not become healthy at ${baseUrl} within ${timeoutMs}ms`);
    }
    try {
      const res = await fetch(`${baseUrl}/health`, {
        signal: AbortSignal.timeout(Math.min(1_500, remaining)),
      });
      if (res.ok) return;
    } catch {
      // Starting up.
    }
    await new Promise((r) => setTimeout(r, 150));
    await poll();
  };
  await poll();
}

async function waitForExitWithTimeout(
  exitPromise: Promise<void>,
  timeoutMs: number,
): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      exitPromise.then(() => true),
      new Promise<boolean>((res) => {
        timer = setTimeout(() => res(false), timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

export interface StartedWranglerWorker {
  readonly port: number;
  readonly baseUrl: string;
  readonly wsBaseUrl: string;
  readonly stop: () => Promise<void>;
}

async function startLocalWranglerOnce(
  persistDir: string,
  fixedPort?: number,
): Promise<StartedWranglerWorker> {
  const { port, inspectorPort } = await allocateDistinctPorts(fixedPort);
  const child = spawn(
    process.execPath,
    [
      WRANGLER_JS,
      "dev",
      "--local",
      "--ip",
      "127.0.0.1",
      "--port",
      String(port),
      "--inspector-port",
      String(inspectorPort),
      "--persist-to",
      persistDir,
      "--show-interactive-dev-session=false",
    ],
    {
      cwd: WORKER_DIR,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    },
  );

  let logs = "";
  const appendLog = (chunk: Buffer): void => {
    logs += chunk.toString("utf8");
    if (logs.length > MAX_LOG_CHARS) {
      logs = logs.slice(logs.length - MAX_LOG_CHARS);
    }
  };
  child.stdout.on("data", appendLog);
  child.stderr.on("data", appendLog);

  const exitPromise = new Promise<void>((res) => {
    if (child.exitCode !== null) {
      res();
      return;
    }
    child.once("exit", () => res());
  });

  const baseUrl = `http://127.0.0.1:${port}`;
  const wsBaseUrl = `ws://127.0.0.1:${port}`;

  let stopped = false;
  const stop = async (): Promise<void> => {
    if (stopped) return;
    stopped = true;
    if (child.exitCode === null) {
      if (process.platform === "win32") {
        // Kill the entire process tree on Windows so workerd.exe releases sockets & SQLite handles promptly.
        await killProcessTree(child);
      } else {
        try {
          child.kill("SIGTERM");
        } catch {
          // Process already exited.
        }
      }
      const exitedGracefully = await waitForExitWithTimeout(exitPromise, 3_000);
      if (!exitedGracefully) {
        await killProcessTree(child);
        await waitForExitWithTimeout(exitPromise, 3_000);
      }
    }
    await waitForPortAvailable(port);
  };

  try {
    await waitForHealth(baseUrl, child);
  } catch (err) {
    await stop().catch(() => undefined);
    throw new Error(`${err instanceof Error ? err.message : String(err)}\nLogs:\n${logs}`, {
      cause: err,
    });
  }

  return { port, baseUrl, wsBaseUrl, stop };
}

export async function startLocalWrangler(
  persistDir: string,
  fixedPort?: number,
): Promise<StartedWranglerWorker> {
  const maxAttempts = fixedPort === undefined ? 3 : 1;
  const tryStart = async (attempt: number): Promise<StartedWranglerWorker> => {
    try {
      return await startLocalWranglerOnce(persistDir, fixedPort);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isPortConflict = /EADDRINUSE|address already in use|port .* in use/i.test(msg);
      if (!isPortConflict || attempt >= maxAttempts) {
        throw err;
      }
      return tryStart(attempt + 1);
    }
  };
  return tryStart(1);
}

export async function removeDirWithRetries(dir: string): Promise<void> {
  await rm(dir, {
    recursive: true,
    force: true,
    maxRetries: 8,
    retryDelay: 150,
  });
}

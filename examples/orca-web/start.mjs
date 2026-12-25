// Copyright (c) Microsoft Corporation.
// Licensed under the MIT License.

import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { createOrcaProxy } from "./proxy.mjs";

const { PORT, CETIRUN_WEB_BASE_PATH, CETIRUN_WEB_INSTANCE, CETIRUN_BIND_HOST = "0.0.0.0", HOME } = process.env;
const port = Number(PORT);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid PORT");
if (!/^[a-zA-Z0-9-]{1,80}$/.test(CETIRUN_WEB_INSTANCE)) throw new Error("Invalid CETIRUN_WEB_INSTANCE");
if (!["0.0.0.0", "127.0.0.1"].includes(CETIRUN_BIND_HOST)) throw new Error("Invalid CETIRUN_BIND_HOST");
if (!HOME || !isAbsolute(HOME) || HOME === "/") throw new Error("An absolute Agent HOME is required");

process.umask(0o077);
const upstreamPort = port === 6768 ? 6769 : 6768;
const proxy = createOrcaProxy({ basePath: CETIRUN_WEB_BASE_PATH, upstreamPort });
const profile = join(HOME, ".config", "orca");
mkdirSync(profile, { recursive: true });
const runtime = spawn(process.execPath, ["/opt/orca/orcad/orcad-server.js", "--bind", "127.0.0.1",
  "--port", String(upstreamPort), "--no-pairing", "--refuse-public", "--web-client-root", "/opt/orca/renderer"], {
  env: { ...process.env, ORCA_USER_DATA: profile, ORCA_USER_DATA_PATH: profile,
    ORCA_INSTANCE_ID: CETIRUN_WEB_INSTANCE, XDG_RUNTIME_DIR: mkdtempSync("/tmp/orca-runtime.") },
  stdio: ["ignore", "inherit", "inherit"],
});

let stopping = false;
let deadline;
function stop(code) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  proxy.stop();
  if (runtime.pid && runtime.exitCode === null && runtime.signalCode === null) {
    runtime.kill("SIGTERM");
    deadline = setTimeout(() => runtime.kill("SIGKILL"), 8000);
    deadline.unref();
  }
}
runtime.on("error", (error) => { console.error("Orca runtime failed to start:", error.message); stop(1); });
runtime.on("exit", (code, signal) => {
  clearTimeout(deadline);
  if (!stopping) { console.error("Orca runtime stopped:", signal ?? code); stop(code || 1); }
});
proxy.on("error", (error) => { console.error("Orca listener failed:", error.message); stop(1); });
for (const signal of ["SIGTERM", "SIGINT"]) process.once(signal, () => stop(0));
proxy.listen(port, CETIRUN_BIND_HOST);

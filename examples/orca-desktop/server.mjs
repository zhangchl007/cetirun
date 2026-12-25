// Copyright (c) Microsoft Corporation.
// Licensed under the MIT License.

import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { createConnection } from "node:net";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const { createWebSocketStream, WebSocketServer } = createRequire(import.meta.url)("ws");
const rfbVersion = "RFB 003.008\n";
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".png": "image/png",
  ".svg": "image/svg+xml", ".ico": "image/x-icon", ".wasm": "application/wasm" };

function vncReady(port) {
  return new Promise((resolve) => {
    const socket = createConnection({ host: "127.0.0.1", port });
    const sizes = [12, 1, 1, 4, 24];
    let step = 0;
    let finished = false;
    const finish = (ready) => {
      if (finished) return;
      finished = true;
      clearTimeout(deadline);
      if (ready) {
        socket.removeAllListeners("readable");
        socket.resume();
        socket.end();
      } else {
        socket.destroy();
      }
      resolve(ready);
    };
    const deadline = setTimeout(() => finish(false), 600);
    socket.on("close", () => finish(false));
    socket.on("error", () => finish(false));
    // Closing after the banner counts as an authentication failure for TigerVNC.
    socket.on("readable", () => {
      while (!finished) {
        const data = socket.read(sizes[step]);
        if (data === null) return;
        if (data.length !== sizes[step]) return finish(false);
        switch (step++) {
          case 0:
            if (data.toString("ascii") !== rfbVersion) return finish(false);
            socket.write(rfbVersion);
            break;
          case 1:
            if (data[0] !== 1) return finish(false);
            break;
          case 2:
            if (data[0] !== 1) return finish(false);
            socket.write(Buffer.from([1]));
            break;
          case 3:
            if (data.readUInt32BE() !== 0) return finish(false);
            socket.write(Buffer.from([1]));
            break;
          case 4:
            return finish(data.readUInt16BE(0) > 0 && data.readUInt16BE(2) > 0);
        }
      }
    });
  });
}

function respond(res, status, type, body) {
  res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'self'; img-src 'self' data:" });
  res.end(body);
}

export function createDesktopServer({ basePath, vncPort = 5900, assets = "/usr/share/novnc" }) {
  if (!/^\/ui\/[a-z0-9][a-z0-9-]*\/$/.test(basePath)) throw new Error("Invalid CETIRUN_WEB_BASE_PATH");
  const wsPath = `${basePath}websockify`;
  const desktop = new WebSocketServer({ noServer: true, maxPayload: 4 * 1024 * 1024, perMessageDeflate: false });
  const server = createServer(async (req, res) => {
    if (req.method !== "GET") return respond(res, 405, "text/plain", "Method not allowed");
    if (req.url === "/healthz") {
      const ready = await vncReady(vncPort);
      return respond(res, ready ? 200 : 503, "application/json", ready ? '{"status":"ok"}' : '{"status":"vnc_unavailable"}');
    }
    const pathname = req.url.split("?")[0];
    if (!pathname.startsWith(basePath)) return respond(res, 404, "text/plain", "Not found");
    const subpath = pathname.slice(basePath.length);
    let file;
    if (subpath === "" || subpath === "viewer.mjs" || subpath === "viewer.css") {
      file = join(here, subpath || "viewer.html");
    } else if (/^novnc\/(?:core|vendor)\/(?:[a-z0-9_.-]+\/)*[a-z0-9_.-]+$/i.test(subpath)
        && !subpath.split("/").some((segment) => segment.startsWith(".")) && Object.hasOwn(types, extname(subpath))) {
      file = join(assets, subpath.slice("novnc/".length));
    } else {
      return respond(res, 404, "text/plain", "Not found");
    }
    try {
      return respond(res, 200, types[extname(file)], await readFile(file));
    } catch (error) {
      if (error.code !== "ENOENT") console.error("Cannot read desktop asset:", error.code);
      return respond(res, error.code === "ENOENT" ? 404 : 500, "text/plain", "Desktop asset unavailable");
    }
  });
  server.on("upgrade", (req, client, head) => {
    const reject = (code, message) => client.end(`HTTP/1.1 ${code} ${message}\r\nConnection: close\r\n\r\n`);
    client.on("error", () => client.destroy());
    if (req.url !== wsPath || req.headers.upgrade?.toLowerCase() !== "websocket") return reject(404, "Not Found");
    const origin = req.headers.origin;
    const host = req.headers.host;
    if (!host || (origin !== `https://${host}` && origin !== `http://${host}`)) return reject(403, "Forbidden");

    desktop.handleUpgrade(req, client, head, (webSocket) => {
      const viewer = createWebSocketStream(webSocket);
      const vnc = createConnection({ host: "127.0.0.1", port: vncPort });
      vnc.setTimeout(3000, () => vnc.destroy(new Error("Timed out connecting to VNC")));
      vnc.once("connect", () => vnc.setTimeout(0));
      vnc.on("error", (error) => { console.error("Desktop VNC:", error.message); viewer.destroy(); });
      viewer.on("error", (error) => { console.error("Desktop WebSocket:", error.message); vnc.destroy(); });
      vnc.on("close", () => viewer.destroy());
      viewer.on("close", () => vnc.destroy());
      vnc.pipe(viewer).pipe(vnc);
    });
  });
  return server;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { PORT, CETIRUN_WEB_BASE_PATH, CETIRUN_BIND_HOST = "0.0.0.0" } = process.env;
  const port = Number(PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid PORT");
  createDesktopServer({ basePath: CETIRUN_WEB_BASE_PATH }).listen(port, CETIRUN_BIND_HOST);
}

// Copyright (c) Microsoft Corporation.
// Licensed under the MIT License.

import { createServer, request } from "node:http";

const htmlPath = "/web-index.html";
const staticPath = /^(?:assets|cmaps|standard_fonts|wasm)\/(?:[a-z0-9_.-]+\/)*[a-z0-9_.-]+$/i;
const assetHeaders = ["content-type", "content-length", "content-encoding", "cache-control", "vary"];
const upgradeHeaders = ["upgrade", "connection", "sec-websocket-accept", "sec-websocket-protocol"];

function respond(res, code, body, headers = {}) {
  res.writeHead(code, {
    "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer",
    ...headers,
  });
  res.end(body);
}

function selectHeaders(headers, names) {
  return Object.fromEntries(names.filter((name) => typeof headers[name] === "string")
    .map((name) => [name, headers[name]]));
}

function validOrigin(req) {
  const { host, origin } = req.headers;
  if (!host || !origin) return false;
  let url;
  try { url = new URL(origin); } catch { return false; }
  return url.origin === origin && url.host === host
    && (url.protocol === "https:" || (url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)));
}

export function createOrcaProxy({ basePath, upstreamPort }) {
  if (!/^\/ui\/[a-z0-9][a-z0-9-]*\/$/.test(basePath)) throw new Error("Invalid CETIRUN_WEB_BASE_PATH");
  if (!Number.isInteger(upstreamPort) || upstreamPort < 1 || upstreamPort > 65535) throw new Error("Invalid Orca port");
  const target = { host: "127.0.0.1", port: upstreamPort };

  const server = createServer((req, res) => {
    if (req.method !== "GET" && req.method !== "HEAD") return respond(res, 405, "Method not allowed");
    const pathname = req.url.split("?")[0];
    if (pathname === "/healthz") {
      const done = (ready) => {
        if (res.headersSent || res.destroyed) return;
        respond(res, ready ? 200 : 503, JSON.stringify({ status: ready ? "ok" : "starting" }),
          { "Content-Type": "application/json" });
      };
      const probe = request({ ...target, path: htmlPath, method: "HEAD", timeout: 650 }, (reply) => {
        reply.resume();
        done(reply.statusCode === 200 && /^text\/html\b/.test(reply.headers["content-type"] ?? ""));
      });
      probe.once("timeout", () => probe.destroy(new Error("Orca readiness probe timed out")));
      probe.once("error", () => done(false));
      probe.end();
      return;
    }
    if (!pathname.startsWith(basePath)) return respond(res, 404, "Not found");
    const suffix = pathname.slice(basePath.length);
    if (suffix === "") return respond(res, 302, "", { Location: `${basePath}web-index.html` });
    if (suffix !== "web-index.html" && (!staticPath.test(suffix) || suffix.split("/").some((segment) => segment.startsWith(".")))) {
      return respond(res, 404, "Not found");
    }

    const upstream = request({
      ...target, method: req.method, path: suffix === "web-index.html" ? htmlPath : pathname, timeout: 5000,
      headers: selectHeaders(req.headers, ["accept", "accept-encoding"]),
    }, (reply) => {
      const headers = selectHeaders(reply.headers, assetHeaders);
      if (suffix === "web-index.html") headers["cache-control"] = "no-store";
      res.writeHead(reply.statusCode, { "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", ...headers });
      reply.on("error", (error) => res.destroy(error));
      reply.pipe(res);
    });
    upstream.once("timeout", () => upstream.destroy(new Error("Orca asset request timed out")));
    upstream.once("error", (error) => {
      console.error("Orca asset request:", error.code ?? error.message);
      if (!res.headersSent) respond(res, 502, "Orca Web Client unavailable");
      else res.destroy();
    });
    res.once("close", () => upstream.destroy());
    upstream.end();
  });

  server.on("upgrade", (req, socket, head) => {
    const reject = (code, message) => socket.end(`HTTP/1.1 ${code} ${message}\r\nConnection: close\r\n\r\n`);
    socket.on("error", () => socket.destroy());
    const pathname = req.url.split("?")[0];
    if (req.method !== "GET" || (pathname !== basePath && pathname !== basePath.slice(0, -1))
      || (req.url !== pathname && req.url !== `${pathname}?orca-client=web`)
      || req.headers.upgrade?.toLowerCase() !== "websocket") return reject(404, "Not Found");
    if (!validOrigin(req)) return reject(403, "Forbidden");

    const headers = selectHeaders(req.headers, ["host", "origin", "sec-websocket-key", "sec-websocket-version", "sec-websocket-protocol"]);
    const upstream = request({
      ...target, path: req.url, headers: { ...headers, Connection: "Upgrade", Upgrade: "websocket" }, timeout: 5000,
    });
    upstream.on("upgrade", (reply, peer, pending) => {
      if (socket.destroyed) { peer.destroy(); return; }
      peer.setTimeout(0);
      const lines = Object.entries(selectHeaders(reply.headers, upgradeHeaders)).map(([name, value]) => `${name}: ${value}`);
      socket.write(`HTTP/1.1 101 Switching Protocols\r\n${lines.join("\r\n")}\r\n\r\n`);
      if (pending.length) socket.write(pending);
      if (head.length) peer.write(head);
      peer.once("error", () => socket.destroy());
      peer.once("close", () => socket.destroy());
      socket.once("close", () => peer.destroy());
      socket.pipe(peer).pipe(socket);
    });
    upstream.on("response", (reply) => { reply.resume(); reject(502, "Bad Gateway"); });
    upstream.on("timeout", () => upstream.destroy(new Error("Orca WebSocket handshake timed out")));
    upstream.on("error", (error) => {
      console.error("Orca WebSocket handshake:", error.code ?? error.message);
      if (!socket.destroyed) reject(502, "Bad Gateway");
    });
    socket.once("close", () => upstream.destroy());
    upstream.end();
  });

  const sockets = new Set();
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });
  server.stop = () => {
    server.close();
    for (const socket of sockets) socket.destroy();
  };
  return server;
}

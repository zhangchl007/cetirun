// Copyright (c) Microsoft Corporation.
// Licensed under the MIT License.

import assert from "node:assert/strict";
import { once } from "node:events";
import { createRequire } from "node:module";
import { connect, createServer as createTcpServer } from "node:net";
import { test } from "node:test";
import { createDesktopServer } from "../server.mjs";

const prefix = "/ui/orca-desktop/";
const key = "dGhlIHNhbXBsZSBub25jZQ==";
const { WebSocket } = createRequire(import.meta.url)("ws");

async function listen(t, server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections?.();
  }));
  return server.address().port;
}

test("serves the viewer only inside the Agent prefix, apart from the health probe", async (t) => {
  let initialized = false;
  const vncPort = await listen(t, createTcpServer((socket) => {
    socket.write("RFB 003.008\n");
    socket.once("data", (version) => {
      assert.equal(version.toString(), "RFB 003.008\n");
      socket.write(Buffer.from([1, 1]));
      socket.once("data", (security) => {
        assert.deepEqual(security, Buffer.from([1]));
        socket.write(Buffer.alloc(4));
        socket.once("data", (shared) => {
          assert.deepEqual(shared, Buffer.from([1]));
          initialized = true;
          const header = Buffer.alloc(24);
          header.writeUInt16BE(1440, 0);
          header.writeUInt16BE(900, 2);
          socket.end(header);
        });
      });
    });
  }));
  const port = await listen(t, createDesktopServer({ basePath: prefix, vncPort }));
  const base = `http://127.0.0.1:${port}`;
  assert.deepEqual(await (await fetch(`${base}/healthz`)).json(), { status: "ok" });
  assert.equal(initialized, true);
  const page = await fetch(`${base}${prefix}`);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /src="\.\/viewer\.mjs"/);
  assert.match(html, /href="\.\/viewer\.css"/);
  assert.match(html, /id="resize-desktop"/);
  assert.match(html, /id="fullscreen"/);
  const stylesheet = await fetch(`${base}${prefix}viewer.css`);
  assert.equal(stylesheet.headers.get("content-type"), "text/css; charset=utf-8");
  assert.match(await stylesheet.text(), /grid-template-rows:\s*auto minmax\(0,\s*1fr\)/);
  const code = await fetch(`${base}${prefix}viewer.mjs`);
  assert.equal(code.headers.get("content-type"), "text/javascript; charset=utf-8");
  assert.match(await code.text(), /new URL\("\.\/websockify"/);
  for (const path of ["/viewer.mjs", "/viewer.css", "/ui/other/", `${prefix}novnc/core/%2e%2e%2fviewer.mjs`]) {
    assert.equal((await fetch(`${base}${path}`)).status, 404, path);
  }
});

test("a valid RFB banner alone is not a successful health check", async (t) => {
  const vncPort = await listen(t, createTcpServer((socket) => {
    socket.on("error", () => socket.destroy());
    socket.resume();
    socket.end("RFB 003.008\n");
  }));
  const port = await listen(t, createDesktopServer({ basePath: prefix, vncPort }));
  const response = await fetch(`http://127.0.0.1:${port}/healthz`);
  assert.equal(response.status, 503);
});

test("health stays unready when the VNC socket accepts but does not send an RFB banner", async (t) => {
  const vncPort = await listen(t, createTcpServer((socket) => socket.on("end", () => socket.end())));
  const port = await listen(t, createDesktopServer({ basePath: prefix, vncPort }));
  const response = await fetch(`http://127.0.0.1:${port}/healthz`);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { status: "vnc_unavailable" });
});

function exchange(port, url, origin) {
  return new Promise((resolve, reject) => {
    const socket = connect(port, "127.0.0.1");
    let reply = "";
    socket.setTimeout(2000, () => socket.destroy(new Error("Handshake timed out")));
    socket.on("error", reject);
    socket.on("connect", () => socket.write(`GET ${url} HTTP/1.1\r\nHost: orca.example.com\r\n`
      + `Connection: Upgrade\r\nUpgrade: websocket\r\nOrigin: ${origin}\r\nSec-WebSocket-Key: ${key}\r\n`
      + "Sec-WebSocket-Version: 13\r\nSec-WebSocket-Protocol: binary\r\n\r\n"));
    socket.on("data", (chunk) => {
      reply += chunk.toString();
      if (reply.match(/^HTTP\/1\.1 (?!101)\d\d\d/)) {
        socket.destroy();
        resolve(reply);
      }
    });
    socket.on("end", () => resolve(reply));
  });
}

test("WebSocket carries raw VNC in both directions without forwarding Portal credentials", { timeout: 3500 }, async (t) => {
  let finish;
  const traffic = new Promise((resolve) => { finish = resolve; });
  const backend = createTcpServer((socket) => {
    socket.on("end", () => socket.end());
    socket.once("data", (buffer) => finish(buffer.toString("ascii")));
    socket.write("RFB 003.008\n");
  });
  const vncPort = await listen(t, backend);
  const port = await listen(t, createDesktopServer({ basePath: prefix, vncPort }));
  assert.match(await exchange(port, "/websockify", "https://orca.example.com"), /^HTTP\/1\.1 404/);
  assert.match(await exchange(port, `${prefix}websockify`, "https://other.example.com"), /^HTTP\/1\.1 403/);
  const viewer = new WebSocket(`ws://127.0.0.1:${port}${prefix}websockify`, ["binary"], {
    origin: `http://127.0.0.1:${port}`, headers: { Cookie: "session=synthetic", Authorization: "Bearer synthetic" },
  });
  try {
    const [banner, isBinary] = await once(viewer, "message");
    assert.equal(viewer.protocol, "binary");
    assert.equal(isBinary, true);
    assert.equal(banner.toString("ascii"), "RFB 003.008\n");
    viewer.send(Buffer.from("RFB 003.008\n"));
    assert.equal(await traffic, "RFB 003.008\n");
  } finally {
    const closed = once(viewer, "close");
    viewer.terminate();
    await closed;
  }
});

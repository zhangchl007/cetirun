// Copyright (c) Microsoft Corporation.
// Licensed under the MIT License.

import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { connect } from "node:net";
import { test } from "node:test";
import { createOrcaProxy } from "../proxy.mjs";

const prefix = "/ui/orca-web-test/";

async function listen(t, server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.stop?.();
    server.close();
    server.closeAllConnections();
  });
  return server.address().port;
}

test("the Portal entry, assets, and readiness use the official client without passing Portal credentials", async (t) => {
  const seen = [];
  let entryReady = false;
  const upstreamPort = await listen(t, createServer((req, res) => {
    seen.push({ url: req.url, method: req.method, headers: req.headers });
    if (req.url === "/web-index.html" && entryReady) {
      res.writeHead(200, { "Content-Type": "text/html", "Set-Cookie": "unrelated=synthetic" });
      res.end("<!doctype html><title>Orca</title>");
    } else if (req.url === `${prefix}assets/main.js`) {
      res.writeHead(200, { "Content-Type": "text/javascript" });
      res.end("/* synthetic client */");
    } else {
      res.writeHead(404).end();
    }
  }));
  const port = await listen(t, createOrcaProxy({ basePath: prefix, upstreamPort }));
  const url = `http://127.0.0.1:${port}`;
  assert.equal((await fetch(`${url}/healthz`)).status, 503);
  entryReady = true;
  assert.deepEqual(await (await fetch(`${url}/healthz`)).json(), { status: "ok" });
  const first = await fetch(`${url}${prefix}`, { redirect: "manual" });
  assert.equal(first.status, 302);
  assert.equal(first.headers.get("location"), `${prefix}web-index.html`);
  const page = await fetch(`${url}${prefix}web-index.html`, {
    headers: { Cookie: "synthetic=fixture", Authorization: "Bearer synthetic", "X-Forwarded-Host": "example.invalid" },
  });
  assert.equal(page.status, 200);
  assert.equal(page.headers.get("set-cookie"), null);
  assert.match(await page.text(), /<title>Orca<\/title>/);
  assert.equal((await fetch(`${url}${prefix}assets/main.js`)).status, 200);
  for (const path of ["/web-index.html", "/ui/other/web-index.html", `${prefix}assets%2fmain.js`]) {
    assert.equal((await fetch(`${url}${path}`)).status, 404);
  }
  assert.equal(seen.filter((request) => request.method === "HEAD").length, 2);
  const forwarded = seen.find((request) => request.method === "GET" && request.url === "/web-index.html").headers;
  assert.equal(forwarded.cookie, undefined);
  assert.equal(forwarded.authorization, undefined);
  assert.equal(forwarded["x-forwarded-host"], undefined);
});

function exchange(port, route, origin) {
  return new Promise((resolve, reject) => {
    const socket = connect(port, "127.0.0.1");
    let reply = "";
    socket.setTimeout(2000, () => socket.destroy(new Error("Upgrade timed out")));
    socket.on("error", reject);
    socket.on("connect", () => socket.write(`GET ${route} HTTP/1.1\r\nHost: orca.example.com\r\n`
      + `Connection: Upgrade\r\nUpgrade: websocket\r\nOrigin: ${origin}\r\n`
      + "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n"
      + "Cookie: session=synthetic\r\nAuthorization: Bearer synthetic\r\n\r\n"));
    socket.on("data", (buffer) => {
      reply += buffer.toString("ascii");
      if (reply.match(/^HTTP\/1\.1 (?!101)\d\d\d/) || reply.includes("orcatest")) {
        socket.destroy();
        resolve(reply);
      }
    });
    socket.on("end", () => resolve(reply));
  });
}

test("only the same-origin prefixed WebSocket reaches the loopback runtime without Portal credentials", async (t) => {
  const seen = [];
  const upstream = createServer();
  upstream.on("upgrade", (req, socket) => {
    seen.push({ url: req.url, headers: req.headers });
    socket.on("end", () => socket.destroy());
    socket.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
      + "Sec-WebSocket-Accept: s3pPLMBiTxaQ9kYGzzhZRbK+xOo=\r\n\r\n");
    socket.write(Buffer.concat([Buffer.from([0x82, 8]), Buffer.from("orcatest")]));
  });
  const upstreamPort = await listen(t, upstream);
  const port = await listen(t, createOrcaProxy({ basePath: prefix, upstreamPort }));
  const route = prefix.slice(0, -1);
  assert.match(await exchange(port, "/", "https://orca.example.com"), /^HTTP\/1\.1 404/);
  assert.match(await exchange(port, route, "https://other.example.com"), /^HTTP\/1\.1 403/);
  assert.match(await exchange(port, `${prefix}?token=synthetic`, "https://orca.example.com"), /^HTTP\/1\.1 404/);
  const webRoute = `${prefix}?orca-client=web`;
  assert.match(await exchange(port, webRoute, "https://orca.example.com"), /^HTTP\/1\.1 101[\s\S]*orcatest/);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, webRoute);
  assert.equal(seen[0].headers.cookie, undefined);
  assert.equal(seen[0].headers.authorization, undefined);
});

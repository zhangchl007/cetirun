// Copyright (c) Microsoft Corporation.
// Licensed under the MIT License.

import RFB from "./novnc/core/rfb.js";

const url = new URL("./websockify", window.location.href);
url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
const desktop = document.getElementById("desktop");
const status = document.getElementById("status");
const rfb = new RFB(desktop, url.href, { wsProtocols: ["binary"] });
rfb.scaleViewport = true;
desktop.style.height = "85vh";
let timeoutMessage = false;
const timeout = setTimeout(() => {
  timeoutMessage = true;
  status.textContent = "Desktop connection timed out. Reload to reconnect.";
  rfb.disconnect();
}, 15000);
rfb.addEventListener("connect", () => {
  clearTimeout(timeout);
  status.textContent = "Connected to the Orca desktop.";
});
rfb.addEventListener("disconnect", () => {
  clearTimeout(timeout);
  if (!timeoutMessage) status.textContent = "Desktop disconnected. Reload to reconnect.";
});
rfb.addEventListener("securityfailure", () => {
  clearTimeout(timeout);
  status.textContent = "Desktop connection rejected.";
});

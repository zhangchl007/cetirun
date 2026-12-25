// Copyright (c) Microsoft Corporation.
// Licensed under the MIT License.

import RFB from "./novnc/core/rfb.js";

const url = new URL("./websockify", window.location.href);
url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
const desktop = document.getElementById("desktop");
const status = document.getElementById("status");
const resize = document.getElementById("resize-desktop");
const fullscreen = document.getElementById("fullscreen");
const rfb = new RFB(desktop, url.href, { wsProtocols: ["binary"] });
rfb.scaleViewport = true;
rfb.resizeSession = resize.checked;
resize.addEventListener("change", () => { rfb.resizeSession = resize.checked; });
if (document.fullscreenEnabled) {
  fullscreen.hidden = false;
  fullscreen.addEventListener("click", async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.body.requestFullscreen();
    } catch {
      status.textContent = "Full screen could not be changed. Try the browser's full screen command.";
    }
  });
  document.addEventListener("fullscreenchange", () => {
    fullscreen.textContent = document.fullscreenElement ? "Exit full screen" : "Full screen";
  });
}
let timeoutMessage = false;
const timeout = setTimeout(() => {
  timeoutMessage = true;
  status.textContent = "Desktop connection timed out. Reload to reconnect.";
  rfb.disconnect();
}, 15000);
rfb.addEventListener("connect", () => {
  clearTimeout(timeout);
  resize.disabled = false;
  status.textContent = "Connected to the Orca desktop.";
});
rfb.addEventListener("disconnect", () => {
  clearTimeout(timeout);
  resize.disabled = true;
  if (!timeoutMessage) status.textContent = "Desktop disconnected. Reload to reconnect.";
});
rfb.addEventListener("securityfailure", () => {
  clearTimeout(timeout);
  status.textContent = "Desktop connection rejected.";
});

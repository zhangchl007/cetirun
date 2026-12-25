# Linux Orca desktop on CetiRun

This Custom Agent runs the official Linux amd64 Orca desktop. The authenticated
Portal Web UI renders its remote window through noVNC; it does not need Orca
installed or running on the client. The Agent keeps its user profile and
workspaces under `/home/vibe` on a dedicated **1 TiB Azure Premium SSD v2**.

## Build and qualify

```bash
bash -n examples/orca-desktop/start.sh
docker buildx build --platform linux/amd64 --load \
  -t cetirun-orca:local examples/orca-desktop
docker run --rm --network none --entrypoint node \
  -v "$PWD/examples/orca-desktop:/src:ro" cetirun-orca:local \
  --test /src/test/server.test.mjs
```

The image pins the release and SHA-256 of the official Linux package. It runs
as non-root on a read-only root filesystem. It requires an unprivileged
Chromium namespace sandbox in the **Agent runtime**. A passing host test,
image build, or `/healthz` alone does not qualify the target. Qualify the image
with the selected runtime, security profile, Portal ingress, and owner checks
using synthetic data before importing anything. If the runtime denies
unprivileged user namespaces, the entrypoint fails closed. Do not pass
`--no-sandbox` or grant privilege escalation to start it. TigerVNC provides
the X display and listens for RFB only on loopback. The authenticated Web UI
converts its prefixed WebSocket directly to this private RFB stream. Do not
publish the RFB port. The health probe completes an RFB handshake in shared
mode before reporting readiness. It never asks for a framebuffer update.

The viewer fills the browser tab and can enter full screen. **Fit desktop to
window** changes the remote desktop resolution, and the Orca application
window starts maximized. Turn off the fit control when several clients need
to share a fixed desktop resolution; the browser still scales the view
without cutting off the desktop.

## Storage and deployment prerequisites

[storage.yaml](storage.yaml) defines a StorageClass with `PremiumV2_LRS`,
no host caching, `WaitForFirstConsumer`, and `Retain`. The Sandbox requests
`1Ti` and `ReadWriteOncePod` for HOME. The cluster needs a compatible Azure
Disk CSI driver and eligible nodes in a supported Premium SSD v2 availability
zone. See [Azure Premium SSD v2 on AKS](https://learn.microsoft.com/en-us/azure/aks/use-premium-v2-disks).
Before production use, confirm filesystem and permissions, capacity, assigned
zone, retained volume recovery, and SQLite WAL behavior. Retained Azure disks
incur charges until separately removed; retention is not a backup.

Have a platform admin register the StorageClass in platform inventory, allow the
Sandbox and Custom harness through the owning Team and Agent Policy, and approve
the exact image digest. Use [agent.yaml](agent.yaml) with your approved team,
owner, image digest, and chart version. See the
[Custom Sandbox contract](../../site/content/en/docs/reference/agent-harness.md#policy-governed-custom-execution).
Confirm that the Portal's Web UI link works for the owner and is denied for
other users. Close the browser, reconnect, and verify the desktop persists.

Install and authenticate your selected Linux coding-agent CLIs separately
using approved endpoints. Tools required after Pod replacement must either be
in an approved image or installed under persistent HOME. No provider
credentials or Windows data belong in the image.

## Migrate only after the history gate passes

Treat native Windows Orca as the source, not WSL. Use a read-only inventory and
a stopped, consistent source snapshot. Start with a representative repository
and Bot. Restore Git references, stash, staged and unstaged changes, and allowed
files per worktree. Rebuild Windows paths and commands for Linux. Restore
approved skills, rules and Bot settings at their corresponding discovery
locations; do not overwrite the platform's read-only `.agents` view.

Orca's current Bot importer does not import chat history. This example does
not import Windows profiles or prove that old Bot threads resume natively on
Linux. For migrations that require that behavior, do **not** bulk import until
an isolated restoration has verified original-thread resume for every required
provider and session shape. Keep the original Windows environment and an
independent backup; do not copy credentials, pairing identity, or browser
cookies. Leave copied automations paused until their cutover is approved.

## Recover a stale Orca startup lock

If the desktop displays **Orca could not start** after a Pod replacement, the
Web UI is already connected. Orca can refuse to open the persistent profile
when a lock belongs to a previous Pod. Compare the lock holder shown in the
dialog with the previous Pod's lifecycle and confirm it is no longer running.
Confirm the HOME PVC is single-Pod (`ReadWriteOncePod`) and has only the current
Pod as its consumer. Do not act on a lock held by an active or unverified
writer.

From the Agent's authenticated **Terminal**, archive only
`$HOME/.config/orca/orcad.lock` to a unique sibling path, then close the dialog
and reopen the Web UI after the container starts again. Do not move the
profile directory, databases, or provider state. Do not delete the HOME or
skills PVC, or change exec admission policy for this operation.

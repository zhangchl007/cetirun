# Orca Web Client on CetiRun

This isolated Custom Agent serves the official Orca browser client, without
VNC or a Linux desktop session. The pinned Linux server release supplies
Orca and its bundled Node runtime. The matching pinned Linux desktop release
supplies the browser assets and file manifest, not Electron. Both release
checksums are in the [Dockerfile](Dockerfile). The image uses the files
from the upstream distributions under their included license.

The Agent runs `orcad` on loopback with startup pairing disabled. A small
adapter serves `/healthz`, limits traffic to the Agent's Web UI prefix, and
forwards same-origin WebSocket upgrades. It does not generate pairing offers
or forward Portal cookies and authorization headers to Orca. The CetiRun
ingress still enforces user authentication and Agent ownership; do not
publish the runtime or adapter ports directly.

## Build and test locally

```bash
node --test examples/orca-web/test/proxy.test.mjs
docker buildx build --platform linux/amd64 --load \
  -t cetirun-orca-web:local examples/orca-web
```

The build fetches public release artifacts. The runtime needs no downloads
to start serving its UI. Tests use an isolated profile, not another
Orca installation or migration data.

## Set up a pilot

Use a test Team and a test identity. [sandbox.yaml](sandbox.yaml) requests
an independent 10 GiB `ReadWriteOncePod` HOME. Select a registered
block-backed StorageClass and runtime allowed by that Team's Agent Policy.
Do not reuse an existing desktop Agent's HOME or pair multiple live
runtime processes with one profile.

After the platform administrator approves the exact image digest, replace
the placeholders in [agent.yaml](agent.yaml). Set the release version to
the compatible Agent chart used by your cluster. The example keeps the
authenticated terminal available to create the first pairing. Refer to
[Custom Sandbox Agents](../../site/content/en/docs/reference/agent-harness.md#policy-governed-custom-execution)
and the [Custom Web UI contract](../../site/content/en/docs/reference/agent-harness.md#custom-web-ui).

1. Open the pilot's **Terminal** from the authenticated Portal. Run the
   following as the Agent user, replacing the URL with that Agent's actual
   HTTPS Web UI URL and keeping the full `/ui/<instance>/` path:

   ```bash
   orca-ide pair --address https://portal.example.com/ui/orca-web-test/
   ```

2. Open the printed **Web client URL** directly in the browser that you
   want to pair. Treat it like a password. Do not copy it into chat, a
   ticket, or a log. Do not pass `--mobile` or grant desktop control.
3. In that same browser profile, open **Web UI** in the Portal again.
   Confirm that the saved pairing reconnects without a new Terminal step.
   A fresh browser profile must pair separately. The example does not
   implement automatic first-visit pairing.
4. Using test identities, verify pairing revocation, owner and non-owner
   behavior, and continued access after a controlled Pod replacement. Use
   a separate test browser profile: the official client stores one active
   server per origin. A URL path alone is not an isolation boundary. For
   multiple production instances, qualify separate origins before rollout.

Check real browser functionality rather than only `/healthz` or a
WebSocket `101`: open a synthetic repo and worktree, run a harmless
command in its terminal, refresh, and verify it is still there. Validate
the Bot and provider features that the pilot actually needs. Built-in
browser panes that require a desktop browser provider are not part of
this headless example. Do not enter live provider credentials until
you have verified the storage and credential protections for the target
runtime. This example does not import Windows profiles, old conversations,
or credentials.

See [Remote Orca Servers](https://orca.dev/docs/remote-servers) for upstream
pairing, access and revocation behavior. To stop the pilot, suspend that
Agent through the Portal; keep its HOME for inspection or an approved
rollback. Do not change a running desktop Agent to use the pilot image.

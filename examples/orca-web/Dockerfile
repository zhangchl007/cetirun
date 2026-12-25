# Copyright (c) Microsoft Corporation.
# Licensed under the MIT License.

FROM ubuntu:24.04 AS upstream
ARG TARGETARCH
RUN test "$TARGETARCH" = amd64 \
    && apt-get update \
    && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends ca-certificates curl \
    && curl -fsSL --retry 3 \
        https://github.com/stablyai/orca/releases/download/v1.4.321/orca-server-linux-x64.tar.gz \
        -o /tmp/server.tar.gz \
    && echo '30dbda8eb694e44c50c9f0aa35fee280097a63dab0bce7bb2808c3d7087b7a6c  /tmp/server.tar.gz' | sha256sum -c - \
    && mkdir -p /opt/orca \
    && tar -xzf /tmp/server.tar.gz -C /opt/orca --strip-components=1 \
    && ln -s "/opt/orca/runtimes/node-$(cat /opt/orca/orcad/.runtime-node)/bin/node" /opt/orca/bin/node \
    && /opt/orca/bin/node --version
RUN curl -fsSL --retry 3 \
        https://github.com/stablyai/orca/releases/download/v1.4.321/orca-ide_1.4.321_amd64.deb \
        -o /tmp/desktop.deb \
    && echo 'b593194dbf825a8d5a05c633ae0d8ce39599507bc417b6dc5c7b02e2452dd468  /tmp/desktop.deb' | sha256sum -c - \
    && dpkg-deb -x /tmp/desktop.deb /tmp/desktop \
    && renderer=/tmp/desktop/opt/Orca/resources/app.asar.unpacked/out/renderer \
    && mkdir /opt/orca/renderer \
    && cp -a "$renderer/web-index.html" "$renderer/.orca-web-client-files.json" \
        "$renderer/assets" "$renderer/cmaps" "$renderer/standard_fonts" "$renderer/wasm" /opt/orca/renderer/ \
    && rm -f /tmp/desktop.deb \
    && rm -rf /tmp/desktop

FROM ubuntu:24.04
RUN apt-get update \
    && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends ca-certificates git tini \
    && groupadd --gid 1024 vibe \
    && useradd --uid 1024 --gid 1024 --create-home --shell /bin/bash vibe \
    && apt-get clean
COPY --from=upstream /opt/orca/ /opt/orca/
WORKDIR /opt/cetirun-orca-web
COPY --chmod=0644 start.mjs proxy.mjs ./
ENV HOME=/home/vibe ORCA_USER_DATA_PATH=/home/vibe/.config/orca PATH=/opt/orca/bin:$PATH
USER 1024:1024
EXPOSE 8080
ENTRYPOINT ["/usr/bin/tini", "--", "/opt/orca/bin/node", "/opt/cetirun-orca-web/start.mjs"]

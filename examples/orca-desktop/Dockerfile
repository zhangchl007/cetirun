# Copyright (c) Microsoft Corporation.
# Licensed under the MIT License.

FROM ubuntu:24.04
ARG TARGETARCH
RUN test "$TARGETARCH" = amd64 \
    && apt-get update \
    && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
        ca-certificates curl git nodejs novnc tigervnc-standalone-server tini util-linux websockify x11-utils xauth xfonts-base \
    && curl -fsSL --retry 3 \
        https://github.com/stablyai/orca/releases/download/v1.4.321/orca-ide_1.4.321_amd64.deb \
        -o /tmp/orca.deb \
    && echo 'b593194dbf825a8d5a05c633ae0d8ce39599507bc417b6dc5c7b02e2452dd468  /tmp/orca.deb' | sha256sum -c - \
    && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends /tmp/orca.deb \
    && chmod 0755 /opt/Orca/chrome-sandbox \
    && test -r /usr/share/novnc/core/rfb.js \
    && groupadd --gid 1024 vibe \
    && useradd --uid 1024 --gid 1024 --create-home --shell /bin/bash vibe \
    && rm -f /tmp/orca.deb \
    && apt-get clean

RUN install -d /usr/share/doc/orca-ide \
    && curl -fsSL --retry 3 \
        https://raw.githubusercontent.com/stablyai/orca/v1.4.321/LICENSE \
        -o /usr/share/doc/orca-ide/LICENSE \
    && echo 'ff1b611f80580d49f4b97e93a97b24eb050b0671b26b8afe16341fab699112f3  /usr/share/doc/orca-ide/LICENSE' | sha256sum -c -

RUN apt-get update \
    && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends node-ws openbox \
    && node -e 'require("ws")' \
    && apt-get clean

WORKDIR /opt/cetirun-orca
COPY --chmod=0644 openbox.xml server.mjs viewer.css viewer.html viewer.mjs ./
COPY --chmod=0755 start.sh ./
ENV HOME=/home/vibe
USER 1024:1024
EXPOSE 8080
ENTRYPOINT ["/usr/bin/tini", "-g", "--", "/opt/cetirun-orca/start.sh"]

FROM node:26.15.0-alpine@sha256:86e5f875d14818ce8131f24a3e8936c20694140045b8f03b645e60534852424e

# eMudhra: refresh both the CA sources and the generated bundle.
RUN apk add --no-cache --upgrade ca-certificates ca-certificates-bundle \
    && update-ca-certificates

RUN apk upgrade --no-cache libcrypto3 libssl3 busybox busybox-binsh ssl_client \
    && apk add --no-cache docker-cli docker-cli-compose \
    && rm -rf /usr/local/lib/node_modules/npm
WORKDIR /updater
COPY --chown=node:node extra/self-update-sidecar/index.js ./index.js
COPY --chown=node:node extra/command-buffer.cjs /command-buffer.cjs
USER node
ENTRYPOINT ["node", "/updater/index.js"]

# ─── Stage 1 : build ─────────────────────────────────────────────
FROM golang:1.27.4-alpine AS restic-builder

# eMudhra: refresh both the CA sources and the generated bundle.
RUN apk add --no-cache --upgrade ca-certificates ca-certificates-bundle \
    && update-ca-certificates

ARG RESTIC_VERSION=0.20.0
ARG GRPC_VERSION=1.83.2
ARG COMPRESS_VERSION=1.18.7
WORKDIR /src
RUN wget -qO- "https://github.com/restic/restic/archive/refs/tags/v${RESTIC_VERSION}.tar.gz" \
    | tar -xz --strip-components=1 \
    && go get "google.golang.org/grpc@v${GRPC_VERSION}" "golang.org/x/net@v0.62.0" "github.com/klauspost/compress@v${COMPRESS_VERSION}" \
    && go run build.go

# ─── Stage 2 : build de l'application ─────────────────────────────────
FROM node:26.14.0-alpine@sha256:454d0b047f8c94058fee4e5c4c05c6ff84eb61989321c334cbb6f343f295a9eb AS builder

# eMudhra: refresh both the CA sources and the generated bundle.
RUN apk add --no-cache --upgrade ca-certificates ca-certificates-bundle \
    && update-ca-certificates

WORKDIR /app

# Outils de compilation pour les modules natifs (node-pty, sqlite3)
RUN apk add --no-cache python3 make g++

# Toutes les dépendances (dev incluses pour le build frontend)
COPY package*.json ./
COPY extra/tar-stream-compat/ ./extra/tar-stream-compat/
# Installation strictement reproductible depuis le verrou audité
RUN npm ci

# Build du frontend Vite → /app/frontend-dist
COPY . .
RUN npm run build:frontend

# Suppression des devDependencies — les modules natifs restent compilés
# Native installers use the local stream adapter backed by tar 8.
# Neither the adapter link nor its archive engine belongs in runtime images.
RUN npm prune --omit=dev \
    && rm -rf node_modules/tar node_modules/tar-v8 node_modules/node-gyp \
    && test -z "$(find node_modules \( -path '*/tar/package.json' -o -path '*/tar-v8/package.json' \) -print -quit)" \
    && node -e "require('@louislam/sqlite3')"

# ─── Stage 2 : image de production ───────────────────────────────
FROM node:26.14.0-alpine@sha256:454d0b047f8c94058fee4e5c4c05c6ff84eb61989321c334cbb6f343f295a9eb AS runtime

# eMudhra: refresh both the CA sources and the generated bundle.
RUN apk add --no-cache --upgrade ca-certificates ca-certificates-bundle \
    && update-ca-certificates

WORKDIR /app

ARG BUILD_REVISION=""
ARG BUILD_DATE=""
LABEL org.opencontainers.image.source="https://github.com/Aerya/Dockge-Enhanced" \
      org.opencontainers.image.revision="${BUILD_REVISION}" \
      org.opencontainers.image.created="${BUILD_DATE}"

ENV NODE_ENV=production

# Docker CLI + Compose plugin (nécessaires pour gérer les stacks)
# Trivy n'est pas installé ici — le scanner utilise aquasec/trivy:latest via Docker
RUN apk upgrade --no-cache libcrypto3 libssl3 busybox busybox-binsh ssl_client \
    && apk add --no-cache bash util-linux docker-cli docker-cli-compose docker-cli-buildx git openssh-client sshpass rsync unzip \
    && docker buildx version

# npm et Corepack ne sont pas nécessaires à l’exécution. Les retirer élimine
# aussi leur propre arbre de dépendances de l’image exposée.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
    /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack

# La release stable est recompilée avec gRPC corrigé jusqu'à ce qu'un
# binaire officiel Restic intègre la correction de CVE-2026-84445.
COPY --from=restic-builder /src/restic /usr/local/bin/restic

# node_modules déjà compilés (pas de recompilation nécessaire)
COPY --from=builder /app/node_modules ./node_modules

# Code source
COPY backend/ ./backend/
COPY common/ ./common/
COPY extra/ ./extra/
COPY package*.json ./

VOLUME ["/app/data"]

EXPOSE 5001

HEALTHCHECK --interval=60s --timeout=30s --start-period=180s --retries=5 \
    CMD env -u HTTP_PROXY -u HTTPS_PROXY -u http_proxy -u https_proxy \
        wget -qO- http://127.0.0.1:5001/status || exit 1

CMD ["./node_modules/.bin/tsx", "./backend/index.ts"]

# Agent: same authenticated backend and native modules, no frontend assets.
FROM runtime AS agent
ENV DOCKGE_AGENT_ONLY=1

# Keep the default build and latest image unchanged.
FROM runtime AS production
COPY --from=builder /app/frontend-dist ./frontend-dist

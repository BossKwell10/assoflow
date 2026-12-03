# syntax=docker/dockerfile:1.7
# Image unique API + worker (APP_ROLE choisit le point d'entrée). Construite depuis la racine du dépôt.
FROM node:24-alpine AS base
RUN corepack enable
WORKDIR /repo

FROM base AS build
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json turbo.json tsconfig.base.json ./
COPY packages ./packages
COPY apps/api ./apps/api
RUN --mount=type=cache,target=/root/.local/share/pnpm/store pnpm install --frozen-lockfile --filter @assoflow/api...
RUN pnpm turbo run build --filter=@assoflow/api...
RUN pnpm --filter @assoflow/api deploy --legacy --prod /out

FROM node:24-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
# Correctifs Alpine publiés après l'image de base (le scan Trivy bloque sur HIGH/CRITICAL corrigeables) ;
# npm et corepack, inutiles à l'exécution (node lancé directement), sont retirés avec leurs dépendances.
# Valeur changée à chaque run de CI : la couche n'est jamais reprise du cache, sinon les correctifs
# publiés depuis le premier build ne seraient jamais installés.
ARG APK_RAFRAICHIR=local
RUN echo "apk : $APK_RAFRAICHIR" && apk upgrade --no-cache && apk add --no-cache tini \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
           /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
COPY --from=build --chown=node:node /out ./
COPY --from=build --chown=node:node /repo/packages/db/migrations ./migrations
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=3s --retries=3 CMD wget -qO- http://127.0.0.1:3000/health/live || exit 1
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["sh", "-c", "if [ \"$APP_ROLE\" = worker ]; then exec node dist/main.worker.js; else exec node dist/main.api.js; fi"]

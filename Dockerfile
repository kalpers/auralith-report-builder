# The app in a container, for trying it locally: `npm run docker:up`.

ARG NODE_IMAGE=node:26-trixie-slim

FROM ${NODE_IMAGE} AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build \
 && rm -rf .next/cache \
 && npm prune --omit=dev --no-audit --no-fund

FROM ${NODE_IMAGE} AS run
WORKDIR /app
# npm is only used for `npm run admin:link`. The files here are read only, so it keeps its own in /tmp.
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    NPM_CONFIG_CACHE=/tmp/npm \
    NPM_CONFIG_UPDATE_NOTIFIER=false
COPY --from=build /app/package.json /app/next.config.ts /app/tsconfig.json /app/LICENSE ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/.next ./.next
# Setup and the administrator link run from the source, with tsx.
COPY --from=build /app/src ./src
COPY --from=build /app/drizzle ./drizzle

USER node
EXPOSE 3300
# Any answer below 500 will do: the app refuses addresses that aren't its own.
HEALTHCHECK --interval=5s --timeout=5s --start-period=30s --retries=5 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3300/sign-in').then((r) => process.exit(r.status < 500 ? 0 : 1), () => process.exit(1))"]
# 0.0.0.0 is inside the container only. docker-compose.yml publishes the port on 127.0.0.1.
CMD ["node", "node_modules/next/dist/bin/next", "start", "-H", "0.0.0.0", "-p", "3300"]

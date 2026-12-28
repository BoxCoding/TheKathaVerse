FROM node:24-bookworm-slim AS build
WORKDIR /studio
COPY package.json package-lock.json ./
RUN npm ci
COPY index.html tsconfig.json ./
COPY src ./src
COPY server ./server
COPY public ./public
RUN npm run check && npm run build && npm prune --omit=dev

FROM node:24-bookworm-slim AS runtime
ENV NODE_ENV=production KV_PORT=4173 KV_BIND_ADDR=0.0.0.0 KV_DATA_DIR=/data
WORKDIR /studio
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg fonts-dejavu-core ca-certificates \
    && rm -rf /var/lib/apt/lists/* && mkdir -p /data && chown node:node /data
COPY --from=build --chown=node:node /studio/package.json ./package.json
COPY --from=build --chown=node:node /studio/node_modules ./node_modules
COPY --from=build --chown=node:node /studio/server ./server
COPY --from=build --chown=node:node /studio/dist ./dist
USER node
EXPOSE 4173
CMD ["node", "server/index.ts"]

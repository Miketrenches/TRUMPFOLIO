# =============================================================
# Trumpfolio bot · production container
# Build:  docker build -t trumpfolio-bot .
# Run:    docker run -d --restart unless-stopped --env-file .env \
#           --name trumpfolio trumpfolio-bot
# =============================================================

FROM node:20-alpine AS build
WORKDIR /app

# install deps using lockfile cache layer
COPY package*.json ./
RUN npm ci

# compile TypeScript → dist/
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

# -------------------------------------------------------------
FROM node:20-alpine AS runtime
WORKDIR /app

# small init system so SIGTERM propagates and zombies are reaped
RUN apk add --no-cache tini

# prod-only deps
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=build /app/dist ./dist

ENV NODE_ENV=production
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "--enable-source-maps", "dist/cron.js"]

# Build context is the repository root (render.yaml). Relate's Linux library needs glibc 2.39 or newer and Render's native Node
# runtime has an older one, so the API runs in this image (Debian trixie, glibc 2.41).
FROM node:22-trixie-slim AS build
WORKDIR /app
COPY api/package.json api/package-lock.json ./
RUN npm ci
COPY api/tsconfig.json api/tsconfig.build.json ./
COPY api/src ./src
RUN npm run build

FROM node:22-trixie-slim
ENV NODE_ENV=production
WORKDIR /app
COPY api/package.json api/package-lock.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
# Reseed on wake: the store starts as the committed real-news graph (articles, plans, factors, propagation edges). On a host with no
# persistent disk the container filesystem resets on every sleep or redeploy, so every wake begins from this baseline again.
# With a disk, set RELATE_DATABASE_PATH to a path on it instead and this copy is never read.
COPY graph-store ./graph-store
# Demo accounts are recreated through the API after start (docker-entrypoint.sh); set SEED_DEMO=0 to skip.
COPY api/scripts/wake-seed.mjs api/scripts/seed-demo-actions.mjs ./scripts/
COPY api/docker-entrypoint.sh ./
ENV STORAGE=relate RELATE_DATABASE_PATH=graph-store SEED_DEMO=1
EXPOSE 5000
CMD ["sh", "docker-entrypoint.sh"]

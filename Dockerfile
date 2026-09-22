# Fasti API — container for Google Cloud Run.
# Builds the server only (the web/app bundle is shipped inside the iPhone/Android
# app, not served from here). Vertex AI auth is handled automatically by the
# Cloud Run service account — no key files are baked into the image.

# ---- build stage: install everything, bundle server.ts -> dist-server/server.js
FROM node:22-slim AS builder
WORKDIR /app
# puppeteer is a dev-only tool (never used by the server at runtime); skip its
# Chrome download so `npm ci` doesn't fail in the slim build image (no unzip/tar).
ENV PUPPETEER_SKIP_DOWNLOAD=true
ENV NPM_CONFIG_FETCH_RETRIES=5
ENV NPM_CONFIG_FETCH_RETRY_MINTIMEOUT=20000
ENV NPM_CONFIG_FETCH_RETRY_MAXTIMEOUT=120000
COPY package*.json ./
RUN npm ci
COPY server.ts tsconfig.json ./
# firebase.ts imports this public Firebase app configuration at bundle time.
# It contains client identifiers only; private server credentials remain in
# Cloud Run environment/Secret Manager bindings.
COPY firebase-applet-config.json ./
# Copy the whole directory rather than an explicit file list — server.ts's local
# imports (and their own transitive imports) change over time, and a hand-synced
# list silently goes stale and breaks the production build (see git history: this
# list was missing tiers.ts/xp.ts/flashcards.ts/performanceAnalytics.ts/
# courseCategory.ts/publicStats.ts after they were added, which broke every
# deploy since without being caught by any test).
COPY src/lib ./src/lib
COPY src/server ./src/server
RUN npx esbuild server.ts \
      --bundle --platform=node --format=esm --target=esnext \
      --packages=external --outfile=dist-server/server.js

# ---- runtime stage: prod deps only + the bundle
FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production
ENV PUPPETEER_SKIP_DOWNLOAD=true
ENV NPM_CONFIG_FETCH_RETRIES=5
ENV NPM_CONFIG_FETCH_RETRY_MINTIMEOUT=20000
ENV NPM_CONFIG_FETCH_RETRY_MAXTIMEOUT=120000
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=builder /app/dist-server ./dist-server
# Cloud Run injects PORT (8080); server.ts already reads process.env.PORT.
EXPOSE 8080
CMD ["node", "dist-server/server.js"]

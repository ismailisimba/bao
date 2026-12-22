# Bao Game Production Container (Google Cloud Run & Hugging Face Spaces compatible)
FROM node:22-slim

WORKDIR /app

# 1. Install production server dependencies first (cached Docker layer)
COPY server/package*.json ./server/
RUN npm --prefix server ci --omit=dev

# 2. Copy shared game core, offline-ready web client (incl. local vendored libs & compressed 3D assets), and server
COPY --chown=node:node shared ./shared
COPY --chown=node:node public ./public
COPY --chown=node:node server ./server

# 3. Default to Cloud Run port 8080 (still respects PORT env var if overridden, e.g. 7860 on HF Spaces)
ENV NODE_ENV=production
ENV PORT=8080
EXPOSE 8080

# 4. Run as non-root built-in node user
USER node

CMD ["node", "server/index.js"]

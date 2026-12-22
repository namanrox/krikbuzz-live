# --- build the static Next.js client ---
FROM node:22-alpine AS web
WORKDIR /web
COPY web/package*.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

# --- API + WebSocket hub + simulator, serving the client from /web/out ---
FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app/server
COPY server/package*.json ./
RUN npm ci --omit=dev
COPY server/ ./
COPY --from=web /web/out /app/web/out
USER node
EXPOSE 4000
CMD ["node", "src/index.js"]

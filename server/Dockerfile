FROM node:22-alpine

WORKDIR /app

# Install production dependencies only
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# Copy server source and ensure writable runtime directories for non-root user
COPY . .
RUN mkdir -p /app/uploads /app/data && chown -R node:node /app/uploads /app/data

ENV NODE_ENV=production
ENV PORT=3001

USER node
EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:${PORT}/health || exit 1

CMD ["node", "index.js"]

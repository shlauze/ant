FROM node:24-bookworm-slim AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build && npm test && npm prune --omit=dev

FROM node:24-bookworm-slim
WORKDIR /app
ENV HOST=0.0.0.0 PORT=4173 ANT_DATA=/app/data NODE_ENV=production
COPY --from=builder /app/dist dist
COPY --from=builder /app/node_modules node_modules
COPY server server
COPY src/messages*.ts src/
COPY package*.json shared.ts ./
COPY scripts/docker-entrypoint.sh /app/scripts/docker-entrypoint.sh
RUN chmod +x /app/scripts/docker-entrypoint.sh && mkdir -p /app/data && chown node:node /app/data
EXPOSE 4173
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 CMD ["node","-e","fetch('http://127.0.0.1:'+(process.env.PORT||4173)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
ENTRYPOINT ["/app/scripts/docker-entrypoint.sh"]
CMD ["node","server/main.ts"]

# Build from repo root:
#   docker build -f services/live-signal/Dockerfile .
FROM node:22-slim

WORKDIR /app

COPY services/live-signal/package.json ./services/live-signal/package.json
WORKDIR /app/services/live-signal
RUN npm install --omit=dev

WORKDIR /app
COPY src ./src
COPY services/live-signal ./services/live-signal

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=8082
EXPOSE 8082

WORKDIR /app/services/live-signal
CMD ["npx", "tsx", "server.ts"]

# Stage 1 — Build frontend SPA (mara-react)
FROM node:22-alpine AS frontend-builder
WORKDIR /app/mara-react
COPY mara-react/package*.json ./
RUN npm ci
COPY mara-react/ ./
RUN npm run build

# Stage 2 — Build backend TypeScript + Prisma Client
FROM node:22-alpine AS backend-builder
WORKDIR /app/backend
COPY backend/package*.json ./
RUN npm ci
COPY backend/prisma ./prisma
RUN npx prisma generate
COPY backend/tsconfig.json ./
COPY backend/src ./src
RUN npm run build

# Stage 3 — Lean production runtime (single container serves SPA + /api + /uploads)
FROM node:22-alpine AS runner
WORKDIR /app/backend
ENV NODE_ENV=production
ENV PORT=4000
ENV HOST=0.0.0.0
ENV SERVE_FRONTEND_DIST=true
ENV TRUST_PROXY=true

RUN apk add --no-cache openssl

COPY backend/package*.json ./
RUN npm ci --omit=dev
COPY backend/prisma ./prisma
RUN npx prisma generate
COPY --from=backend-builder /app/backend/dist ./dist
COPY --from=frontend-builder /app/mara-react/dist /app/mara-react/dist
COPY shops /app/shops
COPY templates /app/templates

RUN mkdir -p /app/backend/prisma/data /app/backend/uploads /app/backend/backups

EXPOSE 4000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -qO- http://127.0.0.1:4000/health || exit 1

CMD ["sh", "-c", "npx prisma db push --skip-generate && node dist/server.js"]

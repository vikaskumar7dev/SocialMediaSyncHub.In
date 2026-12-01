FROM node:22-alpine AS deps

WORKDIR /app
ENV DATABASE_URL=mysql://build:build@127.0.0.1:3306/build

COPY package.json package-lock.json ./
COPY prisma/schema.prisma ./prisma/schema.prisma
COPY prisma.config.ts ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund

FROM node:22-alpine AS builder

WORKDIR /app
ENV DATABASE_URL=mysql://build:build@127.0.0.1:3306/build
ENV NEXT_TELEMETRY_DISABLED=1

COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npx prisma generate
RUN npm run build
RUN --mount=type=cache,target=/root/.npm \
    npm prune --omit=dev \
    && npm install --no-save --no-audit --no-fund --prefer-offline --ignore-scripts prisma@7.10.1 dotenv@18.0.10

FROM node:22-alpine AS runner

WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

RUN addgroup --system --gid 1001 nodejs \
    && adduser --system --uid 1001 nextjs

COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/node_modules ./node_modules
COPY --from=builder --chown=nextjs:nodejs /app/prisma ./prisma
COPY --from=builder --chown=nextjs:nodejs /app/prisma.config.ts ./prisma.config.ts
RUN mkdir -p storage/uploads && chown nextjs:nodejs storage storage/uploads

USER nextjs
EXPOSE 3000
CMD ["node", "server.js"]

FROM node:22-alpine AS deps

WORKDIR /app
ENV DATABASE_URL=postgresql://build:build@127.0.0.1:5432/build

COPY package.json package-lock.json ./
COPY prisma/schema.prisma ./prisma/schema.prisma
COPY prisma.config.ts ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund

FROM node:22-alpine AS prisma-cli

WORKDIR /opt/prisma
RUN --mount=type=cache,target=/root/.npm \
    npm init -y >/dev/null 2>&1 \
    && npm install --no-audit --no-fund --ignore-scripts prisma@7.10.1 dotenv@18.0.10

FROM node:22-alpine AS builder

WORKDIR /app
ENV DATABASE_URL=postgresql://build:build@127.0.0.1:5432/build
ENV NEXT_TELEMETRY_DISABLED=1

COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npx prisma generate
RUN npm run build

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
COPY --from=prisma-cli --chown=nextjs:nodejs /opt/prisma/node_modules /opt/prisma/node_modules
COPY --from=builder --chown=nextjs:nodejs /app/prisma /opt/prisma/prisma
COPY --from=builder --chown=nextjs:nodejs /app/prisma.config.ts /opt/prisma/prisma.config.ts
RUN printf '#!/bin/sh\ncd /opt/prisma && exec /opt/prisma/node_modules/.bin/prisma "$@"\n' > /usr/local/bin/prisma \
    && chmod +x /usr/local/bin/prisma \
    && mkdir -p storage/uploads && chown nextjs:nodejs storage storage/uploads

USER nextjs
EXPOSE 3000
CMD ["node", "server.js"]

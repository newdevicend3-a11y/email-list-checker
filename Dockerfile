# ---------- build stage ----------
FROM node:22-slim AS builder
WORKDIR /app

# Install dependencies from the lockfile (reproducible builds)
COPY package.json package-lock.json ./
RUN npm ci

# Build the Next.js app
COPY . .
RUN npm run build

# ---------- runtime stage ----------
FROM node:22-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

# Runtime needs: node_modules (incl. drizzle-kit for schema push), the built
# output, the schema/config used to create tables, and app config files.
COPY --from=builder /app/package.json /app/package-lock.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/.next ./.next
COPY --from=builder /app/src ./src
COPY --from=builder /app/drizzle.config.ts ./drizzle.config.ts
COPY --from=builder /app/next.config.ts ./next.config.ts
COPY --from=builder /app/tsconfig.json ./tsconfig.json

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=25s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# Create/upgrade tables (idempotent), then serve the production build.
CMD ["sh", "-c", "npx drizzle-kit push --force && npm run start"]

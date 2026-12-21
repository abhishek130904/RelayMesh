# Stage 1 - Install dependencies
FROM node:22-alpine AS deps
WORKDIR /app
RUN npm install -g pnpm@12.29.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store pnpm install --frozen-lockfile

# Stage 2 - Build standalone Next.js bundle
FROM node:22-alpine AS build
WORKDIR /app
RUN npm install -g pnpm@12.29.0
COPY --from=deps /app/node_modules ./node_modules
COPY . .

ARG NEXT_PUBLIC_SOCKET_URL=http://localhost
ARG NEXT_PUBLIC_REPO_URL=https://github.com/abhishek130904/RelayMesh
ENV NEXT_PUBLIC_SOCKET_URL=$NEXT_PUBLIC_SOCKET_URL
ENV NEXT_PUBLIC_REPO_URL=$NEXT_PUBLIC_REPO_URL
ENV NEXT_TELEMETRY_DISABLED=1

RUN pnpm run build

# Stage 3 - Minimal runtime
FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

RUN addgroup --system --gid 1001 nodejs && adduser --system --uid 1001 nextjs

COPY --from=build /app/public ./public
COPY --from=build --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=build --chown=nextjs:nodejs /app/.next/static ./.next/static

USER nextjs
EXPOSE 3000

CMD ["node", "server.js"]

# Next.js 前端镜像（多阶段构建）
FROM node:22-slim AS deps
ARG NPM_REGISTRY=https://registry.npmjs.org
WORKDIR /app
COPY package.json package-lock.json* ./
# 构建期网络韧性：npm ci 并发拉取时偶发 ECONNRESET 会整层失败（2026-10-22 实测三次）。
# 缓存挂载让失败重试能续传已下载的 tarball；限并发 + 重试降低被重置概率。不影响运行时。
RUN --mount=type=cache,target=/root/.npm \
    npm config set registry "$NPM_REGISTRY" \
 && npm config set maxsockets 4 \
 && npm config set fetch-retries 6 \
 && npm config set fetch-retry-mintimeout 15000 \
 && npm config set fetch-retry-maxtimeout 120000 \
 && npm ci

FROM node:22-slim AS build
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

FROM node:22-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/.next ./.next
COPY --from=build /app/public ./public

EXPOSE 3000
CMD ["npx", "next", "start", "-p", "3000"]
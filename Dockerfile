FROM node:22-slim AS builder
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY server/package.json server/tsconfig.json ./server/
COPY web/package.json web/tsconfig.json ./web/
RUN npm ci
COPY contracts/blinddeal-tee/target/wasm32-wasip2/release/z_tenant_blinddeal.wasm ./contracts/blinddeal-tee/target/wasm32-wasip2/release/z_tenant_blinddeal.wasm
COPY server/src ./server/src
COPY web ./web
RUN npm run build

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=8787
COPY package.json package-lock.json ./
COPY server/package.json ./server/
COPY web/package.json ./web/
RUN npm ci --omit=dev
COPY --from=builder /app/server/dist ./server/dist
COPY --from=builder /app/web/dist ./web/dist
COPY --from=builder /app/contracts/blinddeal-tee/target/wasm32-wasip2/release/z_tenant_blinddeal.wasm ./contracts/blinddeal-tee/target/wasm32-wasip2/release/z_tenant_blinddeal.wasm
EXPOSE 8787
CMD ["node", "server/dist/index.js"]

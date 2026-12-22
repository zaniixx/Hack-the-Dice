# Two images from one file (see compose.yaml):
#   web  the built game behind nginx
#   api  the score service

FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY index.html tsconfig.json vite.config.ts ./
COPY public ./public
COPY src ./src
RUN npx vite build

FROM nginx:1-alpine AS web
COPY server/docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
HEALTHCHECK --interval=30s --timeout=3s --start-period=20s --start-interval=1s CMD wget -q -O /dev/null http://127.0.0.1/ || exit 1

FROM node:24-alpine AS api
WORKDIR /app
ENV NODE_ENV=production HTD_DB=/data/board.sqlite HTD_TRUST_PROXY=1
COPY server/*.mjs ./
RUN mkdir /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=3s --start-period=20s --start-interval=1s CMD wget -q -O /dev/null http://127.0.0.1:8787/api/health || exit 1
CMD ["node", "--disable-warning=ExperimentalWarning", "index.mjs"]

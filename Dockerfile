# Flipwise, hosted version (Google Cloud Run). The image holds NO datawebot key: HOSTED=1 makes the server
# ignore DATAWEBOT_API_KEY, and each visitor brings their own key. See README "Hosted version".
#   docker build -t flipwise .
#   docker run --rm -p 8080:8080 flipwise
FROM oven/bun:1.4-slim

WORKDIR /app
ENV NODE_ENV=production \
    HOSTED=1 \
    HOST=0.0.0.0 \
    PORT=8080 \
    FLIPWISE_CACHE_DIR=/tmp/flipwise-cache

# production dependencies only, exactly as locked (bun.lock is lockfileVersion 2: needs Bun 1.4+)
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production

COPY src ./src
COPY public ./public
COPY config ./config

# the official image ships a non-root "bun" user; the app only writes to /tmp (response cache)
USER bun
EXPOSE 8080
CMD ["bun", "src/server.ts"]

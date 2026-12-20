FROM node:22-bookworm-slim AS web
WORKDIR /web
COPY app/package.json app/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY app/ ./
# Web cutover: Expo export becomes the served page. Same-origin API
# (App.tsx defaults web API base to ''), so /api/chat + /api/capabilities
# on the Rust server are used unchanged.
ENV CI=1 EXPO_NO_TELEMETRY=1
RUN npx expo export --platform web --output-dir /web-dist

FROM rust:1.100.1-bookworm AS builder
WORKDIR /src
COPY rust-backend/ ./
RUN cargo build --locked --release

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=builder /src/target/release/playalong-server /app/playalong-server
# Legacy dist first (cloud.mjs/persistence.mjs retained), then the Expo
# web export overlays index.html and adds _expo/ assets.
COPY dist/ ./dist/
COPY --from=web /web-dist/ ./dist/
RUN chmod -R a+rX /app/dist
USER 65532:65532
EXPOSE 8080
ENTRYPOINT ["/app/playalong-server"]

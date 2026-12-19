FROM rust:1.100.1-bookworm AS builder
WORKDIR /src
COPY rust-backend/ ./
RUN cargo build --locked --release
FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=builder /src/target/release/playalong-server /app/playalong-server
COPY dist/ ./dist/
RUN chmod -R a+rX /app/dist
USER 65532:65532
EXPOSE 8080
ENTRYPOINT ["/app/playalong-server"]

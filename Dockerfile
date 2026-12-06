# Relic publishes a Linux x64 binary and no Linux ARM64 one. Pin the platform,
# otherwise a build on Apple Silicon resolves the ARM64 variant of the Node base
# image and the container exits with "Unsupported platform linux-arm64" instead
# of starting the MCP server.
#
# Docker still warns on Apple Silicon (the image architecture differs from the
# host) and runs the image under emulation. Pass the platform to silence it:
#   docker run --rm -i --platform linux/amd64 relic mcp
FROM --platform=linux/amd64 node:22-bookworm-slim

RUN npm install -g relic && npm cache clean --force

ENTRYPOINT ["relic", "mcp"]

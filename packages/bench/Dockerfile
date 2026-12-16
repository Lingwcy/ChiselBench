# Reproducible containerized CLI runtime for ChiselBench v1.0
# Build from monorepo root:
#   docker build -f packages/bench/Dockerfile -t chisel-bench:1.0 .
# Validate dataset integrity:
#   docker run --rm chisel-bench:1.0 validate
FROM node:22-slim

WORKDIR /workspace

COPY package.json ./
COPY packages/bench ./packages/bench

USER node

ENTRYPOINT ["node", "--no-warnings", "--experimental-strip-types", "packages/bench/src/cli.ts"]
CMD ["validate"]

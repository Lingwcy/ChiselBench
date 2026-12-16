# Reproducible containerized runtime for ChiselBench v1.0
# Build:
#   docker build -t chisel-bench:1.0 .
# Validate dataset integrity:
#   docker run --rm chisel-bench:1.0 validate
FROM node:22-slim

WORKDIR /workspace

COPY package.json ./
COPY src ./src
COPY dataset ./dataset
COPY experiments ./experiments

USER node

ENTRYPOINT ["node", "--no-warnings", "--experimental-strip-types", "src/cli.ts"]
CMD ["validate"]

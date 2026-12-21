# HEOS Control – multi-stage build
#   1. build esnacc (ASN.1 compiler) from source
#   2. generate the stubs from interface/*.asn1, build server and web client
#   3. small runtime image
# Run with network_mode: host (SSDP multicast discovery).

ARG NODE_VERSION=26

FROM node:${NODE_VERSION}-bookworm AS build
RUN apt-get update && apt-get install -y --no-install-recommends cmake bison && rm -rf /var/lib/apt/lists/*

# esnacc revision the interface was tested with (7.0.27)
ARG ESNACC_REPO=https://github.com/ESTOS/esnacc.git
ARG ESNACC_REF=e5088e85bd624f1db6e94cc6b9748328e8723f2d
RUN git clone --filter=blob:none "$ESNACC_REPO" /esnacc \
	&& git -C /esnacc checkout "$ESNACC_REF" \
	&& cmake -S /esnacc -B /esnacc/build -DCMAKE_BUILD_TYPE=Release -DBUILD_TESTING=OFF \
	&& cmake --build /esnacc/build -j"$(nproc)"
ENV ESNACC=/esnacc/output/bin/esnacc

RUN npm install -g pnpm@11
WORKDIR /app
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY server/package.json server/
COPY client/package.json client/
RUN pnpm install --frozen-lockfile
COPY . .
RUN node scripts/generate-stubs.mjs && pnpm build \
	&& pnpm --filter heos-control-server deploy --prod --legacy /out

FROM node:${NODE_VERSION}-bookworm-slim
ENV NODE_ENV=production HEOS_DATA_DIR=/data HEOS_HTTP_PORT=8080
WORKDIR /app
COPY --from=build /out ./
COPY --from=build /app/client/dist ./public
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:'+(process.env.HEOS_HTTP_PORT||8080)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "index.js"]

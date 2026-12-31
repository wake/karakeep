#!/bin/sh
# 臨時測試站：獨立網路、全新資料，不對外、不碰正式站。用完全部刪掉。
set -eu
T=/tmp/cxtest
docker rm -f cxt-web cxt-ext >/dev/null 2>&1 || true
docker network rm cxtest >/dev/null 2>&1 || true
sudo rm -rf $T/data $T/extdata; mkdir -p $T/data $T/extdata
docker network create cxtest >/dev/null
docker run -d --name cxt-ext --network cxtest --network-alias cortex-ext -v ${EXT:-/srv/cortex/ext}:/app:ro -v $T/extdata:/data -v $T/data:/karakeep:ro node:24-alpine node /app/server.mjs >/dev/null
docker run -d --name cxt-web --network cxtest --network-alias web -v $T/data:/data -e DATA_DIR=/data -e NEXTAUTH_SECRET=testtesttesttesttesttesttesttest12 -e NEXTAUTH_URL=http://web:3000 cortex-karakeep:${1:-current} >/dev/null
for i in $(seq 1 60); do docker run --rm --network cxtest curlimages/curl -sf -o /dev/null http://web:3000/api/health 2>/dev/null && break; sleep 3; done
docker run --rm --network cxtest -v $T:/t -w /t mcr.microsoft.com/playwright:v1.56.1-noble sh -c "[ -d node_modules/playwright ] || npm i --silent playwright@1.56.1 >/dev/null 2>&1; node t.mjs" 2>&1 | tail -40
docker logs cxt-ext 2>&1 | tail -3

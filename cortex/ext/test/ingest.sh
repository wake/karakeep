#!/bin/sh
# 外部匯入的測試：臨時測試站（同 run.sh，不對外、用完刪掉），先建 API key 再帶著它啟動旁掛服務。
set -eu
T=/tmp/cxtest; S=test-secret-test-secret-test-secret
docker rm -f cxt-web cxt-ext >/dev/null 2>&1 || true
docker network rm cxtest >/dev/null 2>&1 || true
sudo rm -rf $T/data $T/extdata; mkdir -p $T/data $T/extdata
docker network create cxtest >/dev/null
docker run -d --name cxt-web --network cxtest --network-alias web -v $T/data:/data -e DATA_DIR=/data -e NEXTAUTH_SECRET=testtesttesttesttesttesttesttest12 -e NEXTAUTH_URL=http://web:3000 cortex-karakeep:${1:-current} >/dev/null
N="docker run --rm --network cxtest -v ${EXT:-/srv/cortex/ext}:/app:ro"
for i in $(seq 1 60); do docker run --rm --network cxtest curlimages/curl -sf -o /dev/null http://web:3000/api/health 2>/dev/null && break; sleep 3; done
KEY=$($N node:24-alpine node /app/test/ingest.mjs key)
docker run -d --name cxt-ext --network cxtest --network-alias cortex-ext -v ${EXT:-/srv/cortex/ext}:/app:ro -v $T/extdata:/data -v $T/data:/karakeep:ro -e INGEST_SECRET=$S -e INGEST_API_KEY=$KEY -e INGEST_INTERVAL_MS=1500 node:24-alpine node /app/server.mjs >/dev/null
sleep 2
$N -e KEY=$KEY -e SECRET=$S node:24-alpine node /app/test/ingest.mjs run 2>&1 | tail -30
docker logs cxt-ext 2>&1 | tail -3

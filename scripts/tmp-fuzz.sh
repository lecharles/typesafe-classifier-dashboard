#!/bin/sh
# throwaway API wall fuzz — hunt for 500s / raw echoes on junk
B=http://127.0.0.1:8094
post() { printf "POST %-22s -> " "$1"; curl -s -o /tmp/fz.out -w '%{http_code}' -X POST "$B$1" -H 'content-type: application/json' -d "$2"; printf " "; head -c 110 /tmp/fz.out; echo; }
get() { printf "GET %-25s -> " "$1"; curl -s -o /tmp/fz.out -w '%{http_code}' "$B$1"; printf " "; head -c 110 /tmp/fz.out; echo; }

echo "== junk bodies on batch lanes (expect 400, never 500) =="
for r in bs-batch chat-batch entities-batch memory-batch extract-batch router-batch guardrails-batch citations-batch rerank-batch skills-batch iprompter-batch hierarchy-batch dispatch-batch harness; do
  post "/api/$r" '{"limit":"banana","items":{}}'
done
echo "== non-rung limits (expect 400 rung message) =="
post /api/bs-batch '{"limit":7}'
echo "== garbage / wrong types =="
post /api/analytics '"i am a string"'
post /api/upload '{"format":"parquet-pro-max","text":"x"}'
post /api/calibration '[{"a":1}]'
post /api/cost '{"kind":"wild"}'
post /api/byod '{"lane":"bs","text":[1,2],"format":"exe"}'
echo "== GET restore walls =="
get "/api/byod?lane=not-a-lane"
get "/api/analytics?bogus=1"
get "/api/youtube?limit=99999999"
get "/api/youtube?live=1"
echo "== header abuse =="
printf "no-ct POST -> "; curl -s -o /dev/null -w '%{http_code}\n' -X POST "$B/api/analytics" -d 'lane=bs'
echo "== unknown routes =="
get "/definitely/not/a/page"
get "/api/nope"

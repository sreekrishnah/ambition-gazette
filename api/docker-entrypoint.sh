#!/bin/sh
# Starts the API, then (when SEED_DEMO=1) recreates the demo accounts and their actions in the background.
node dist/index.js &
API=$!
trap 'kill $API' TERM INT
if [ "$SEED_DEMO" = "1" ]; then
  export API_URL="http://127.0.0.1:${PORT:-5000}/api"
  # Both scripts are safe to repeat; the free Gemini tier can rate-limit the first pass, so try up to four times.
  (for _ in 1 2 3 4; do node scripts/wake-seed.mjs && node scripts/seed-demo-actions.mjs && break; sleep 60; done) &
fi
wait $API

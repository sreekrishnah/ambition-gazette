#!/bin/sh
# Starts the API, then (when SEED_DEMO=1) recreates the demo accounts and their actions in the background.
node dist/index.js &
API=$!
trap 'kill $API' TERM INT
if [ "$SEED_DEMO" = "1" ]; then
  export API_URL="http://127.0.0.1:${PORT:-5000}/api"
  (node scripts/wake-seed.mjs && node scripts/seed-demo-actions.mjs) &
fi
wait $API

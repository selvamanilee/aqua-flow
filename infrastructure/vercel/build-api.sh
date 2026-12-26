#!/usr/bin/env bash
# Builds the API as one Vercel Function into .vercel/output, ready for "vercel deploy --prebuilt". For demos: docs/deployment/vercel-demo.md
set -euo pipefail
cd "$(dirname "$0")/../.."
out=.vercel/output; f=$out/functions/api.func
rm -rf $out; mkdir -p $out/functions
pnpm exec turbo run build --filter=@aquaflow/api...
# A flat node_modules without links, and nothing that the running API does not need.
pnpm --filter @aquaflow/api deploy --prod --legacy --config.node-linker=hoisted "$PWD/$f"
( cd $f; rm -rf src test scripts assets .turbo .storage jest.config.js tsconfig*.json prisma.config.ts dist/main.js dist/worker.js dist/seed
  cd node_modules; rm -rf .bin .pnpm prisma @prisma/studio-core @prisma/engines @prisma/engines-version @prisma/dev effect @electric-sql typescript react react-dom @radix-ui elkjs remeda mysql2 swagger-ui-dist/*.map
  rm -f @prisma/client/runtime/*.{cockroachdb,mysql,sqlite,sqlserver}.*  # other databases
  find . -type f \( -name '*.map' -o -name '*.d.ts' -o -name '*.d.mts' -o -name '*.d.cts' -o -name '*.md' \) -delete )
cat > $f/.vc-config.json <<J
{ "runtime": "nodejs22.x", "handler": "dist/vercel.js", "launcherType": "Nodejs", "shouldAddHelpers": false, "maxDuration": 60, "regions": ["sin1"], "environment": { "RELEASE": "$(git rev-parse HEAD)" } }
J
# The daily visit runs what is due on days without visitors. The free plan allows one a day.
cat > $out/config.json <<'J'
{ "version": 3, "routes": [{ "src": "/.*", "dest": "/api" }], "crons": [{ "path": "/health/live", "schedule": "30 1 * * *" }] }
J
du -sh $f | cut -f1; find $f -type f | wc -l

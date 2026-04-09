#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -L)"
cd "$ROOT_DIR"

echo "==> lint"
node "$ROOT_DIR/scripts/run-core-oxlint.mjs"

echo ""
echo "==> infra security smoke"
node "$ROOT_DIR/scripts/run-vitest.mjs" run --project infra \
  src/infra/metrics-prometheus.test.ts

echo ""
echo "==> agents security smoke"
node "$ROOT_DIR/scripts/run-vitest.mjs" run --project agents \
  src/agents/exec-defaults.test.ts

echo ""
echo "==> gateway security smoke"
node "$ROOT_DIR/scripts/run-vitest.mjs" run --project gateway \
  src/gateway/server.strict-security.test.ts

echo ""
echo "==> cli security smoke"
node "$ROOT_DIR/scripts/run-vitest.mjs" run --project cli \
  src/cli/plugin-install-plan.test.ts \
  src/cli/plugins-cli.install.test.ts

echo ""
echo "==> commands security smoke"
node "$ROOT_DIR/scripts/run-vitest.mjs" run --project commands \
  src/commands/gateway-install-token.test.ts

echo ""
echo "Security smoke checks passed."

#!/usr/bin/env bash
# Generates the TypeScript bindings for the OmniPay settlement contract v2 (Testnet).
# Usage: ./12-bindings.sh
# Output goes to ../bindings/omnipay-settlement. Read-only: no transaction is submitted.
# The contract defaults to the "v2" entry in the deployment manifest.
# Override with INVOKE_CONTRACT_ID.
set -euo pipefail; cd "$(dirname "$0")"; source ./env.sh; source ./lib.sh

TARGET_ID="$(resolve_target_id)"
OUT_DIR="../bindings/omnipay-settlement"

command -v stellar >/dev/null || { echo "stellar CLI not found"; exit 1; }

stellar contract bindings typescript --network "$NETWORK" --contract-id "$TARGET_ID" --output-dir "$OUT_DIR" --overwrite
rm -rf "$OUT_DIR/node_modules" "$OUT_DIR/dist"
echo "Bindings for $TARGET_ID written to $OUT_DIR"
ls "$OUT_DIR"

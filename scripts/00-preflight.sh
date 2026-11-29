#!/usr/bin/env bash
# Checks the local setup before a deploy. Read-only.
# Usage: ./00-preflight.sh
set -uo pipefail; cd "$(dirname "$0")"; source ./env.sh

WANT_CLI="28.1.0"
fail=0
ok()  { echo "PASS  $1"; }
bad() { echo "FAIL  $1"; fail=1; }

if command -v stellar >/dev/null 2>&1; then
  v="$(stellar --version 2>/dev/null | head -n1)"
  case "$v" in *"$WANT_CLI"*) ok "Stellar CLI $WANT_CLI";; *) bad "Stellar CLI is '$v', expected $WANT_CLI";; esac
else
  bad "Stellar CLI not found"
fi

if command -v node >/dev/null 2>&1; then ok "Node $(node -v)"; else bad "Node not found"; fi

net="$(printf '%s' "${NETWORK:-${STELLAR_NETWORK:-}}" | tr 'A-Z' 'a-z')"
case "$net" in
  testnet) ok "Network is testnet";;
  "")      bad "Network is not set in env.sh";;
  *)       bad "Network is '$net', expected testnet";;
esac

if command -v stellar >/dev/null 2>&1 && [ -n "$(stellar keys ls 2>/dev/null)" ]; then
  ok "Identity found"
else
  bad "No Stellar identity found"
fi

if [ -f "$MANIFEST" ] && node ./validate-manifest.js "$MANIFEST" >/dev/null 2>&1; then
  ok "Manifest is valid"
else
  bad "Manifest is missing or invalid (run: node scripts/validate-manifest.js $MANIFEST)"
fi

root="$(git rev-parse --show-toplevel 2>/dev/null || true)"
if [ -n "$root" ]; then
  tracked="$(git -C "$root" ls-files | grep -E '(^|/)(\.env|serviceAccountKey\.json)$' || true)"
  if [ -z "$tracked" ]; then ok "No .env or serviceAccountKey.json tracked"; else bad "Tracked secret files: $tracked"; fi
  if git -C "$root" grep -InE '\bS[A-Z2-7]{55}\b' >/dev/null 2>&1; then
    bad "A Stellar secret key pattern was found in tracked files"
  else
    ok "No Stellar secret key in tracked files"
  fi
else
  bad "Not inside a git repository"
fi

echo
if [ "$fail" -eq 0 ]; then echo "Preflight passed"; else echo "Preflight failed"; fi
exit "$fail"

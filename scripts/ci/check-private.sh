#!/usr/bin/env bash
# Fails when private material is tracked in this open-source repository (CLAUDE.md, invariant 4).
set -euo pipefail

found="$(git ls-files | grep -E '(^|/)decisions\.md$|(^|/)ee/' || true)"
if [[ -n "$found" ]]; then
  echo "Private material must not be committed to this repository:" >&2
  echo "$found" >&2
  exit 1
fi
echo "No private material tracked."

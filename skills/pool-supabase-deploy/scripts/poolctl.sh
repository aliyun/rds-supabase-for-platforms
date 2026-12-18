#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
if [ -d "$ROOT/poolctl" ]; then
  PYTHONPATH="$ROOT${PYTHONPATH:+:$PYTHONPATH}" exec python3 -m poolctl "$@"
fi
if [ -d "$ROOT/../../cli/poolctl" ]; then
  PYTHONPATH="$ROOT/../../cli${PYTHONPATH:+:$PYTHONPATH}" exec python3 -m poolctl "$@"
fi
if command -v poolctl >/dev/null 2>&1; then
  exec poolctl "$@"
fi
echo "缺少 poolctl：请使用完整 Skill 包（内含 poolctl），或在仓库中执行 python3 -m pip install -e cli" >&2
exit 1

#!/bin/bash
# install-cli.sh —— 把 bin/scripleaf 装到 PATH 里（默认 /usr/local/bin，需要 sudo）
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
DEST="${1:-/usr/local/bin}"
APP="${SCRIPLEAF_APP:-/Applications/Scripleaf.app}"
# 从源码目录安装时，优先用刚构建的本地 Bundle 做自检；正式使用仍可通过
# SCRIPLEAF_APP 指定应用位置，未指定时 CLI 默认查找 /Applications。
if [ ! -d "$APP" ] && [ -d "$ROOT/build/Scripleaf.app" ]; then
  APP="$ROOT/build/Scripleaf.app"
fi

mkdir -p "$DEST"
install -m 755 "$ROOT/bin/scripleaf" "$DEST/scripleaf"

# 装完立刻自检一次，别等用户以后才发现路径不对
echo "已安装：$DEST/scripleaf"
SCRIPLEAF_APP="$APP" "$DEST/scripleaf" --version | sed 's/^/    scripleaf --version → /'

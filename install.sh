#!/bin/bash
# install.sh —— 从指定的 GitHub Release 安全替换 /Applications/Scripleaf.app
#
# 用法：
#   SCRIPLEAF_REPO=owner/repository ./install.sh
set -euo pipefail

REPO="${SCRIPLEAF_REPO:-}"
APP_NAME="Scripleaf.app"
DEST="/Applications/$APP_NAME"
LEGACY_APP="/Applications/Typoleaf.app"

say() { printf '%s\n' "$*"; }
die() { printf '错误：%s\n' "$*" >&2; exit 1; }

[[ "$REPO" =~ ^[A-Za-z0-9-]+/[A-Za-z0-9_.-]+$ ]] \
  || die "请先通过 SCRIPLEAF_REPO 指定实际的 GitHub 发布仓库（owner/repository）。"

# 路径必须落在 /Applications 下，防止后续删除操作跑偏
case "$DEST" in
  /Applications/*.app) ;;
  *) die "目标路径异常：$DEST" ;;
esac

if [ "$(uname -s)" != "Darwin" ]; then
  die "这个脚本只用于 macOS。"
fi

if [ "$(uname -m)" != "arm64" ]; then
  say "注意：现有构建只支持 Apple Silicon（arm64），当前机器是 $(uname -m)，装上也跑不起来。"
  exit 1
fi

require_legacy_quit() {
  if pgrep -x Typoleaf >/dev/null; then
    die "旧版 Typoleaf 仍在运行。请先保存文档并退出 Typoleaf，再重新运行安装；旧应用会保留。"
  fi
}

require_legacy_quit
if [ -d "$LEGACY_APP" ]; then
  say "检测到旧版 ${LEGACY_APP}。本次安装会保留旧应用包；两版会同时出现在“打开方式”中。"
fi

# 1. 定位最新 release 里的 zip 资产
say "查询最新版本…"
INFO="$(curl -fsSL "https://api.github.com/repos/$REPO/releases/latest")" \
  || die "连不上 GitHub API。网络或代理问题，也可以直接去 https://github.com/$REPO/releases 手动下载。"
URL="$(printf '%s' "$INFO" \
  | sed -n 's/.*"browser_download_url": *"\([^"]*\.zip\)".*/\1/p' \
  | head -1)"
TAG="$(printf '%s' "$INFO" | sed -n 's/.*"tag_name": *"\([^"]*\)".*/\1/p' | head -1)"
[ -n "$URL" ] || die "最新 release 里没找到 zip 资产，请到 https://github.com/$REPO/releases 手动下载。"
say "最新版本：${TAG:-未知}"

# 2. 下载到临时目录
TMP="$(mktemp -d "${TMPDIR:-/tmp}/scripleaf.XXXXXX")"
STAGE=""
NEEDS_SUDO=0
run_install() {
  if [ "$NEEDS_SUDO" -eq 1 ]; then sudo "$@"; else "$@"; fi
}
cleanup() {
  if [ -n "$STAGE" ] && [ -e "$STAGE/previous.app" ] && [ ! -e "$DEST" ]; then
    run_install mv "$STAGE/previous.app" "$DEST" || true
  fi
  if [ -n "$STAGE" ] && [ ! -e "$STAGE/previous.app" ]; then
    run_install rm -rf "$STAGE"
  elif [ -n "$STAGE" ]; then
    say "旧版本仍保存在 $STAGE/previous.app"
  fi
  rm -rf "$TMP"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

say "下载 $(basename "$URL")…"
curl -fL --progress-bar -o "$TMP/pkg.zip" "$URL" || die "下载失败。"

# 3. 解压
say "解压…"
unzip -q "$TMP/pkg.zip" -d "$TMP/x" || die "解压失败，压缩包可能不完整。"
SRC="$TMP/x/$APP_NAME"
[ -d "$SRC" ] || SRC="$(/usr/bin/find "$TMP/x" -maxdepth 2 -name "$APP_NAME" -type d | head -1)"
[ -n "${SRC:-}" ] && [ -d "$SRC" ] || die "压缩包里没找到 $APP_NAME。"
codesign --verify --deep --strict "$SRC" || die "下载的应用签名校验失败。"

# 在目标卷先复制并校验新版本，替换时只做重命名。
if [ ! -w /Applications ]; then
  say "没有写入权限，需要 sudo。"
  NEEDS_SUDO=1
fi
STAGE="$(run_install mktemp -d /Applications/.scripleaf-install.XXXXXX)"
run_install chmod 755 "$STAGE"
run_install ditto "$SRC" "$STAGE/$APP_NAME"
run_install codesign --verify --deep --strict "$STAGE/$APP_NAME"

# 4. 退出正在运行的实例，否则覆盖时会冲突
if pgrep -x Scripleaf >/dev/null; then
  osascript -e 'tell application "Scripleaf" to quit' >/dev/null 2>&1 \
    || die "应用仍在使用。请先保存并退出 Scripleaf，再重新运行安装。"
  for attempt in 1 2 3 4 5; do
    if ! pgrep -x Scripleaf >/dev/null; then break; fi
    sleep 1
  done
  if pgrep -x Scripleaf >/dev/null; then
    die "应用仍在使用。请先保存并退出 Scripleaf，再重新运行安装。"
  fi
fi

# 5. 替换。失败时还原旧版本，恢复失败时保留备份目录。
require_legacy_quit
if [ -e "$DEST" ]; then
  say "覆盖已有安装…"
  run_install mv "$DEST" "$STAGE/previous.app"
fi
run_install mv "$STAGE/$APP_NAME" "$DEST" || die "替换失败。"
if [ -e "$STAGE/previous.app" ]; then run_install rm -rf "$STAGE/previous.app"; fi
say "已安装：$DEST"
if [ -d "$LEGACY_APP" ]; then
  say "已保留旧版：${LEGACY_APP}。请从 Finder 明确打开 Scripleaf，确认草稿和设置后再决定是否移走旧版。"
fi
say "请从 Finder 打开应用。"

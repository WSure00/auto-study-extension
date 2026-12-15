#!/usr/bin/env bash
# 仓库自检：JS 语法、manifest、油猴脚本头、zip 是否与 ext/ 一致。
# 用法：bash scripts/check.sh [--expect-version x.y.z]
set -euo pipefail
cd "$(dirname "$0")/.."

fail=0
ok() { echo "✓ $*"; }
err() { echo "✗ $*" >&2; fail=1; }

EXPECT_VERSION=""
while [ $# -gt 0 ]; do
  case "$1" in
    --expect-version) EXPECT_VERSION="${2:-}"; shift 2 ;;
    *) echo "未知参数：$1" >&2; exit 2 ;;
  esac
done

# 1) JS 语法
for f in ext/*.js userscript/*.user.js; do
  [ -e "$f" ] || continue
  if node --check "$f" 2>/dev/null; then ok "语法 $f"; else err "语法错误 $f（node --check $f 看详情）"; fi
done

# 2) manifest
if node -e '
const fs = require("fs");
const m = JSON.parse(fs.readFileSync("ext/manifest.json", "utf8"));
const miss = ["manifest_version", "name", "version", "content_scripts", "action"].filter((k) => !(k in m));
if (miss.length) { console.error("manifest 缺字段：" + miss.join(", ")); process.exit(1); }
if (m.manifest_version !== 3) { console.error("manifest_version 必须是 3"); process.exit(1); }
if (!/^\d+\.\d+\.\d+$/.test(m.version)) { console.error("version 必须是 x.y.z：" + m.version); process.exit(1); }
const files = (m.content_scripts || []).flatMap((cs) => cs.js || []).concat(m.action && m.action.default_popup).filter(Boolean);
const gone = files.filter((f) => !fs.existsSync("ext/" + f));
if (gone.length) { console.error("manifest 引用的文件不存在：" + gone.join(", ")); process.exit(1); }
'; then ok "manifest"; else err "manifest 校验失败"; fi

if [ -n "$EXPECT_VERSION" ]; then
  v=$(node -p "require('./ext/manifest.json').version")
  if [ "$v" = "$EXPECT_VERSION" ]; then ok "版本与 tag 一致（$v）"; else err "manifest version=$v 与 tag 版本 $EXPECT_VERSION 不一致"; fi
fi

# 3) 油猴脚本头
us=$(ls userscript/*.user.js 2>/dev/null | head -n 1 || true)
if [ -n "$us" ]; then
  if head -n 20 "$us" | grep -q "==UserScript==" && head -n 20 "$us" | grep -q "@match"; then
    ok "油猴脚本头 $us"
  else
    err "$us 缺少 ==UserScript== 或 @match"
  fi
fi

# 4) zip 与仓库一致（比内容不比时间戳）：扩展文件对 ext/，附带文件对仓库根目录
ZIP=auto-learn-extension.zip
EXTRA=(update.sh update.bat update.ps1 安装说明.txt)
if [ -f "$ZIP" ]; then
  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  unzip -q "$ZIP" -d "$tmp/zip"
  ok=1
  mkdir "$tmp/extra"
  for f in "${EXTRA[@]}"; do
    if [ -f "$tmp/zip/$f" ]; then mv "$tmp/zip/$f" "$tmp/extra/$f"; else err "$ZIP 里缺少 $f，请运行 bash scripts/package.sh"; ok=0; fi
  done
  if ! diff -r -q ext "$tmp/zip" >/dev/null; then
    err "$ZIP 里的扩展文件与 ext/ 不一致，请运行 bash scripts/package.sh"
    diff -r -q ext "$tmp/zip" || true
    ok=0
  fi
  for f in "${EXTRA[@]}"; do
    if [ -f "$tmp/extra/$f" ] && ! cmp -s "$f" "$tmp/extra/$f"; then err "$ZIP 里的 $f 与仓库里的不一致，请运行 bash scripts/package.sh"; ok=0; fi
  done
  [ "$ok" -eq 1 ] && ok "$ZIP 与仓库一致"
else
  err "缺少 $ZIP，请运行 bash scripts/package.sh"
fi

# 5) 更新地址一致：popup.js / update.ps1 / 油猴脚本头里应该是同一个仓库
slug=$(grep -oE 'githubusercontent\.com/[^/]+/[^/]+' update.sh | head -n 1 | sed 's#githubusercontent\.com/##')
if [ -n "$slug" ]; then
  miss=""
  for f in ext/popup.js update.ps1 userscript/auto-learn.user.js; do
    grep -q "$slug" "$f" || miss="$miss $f"
  done
  if [ -n "$miss" ]; then err "更新地址不一致：$miss 里不是 $slug"; else ok "更新地址一致（$slug）"; fi
else
  err "update.sh 里没找到 GitHub 更新地址"
fi

if [ "$fail" -ne 0 ]; then echo "自检未通过" >&2; exit 1; fi
echo "自检通过"

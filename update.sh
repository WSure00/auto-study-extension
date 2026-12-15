#!/usr/bin/env bash
# 从 GitHub 拉最新版本，覆盖扩展文件夹里的 5 个扩展文件。
# 用法：把本文件放在扩展文件夹里（或它的上一级），然后运行  ./update.sh
# 不会动 update.* 自己；更新完要到 chrome://extensions 点「重新加载」，再刷新课程页。
set -euo pipefail

# 换成自己的仓库时改这里（要和 ext/popup.js 里的 REPO_RAW 一致）。
# 按顺序试，第一个能下的就用它。第二个是 Release 附件：国内拉不到 raw 时走它（需要你先发过 Release）。
URLS=(
  'https://raw.githubusercontent.com/WSure00/auto-study-extension/main/auto-learn-extension.zip'
  'https://github.com/WSure00/auto-study-extension/releases/latest/download/auto-learn-extension.zip'
)
FILES=(manifest.json content.js popup.html popup.js popup.css)

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [ -f "$here/manifest.json" ]; then
  target="$here"
elif [ -f "$here/ext/manifest.json" ]; then
  target="$here/ext"
else
  echo "没找到扩展文件夹：$here 里没有 manifest.json，也没有 ext/manifest.json" >&2
  exit 1
fi

for c in curl unzip; do
  command -v "$c" >/dev/null || { echo "需要 $c 命令" >&2; exit 1; }
done

ver() { awk -F'"' '/"version"[[:space:]]*:/{print $4; exit}' "$1"; }
# a 比 b 新时输出 1，否则 0
newer() { awk -v a="$1" -v b="$2" 'BEGIN { n = split(a, A, "."); m = split(b, B, "."); for (i = 1; i <= 3; i++) { x = A[i] + 0; y = B[i] + 0; if (x != y) { print (x > y ? 1 : 0); exit } } print 0 }'; }

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

got=0
for u in "${URLS[@]}"; do
  echo "正在下载：$u"
  for attempt in 1 2; do
    if curl -fsSL --max-time 120 "$u" -o "$tmp/pkg.zip" 2>/dev/null && unzip -tq "$tmp/pkg.zip" >/dev/null 2>&1; then
      got=1
      break
    fi
    if [ "$attempt" = 1 ]; then
      echo "  失败，2 秒后重试"
      sleep 2
    fi
  done
  if [ "$got" = 1 ]; then
    break
  fi
  echo "  失败，换下一个来源"
done
[ "$got" = 1 ] || { echo "下载失败：拉不到 GitHub（国内网络可能需要代理）" >&2; exit 1; }

rm -rf "$tmp/pkg"
unzip -q -o "$tmp/pkg.zip" -d "$tmp/pkg"
for f in "${FILES[@]}"; do
  [ -f "$tmp/pkg/$f" ] || { echo "下载到的包里没有 $f，已放弃更新" >&2; exit 1; }
done

before="$(ver "$target/manifest.json")"
after="$(ver "$tmp/pkg/manifest.json")"
if [ "$before" = "$after" ]; then
  echo "已经是最新版本（$after）"
  exit 0
fi
if [ "$(newer "$after" "$before")" != "1" ]; then
  echo "下载到的版本（$after）不比本地（$before）新，跳过更新"
  exit 0
fi

for f in "${FILES[@]}"; do
  cp -f "$tmp/pkg/$f" "$target/$f"
done
echo "已更新：$before -> $after"
echo "接下来：打开 chrome://extensions，找到「课程自动连续学习助手」点「重新加载」，然后刷新课程页。"

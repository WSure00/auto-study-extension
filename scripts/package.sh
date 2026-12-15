#!/usr/bin/env bash
# 打包：ext/ 的扩展文件 + 更新脚本 + 安装说明 → auto-learn-extension.zip
# zip 根目录就是 manifest.json 所在层：解压后可直接「加载已解压的扩展程序」。
set -euo pipefail
cd "$(dirname "$0")/.."

OUT="$PWD/auto-learn-extension.zip"
EXTRA=(update.sh update.bat update.ps1 安装说明.txt)

command -v zip >/dev/null || { echo "需要 zip 命令" >&2; exit 1; }
for f in "${EXTRA[@]}"; do [ -f "$f" ] || { echo "缺少 $f" >&2; exit 1; }; done

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cp ext/* "$tmp/"
cp "${EXTRA[@]}" "$tmp/"

rm -f "$OUT"
(cd "$tmp" && zip -q -X -r "$OUT" . -x '.DS_Store')
echo "已生成 $OUT（$(unzip -l "$OUT" | tail -n 1 | awk '{print $2}') 个文件）"

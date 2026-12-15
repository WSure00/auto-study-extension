#!/usr/bin/env bash
# 把 ext/ 打成 auto-learn-extension.zip（zip 根目录就是 manifest.json 所在层）。
set -euo pipefail
cd "$(dirname "$0")/.."

OUT=auto-learn-extension.zip
command -v zip >/dev/null || { echo "需要 zip 命令" >&2; exit 1; }

rm -f "$OUT"
(cd ext && zip -q -X -r "../$OUT" . -x '.DS_Store' -x '*/.DS_Store')
echo "已生成 $OUT（$(unzip -l "$OUT" | tail -n 1 | awk '{print $2}') 个文件）"

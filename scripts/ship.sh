#!/usr/bin/env bash
# 一键收尾：重新打包 → 自检 → 提交 → 推送。
# 用法：bash scripts/ship.sh "feat: 说明"    （不写说明就自动生成）
set -euo pipefail
cd "$(dirname "$0")/.."

MSG="${*:-}"

bash scripts/package.sh
bash scripts/check.sh

if [ -z "$(git status --porcelain)" ]; then
  echo "没有改动，无需提交"
  exit 0
fi

git add -A
if [ -z "$MSG" ]; then
  files=$(git diff --cached --name-only | head -n 5 | paste -sd' ' -)
  MSG="chore: 更新 $(date '+%F %H:%M')（${files}）"
fi
git commit -m "$MSG"
git push -u origin HEAD
echo "已提交并推送：$MSG"

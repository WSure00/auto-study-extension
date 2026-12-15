#!/usr/bin/env bash
# 一键收尾：重新打包 → 自检 → 提交 → 推送 →（版本号变了就自动打 tag，GitHub Actions 自动发 Release）。
# 用法：bash scripts/ship.sh "feat: 说明"    （不写说明就自动生成）
#   SHIP_NO_RELEASE=1 bash scripts/ship.sh "..."   只提交推送，本次不发版
set -euo pipefail
cd "$(dirname "$0")/.."

MSG="${*:-}"

read_version() { node -p 'try{JSON.parse(require("fs").readFileSync(0,"utf8")).version}catch(e){""}' 2>/dev/null || true; }

# 推送前线上 main 的版本号：用来判断这次有没有改版本
old_ver=""
if git show origin/main:ext/manifest.json >/dev/null 2>&1; then
  old_ver=$(git show origin/main:ext/manifest.json | read_version)
fi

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

# ---------- 发版：manifest 版本号变了就自动打 tag ----------
new_ver=$(node -p 'require("./ext/manifest.json").version')
tag="v$new_ver"

if [ -n "${SHIP_NO_RELEASE:-}" ]; then
  echo "SHIP_NO_RELEASE=1：本次不发版（$tag 还没有 Release，需要时手动 git tag $tag && git push origin $tag）"
  exit 0
fi
if [ "$new_ver" = "$old_ver" ]; then
  echo "版本号没变（$new_ver），不发 Release"
  exit 0
fi
# 不覆盖已有 tag：已发布过的版本不重发，要重发就把 version 往上涨
if git rev-parse -q --verify "refs/tags/$tag" >/dev/null 2>&1 \
   || git ls-remote --exit-code --tags origin "refs/tags/$tag" >/dev/null 2>&1; then
  echo "$tag 已经发布过，跳过（不覆盖已有 tag；要重新发版请把 manifest 的 version 往上涨）"
  exit 0
fi
if ! grep -q "^## v$new_ver" CHANGELOG.md; then
  echo "提示：CHANGELOG.md 里没有 v$new_ver 的条目，Release 说明只能是自动生成的提交列表"
fi
git tag "$tag"
git push origin "$tag"
echo "已推送 $tag → GitHub Actions 会自检、打包并创建 Release（附 auto-learn-extension.zip）"

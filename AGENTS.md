# AGENTS.md —— 本仓库的工作约定

课程自动连续学习助手：Chrome/Edge 扩展（`ext/`）+ 油猴脚本版（`userscript/`），面向 `mooc.ctt.cn`。
项目原则：**真实播放、单会话**——不倍速、不多开、不伪造进度。任何改动都不能破坏这条。

## 收尾流程（硬性）

在这个仓库里干完活，**必须当次收尾，不要攒着**：

```bash
bash scripts/ship.sh "<type>: <中文说明>"
```

`ship.sh` 会依次：重新打包 zip → `scripts/check.sh` 自检 → `git add -A` → 提交 → `git push origin HEAD`。
自检不过就不提交，把问题修好再跑一次。只想本地校验时用 `bash scripts/check.sh`。

- 改了 `ext/` 就必须重新打包（`ship.sh` 自动做），仓库里的 `auto-learn-extension.zip` 要和 `ext/` 一致，CI 会校验。
- 改了行为就同步改 `ext/manifest.json` 的 `version` 和 `CHANGELOG.md`。
- 提交信息用 `feat:` / `fix:` / `docs:` / `chore:` + 中文说明，一次提交一件事。

## 不要做的事

- 不要提交密钥、token、Cookie、`*.pem`、账号信息。
- 不要把 `auto-learn-extension.zip` 从仓库里删掉或加进 `.gitignore`——它是用户直接下载的产物。
- 不要为了让「看起来能跑」而加入倍速、多开、伪造进度之类的逻辑。
- 不要 `--force` 推送 `main`，不要改写已推送的历史。
- 不要在没被要求时打 tag 发 Release；发版是 `git tag vX.Y.Z && git push origin vX.Y.Z`，
  tag 版本必须等于 `manifest.json` 的 `version`，GitHub Actions 会自动创建 Release。

## 改动时注意

- `ext/content.js` 和 `userscript/auto-learn.user.js` 是两套独立实现，逻辑要同步改；
  脚本版靠页面自带 jQuery 换课，扩展版用 `fetch` + 页面 localStorage 里的 token。
- 平台页面结构变了（`dl.chapter-list-box`、`.page-alert` 等选择器）时，先确认再改选择器。
- 仓库没有测试环境，只能做静态自检（语法 / manifest / zip 一致性）；涉及页面行为的改动要在
  `mooc.ctt.cn` 真实课程页上人工验证，验证不了就在提交说明里写清楚。

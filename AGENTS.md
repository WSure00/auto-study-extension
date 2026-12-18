# AGENTS.md —— 本仓库的工作约定

课程自动连续学习助手：Chrome/Edge 扩展（`ext/`），面向 `mooc.ctt.cn`。油猴脚本版（`userscript/`）已停止维护，只留作存档。
项目原则：**真实播放、单会话**——不倍速、不多开、不伪造进度。任何改动都不能破坏这条。

## 收尾流程（硬性）

在这个仓库里干完活，**必须当次收尾，不要攒着**：

```bash
bash scripts/ship.sh "<type>: <中文说明>"
```

`ship.sh` 会依次：重新打包 zip → `scripts/check.sh` 自检 → `git add -A` → 提交 → `git push origin HEAD`
→ **版本号变了就自动打 `v<version>` tag 并推送**。
自检不过就不提交，把问题修好再跑一次。只想本地校验时用 `bash scripts/check.sh`。

- 改了 `ext/` 就必须重新打包（`ship.sh` 自动做），仓库里的 `auto-learn-extension.zip` 要和 `ext/` 一致，CI 会校验。
- 改了行为就同步改 `ext/manifest.json` 的 `version` 和 `CHANGELOG.md`。
- 提交信息用 `feat:` / `fix:` / `docs:` / `chore:` + 中文说明，一次提交一件事。

## 发版（自动）

**发版不需要手动打 tag，也不需要另外问本人**：改完行为、升了 `ext/manifest.json` 的 `version`
并写好 `CHANGELOG.md` 的 `## v<version>` 条目，跑完 `ship.sh` 就算发版了。

`ship.sh` 的发版逻辑：

- 版本号相对线上 `origin/main` **变了** → 打 `v<version>` tag 并推送 → `.github/workflows/release.yml`
  自动跑 `check.sh --expect-version`（tag 必须等于 manifest 版本）、重新打包、创建 Release 并附上
  `auto-learn-extension.zip`，大家可以直接下载。
- 版本号没变 → 不发版；该版本已经发布过 → 跳过，不覆盖已有 tag。
- 本次不想发版：`SHIP_NO_RELEASE=1 bash scripts/ship.sh "..."`。
- 发版后顺手确认一下：`gh release view v<version> --json url,assets`（或 `gh run list --limit 1`），
  把 Release 页面链接和 zip 直链告诉本人。

## 发版后：别去动本机用户的 Chrome

用户在自己 Chrome 里装的是「加载已解压的扩展程序」的副本（Chrome 会把文件复制进
`~/.config/google-chrome/<profile>/UnpackedExtensions/…`），所以仓库里改了源码、GitHub 发了版，他那边不会自动更新。
发版后**只告诉用户版本号和要加载的目录**（本机是 `/home/mi/ssd_1t/tools/auto-learn-extension/ext`，或 Release 里的 zip），
让他自己在 `chrome://extensions` 删除旧版再加载。

**不要**用 xdotool（`windowactivate` / `type` / `key`）去操作他正在用的 Chrome：他在用电脑时焦点随时会变，
按键会跑进他正聚焦的窗口；中文输入法还会把敲的 ASCII 吃成拼音。2026-12-18 就这样把一串乱码敲进了用户的聊天框，
用户明确说「算了你别做了，我自己安装吧」。自己起的独立 Chrome（远程调试端口 9444，见「真实平台实测」）不受此限。

## 不要做的事

- 不要提交密钥、token、Cookie、`*.pem`、账号信息。
- 不要把 `auto-learn-extension.zip` 从仓库里删掉或加进 `.gitignore`——它是用户直接下载的产物。
- 不要为了让「看起来能跑」而加入倍速、多开、伪造进度之类的逻辑。
- 不要 `--force` 推送 `main`，不要改写已推送的历史。
- 不要手动 `git tag` / `git push --tags`（发版由 `ship.sh` 统一做，手动打容易和 manifest 版本对不上）。
- 不要删除或移动已推送的 tag、不要重发已发布的版本号；要重发就把 `version` 往上涨。
- 不要为了「让某个版本重新出现」而改写历史。
- 不要改 `userscript/`（油猴脚本版已停止维护，见「改动时注意」）；也不要因为扩展版改了行为去同步它。

## 改动时注意

- **只维护扩展版**：行为改动只改 `ext/`（`content.js` / `popup.*` / `manifest.json`）。
- 油猴脚本版（`userscript/auto-learn.user.js`）**已停止维护**：不再同步扩展版的修复，不改它、不删它，
  留在仓库里仅作存档；扩展版用 `fetch` + 页面 localStorage 里的 token 换课。
- 平台页面结构变了（`dl.chapter-list-box`、`.page-alert` 等选择器）时，先确认再改选择器。
- 仓库没有测试环境，只能做静态自检（语法 / manifest / zip 一致性）；涉及页面行为的改动要在
  `mooc.ctt.cn` 真实课程页上验证（方法见下），验证不了就在提交说明里写清楚。

## 真实平台实测（改了页面行为时）

用本机已登录的 Chrome profile 在真实课程页上跑，不要动正在用的 Chrome：

1. 复制 profile 到 `/tmp/mooc-test-profile`（只拷 `Local State` 和 `Profile 1/` 下的 `Cookies*`、`Preferences`、
   `Local Storage` 等，跳过缓存），然后 `DISPLAY=:0 google-chrome --user-data-dir=/tmp/mooc-test-profile
   --profile-directory="Profile 1" --remote-debugging-port=9444 --enable-unsafe-extension-debugging`。
   **不要用 9333**：本机 `/home/mi/ssd_1t/tools/gym` 的守护进程默认连 9333 续健身房 Cookie，
   测试 Chrome 占了它会被对方直接导航走（反过来也会害得对方续期失败）。
   副本里会继承真实 profile 装的旧版扩展（`UnpackedExtensions/…`），两个内容脚本会同时跑；
   要么在副本的 `Preferences` 里删掉那条扩展记录，要么评估时按 `chrome.runtime.id` 选对上下文。
2. Chrome 137+ 的 `--load-extension` 已失效：用 CDP `Extensions.loadUnpacked({path: "ext"})` 加载；
   改了代码后在 `chrome://extensions` 里 `chrome.developerPrivate.reload(<扩展 id>)` 重载，再刷新课程页。
3. 内容脚本在隔离世界里，`page.evaluate` 看不到 `window.__autoLearnExt`：用 CDP `Runtime.evaluate` +
   内容脚本的 `contextId`（`auxData.isDefault === false` 且 `typeof __autoLearnExt === "object"`）。
4. 要验的链路：视频自然播完 → 小节文字变化 → 切下一节；课程学完 → 跳下一门（改 DOM 文字把
   「学习中 / 开始学习」去掉即可模拟，不必真等一小时）；暂停 / 时间段 / 每日上限 / 休息；
   被顶掉（开第二个标签页打开同一门课）；短地址 `#/study/course/detail/<课程>` 和长地址两种入口；
   专题链路（`…/10&课程/6/必修/专题`）：`__autoLearnExt.planNext()` 返回的地址对不对、去不去重、够不够目标学时。
5. **锁屏 / 窗口被遮住时视频不会加载**（页面 `document.hidden` 为真，播放器拿到分片也不解码）。
   无人值守跑真实播放时，要么让屏幕别锁、窗口保持可见，要么启动 Chrome 时加
   `--disable-backgrounding-occluded-windows --disable-renderer-backgrounding --disable-background-timer-throttling
   --disable-features=CalculateNativeWinOcclusion`（只影响那一个 Chrome 实例）。
6. 测完关掉测试 Chrome，删掉 `/tmp/mooc-test-profile`（里面有登录态）。
7. 平台页脚写着「禁止刷课」：插件是原速真实播放、不伪造进度，但确实替人做了防挂机的鼠标移动。
   实测时不要为了省时间加倍速或改进度。

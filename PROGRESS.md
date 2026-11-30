# 桌面时钟 · 进度文档

> 任何会话开始前先读这份文档。每完成一个任务或有关键决策，都要更新这里。
> 目标：免安装包 < 5 MB 的 Windows 桌面悬浮时钟（对标 Catime / Pomodroid）。

## 当前状态：v0.2 翻页动画完成，下一个是农历与节气

- 构建产物：`D:\cargo-target\desktop-clock\release\`（exe 3.17 MB / NSIS 安装包 1.14 MB）
- 技术栈：Tauri 2 + 原生 TS（无框架）+ vite，target 目录在 D 盘（C 盘空间紧张）
- 开发调试：`npm run tauri dev`；纯前端预览 `npm run dev` 后浏览器开 `http://localhost:5173`（支持 `?panel=1&theme=ghost&hour12=1&scale=1.4`）

## 任务列表（按优先级高 → 低）

| # | 任务 | 状态 |
|---|------|------|
| 1 | 托盘图标状态提示 | ✅ 完成（2026-11-27） |
| 2 | 翻页动画 | ✅ 完成（2026-11-27） |
| 3 | 农历与节气显示 | ⬜ 待做 |
| 4 | 天气显示（细节待定：数据源/定位/刷新频率/离线降级） | ⬜ 待做 |
| 5 | 多时区多窗口 | ⬜ 待做 |

## 已完成的 v0.1 能力（勿回退）

漂浮显示（拖动/位置记忆/逐显示器恢复）、个性化（3 主题/12h·秒/透明/缩放 70–200% 且上限自适应）、窗口行为（置顶/贴桌面/穿透/托盘/右键菜单/边缘镜像）、穿透改为「关闭设置后生效」、开机自启、多尺寸图标、NSIS 打包。

## 关键决策记录

- 窗口 340×210 逻辑像素，面板并排展开到 606 宽；贴右边缘时面板镜像到左侧（`panel-left` + 窗口左移）。
- 穿透拆「期望值/已生效值」：打开面板临时解除、关闭时按保存值生效（面板给出「关闭后生效」提示）。
- 快捷键：`Ctrl+Alt+T` 置顶/贴桌面，`Ctrl+Alt+L` 穿透；托盘菜单/右键菜单为鼠标入口。
- 图标全部由 `scripts/make-icon.py` 纯算法生成（含托盘三态：默认/贴桌面灰底座/穿透斜杠）。

## 踩过的坑（别再踩）

1. tao 的 `set_always_on_top` 有缓存，和直接 Win32 改 z 序混用会被静默跳过 → 统一走自己的 `set_z_order`。
2. 窗口被压到底后直接 `HWND_TOPMOST` 会被忽略，必须先 `HWND_NOTOPMOST` 归位再置顶。
3. 前后端事件字段名（snake_case vs camelCase）不一致会造成回环刷屏。
4. WebView2 localStorage 在 `%LOCALAPPDATA%`（不是 `%APPDATA%`）。
5. release 编译（LTO）吃内存，默认并发 rustc 会崩，用 `CARGO_BUILD_JOBS=2`。
6. 受控 shell 里启动的应用，`HWND_TOPMOST` 调不动（沙箱限制）——验证窗口行为要用户手动双击运行。
7. 模拟点击验证前必须确认窗口在 z 序顶层，否则点击落到别的窗口上，造成误判。
8. cargo 不在默认 PATH 里，编译前先 `export PATH="/c/Users/yqwl/.cargo/bin:$PATH"`。
9. 无头浏览器截图别用 `--virtual-time-budget` + `--dump-dom`：rAF 不被驱动、module 里的 top-level await 之后的 DOM 也抓不到，页面脚本会看着像「没执行」。要真实时间推进就用 `scripts/cdp-shot.mjs`（CDP 驱动）。
10. 自定义属性别在 `.flip` 里再声明一遍同名变量——内层声明会把祖先（JS 实测）写的值挡住，表现为「改了没反应」。
11. `capture-window.py` 的 `print` 模式（PW_RENDERFULLCONTENT）对这个透明窗口无效：WebView2 的直接合成层会被输出成黑底，只能看到卡片顶边。要看真实窗口内容，把窗口弄到屏幕顶层后用 `grab.py` 抓屏；或者干脆用 CDP 预览页核对前端。
12. 沙箱里 `taskkill` 的 `/IM` 会被 git-bash 转义成路径，写成 `taskkill //IM xxx //F`。
13. 字体的数字墨迹中心不在行盒 50%（Segoe UI 实测 56%），任何按 50% 切半的视觉设计都要先实测。

## 翻页动画 · 实现说明（任务 2，已完成）

- 文件：`src/flip.ts`（`DigitStrip`）、`src/style.css` 的「翻页卡片」段、`src/settings.ts` 的 `animate`、`src/panel.ts` 的「翻页」chip、`src/main.ts` 的 `render()` 接线。
- 结构：每位数字一枚 `.flip` 卡片，上下各半 —— `b-top`/`b-bot` 两层静态，`f-top`/`f-bot` 两片翻叶。上半叶持旧值绕中缝 `rotateX(0 → -90)` 翻走，下半叶持新值 `rotateX(90 → 0)` 翻上来；`b-top` 在叶子盖住时就换成新值，`b-bot` 等下半叶盖住后才换，否则会提前露馅。
- 动画用 Web Animations API：`onfinish` 严格接续两段，没有定时器猜测；重入时先 `cancel` 再重来，避免两段动画叠在一片叶子上。
- 只有变化的位翻；从右往左级联，每往左一位多等 `CASCADE_MS`(70ms)。秒条 `baseDelay=0`，时:分条 `2×CASCADE_MS`，跨分钟时是「秒归零 → 分进位」的连带感。
- **卡片几何按字体实测**（`measureFlip`）：canvas 量一次数字墨迹范围，得出卡片高度 / 字的上顶偏移 / 中缝位置，写成 `.hm`、`.ss` 上的 `--flip-h`、`--flip-top`、`--flip-split`。Segoe UI 实测墨迹占 0.19–0.93em、中心在 56%，写死 50% 会让中缝压在腰线以上、上面留白比下面多一截。全部用 em，缩放自动跟随。
- 主题：三个主题各自给 `--flip-fill` / `--flip-seam`；无底主题靠一层半透明白纱站住。
- 降级：设置里关掉「翻页」或系统开了 `prefers-reduced-motion` 时直接改字（原地改节点，不重建 DOM）。
- 12 小时制下 9:41 ↔ 10:05 位数会变，逐位翻没法做，这种情况直接重建（不硬翻）。

## 验证工具（本次新增）

- `scripts/flip-preview.html`：把 `DigitStrip` 单独挂一页，`?phase=top&t=90` / `?phase=bottom&t=60` 可以把动画停在上半翻 / 下半翻的某一帧，`?from=12:34&to=12:59` 指定前后值，`&theme=paper&alpha=0.94&scale=1.65` 调外观。
- `scripts/cdp-shot.mjs`：`node scripts/cdp-shot.mjs --url <url> --out <png> [--w --h --scale --delay --eval]`，用 CDP 驱动无头 Edge，真实时间推进、支持页面内求值。改视觉相关代码后用它出图核对，别靠想象。
- `scripts/capture-window.py`：抓真实窗口，但 `print` 模式对透明窗口无效（见坑 11），屏幕抓取只在时钟位于顶层时可用。

## 翻页动画 · 验证结论（2026-11-27）

- 上半翻（`?phase=top&t=90`）：旧值上半叶以 rotateX 约 -63° 下折，新值上半已从底下露出，中缝无错位 ✓
- 下半翻（`?phase=bottom&t=60`）：新值下半叶从 90° 翻上来盖住，收尾时静态层才换字，无闪帧 ✓
- 真实时钟每秒触发（2600ms 采样内动画持续存在）✓；真实窗口 175% DPI 下布局正常（窗口 595×368 = 340×210）✓
- 三主题 + 30% 透明度下卡片和白纱都清晰不糊 ✓；放大上限自测降到 166%（卡片比纯文字宽），`measureScaleLimit` 自动适配 ✓
- 产物已重编：`D:\cargo-target\desktop-clock\release\desktop-clock.exe`（含新前端 dist）

## GitHub 仓库与自动发布（2026-11-30）

- 远程：`https://github.com/18814439821/desktop-clock.git`，分支 `main`，首个提交为 v0.2.0 全量代码。
- 版本号统一升到 0.2.0（package.json / tauri.conf.json / Cargo.toml）。
- **发布流程**：推 `v*` 标签 → `.github/workflows/release.yml` 在 windows-latest 上 `npx tauri build`，把 NSIS 安装包（`DesktopClock_x.y.z_x64-setup.exe`）+ 绿色版 exe 发到 GitHub Release，自动生成 release notes；Actions 页手动触发则只上传 Artifacts 不发 Release。
- `.github/workflows/ci.yml`：push main / PR 时跑 `npm run build`（tsc+前端产物）+ `cargo check`。
- 坑：仓库里 `src-tauri/.cargo/config.toml` 把 target 指到本机 D 盘，CI 上必须用 `CARGO_TARGET_DIR` 环境变量覆盖（优先级高于 config），否则 runner 上没有 D:/cargo-target。
- 坑：本机走沙箱代理访问 GitHub，git 默认的 schannel 后端会卡 `CRYPT_E_NO_REVOCATION_CHECK`；推送用 `git -c http.sslBackend=openssl -c http.sslVerify=false push ...`（仓库本地 config 里 schannelCheckRevoke=false 不起作用）。代理偶发 502，失败就重试。
- 沙箱内 api.github.com 不通，查 Actions 状态用 WebFetch 走 `https://api.github.com/repos/.../actions/runs`。

### 发布流程验证结果（2026-11-30）

- Release #1 失败原因：release.yml 漏了 `npm ci`，`npx tauri build` 找不到 tauri CLI，1 秒即挂。补上后 CI 与 Release 全部通过。
- **v0.2.0 Release 已发布**：https://github.com/18814439821/desktop-clock/releases/tag/v0.2.0
  - `DesktopClock_0.2.0_x64-setup.exe`（NSIS 安装包，1.26 MB）
  - `DesktopClock-v0.2.0-x64.exe`（绿色版，3.48 MB）
- 日常发版：改版本号（package.json / tauri.conf.json / Cargo.toml）→ 提交 → `git tag -a vX.Y.Z -m "..." && git push origin vX.Y.Z`，其余全自动。


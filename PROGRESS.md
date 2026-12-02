# 桌面时钟 · 进度文档

> 任何会话开始前先读这份文档。每完成一个任务或有关键决策，都要更新这里。
> 目标：免安装包 < 5 MB 的 Windows 桌面悬浮时钟（对标 Catime / Pomodroid）。

## 当前状态：任务 7（底框最大尺寸随屏幕）已实现并通过数值验证，等人工确认拖拽手感；下一步可做农历与节气

- 构建产物：`D:\cargo-target\desktop-clock\release\`（exe 3.5 MB / NSIS 安装包 1.88 MB，v0.5.1）
- 技术栈：Tauri 2 + 原生 TS（无框架）+ vite，target 目录在 D 盘（C 盘空间紧张）
- 开发调试：`npm run tauri dev`；纯前端预览 `npm run dev` 后浏览器开 `http://localhost:5173`（支持 `?panel=1&theme=ghost&hour12=1&scale=1.4`）

## 任务列表（按优先级高 → 低）

| # | 任务 | 状态 |
|---|------|------|
| 1 | 托盘图标状态提示 | ✅ 完成（2026-11-27） |
| 2 | 翻页动画 | ✅ 完成（2026-11-27） |
| 3 | 锁定功能（小图标切换，锁定后界面不可操作/不可拖动/不可缩放） | ✅ 完成（2026-11-30） |
| 4 | 边框拖拽调整整体大小，内部时间等等比跟随 | ✅ 完成（2026-11-30） |
| 5 | 天气显示（Open-Meteo + 多源 IP 预填 + 城市搜索） | ✅ 完成（2026-12-01，真机验证通过） |
| 6 | 自动检查版本 + 自动更新 | ✅ 完成（2026-12-01，端到端验证通过） |
| 7 | 底框最大尺寸随屏幕（满宽 / 满高 + 面板三形态） | ✅ 完成（2026-12-02，数值验证通过；拖拽手感待人工确认） |
| 8 | 农历与节气显示 | ⬜ 待做 |
| 9 | 多时区多窗口 | ⬜ 待做 |

> 3、4 的先后顺序：锁定先做。它定义的是「窗口可交互 / 不可交互」这个状态，
> 缩放和拖拽都只是这个状态下的能力；反过来做的话，缩放逻辑要改两遍
> （先写「能拖」，再加「锁定时不能拖」）。
>
> 5、6 调换（2026-11-30 用户要求）：天气先做、农历后做。天气要占界面空间
> （图标 + 温度 + 城市），先把这块布局定下来，农历再塞进剩余空间会更容易；
> 反过来先排农历，等天气进来还要重排版面。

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
14. 窗口尺寸要存**逻辑像素**：存物理像素在跨 DPI 显示器时会每次启动都被系统重算一次，逐次缩小。
15. `Set-Content -Encoding utf8`（PowerShell 5.1）写出的 JSON 带 BOM，`serde_json` 会解析失败且不报错，表现成「配置没生效」。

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

## 验证方式变更（2026-11-30，用户要求）

**不再用「截图 + 读图」判断是否完成。** 视觉/交互一律用可判定的数值证据：

1. `scripts/cdp-shot.mjs --eval "<表达式>"` 在页面里直接求值，打印 `getComputedStyle`、`getBoundingClientRect`、`dataset`、`localStorage` 等（截图仍会生成，但不再作为判断依据）。
2. `cargo check` / `npm run build` 的退出码。
3. 真窗口里只有人能做的动作（拖边框、点小锁、重启看记忆），**停下来通知用户手动确认**，不自己臆测。
4. CDP 需要 dev server：`npx vite --port 5173`（端口被占用说明上一轮的 vite 还活着，直接用）。

## 锁定 + 边框缩放 · 实现说明（任务 3、4，2026-11-30）

### 布局重构（缩放的前提）

- 旧布局用绝对定位 + 写死的 `--clock-w: 340px`，改不了尺寸。现在 `.widget` 是 flex 容器铺满窗口，`main.clock` `flex: 1 1 auto`，`.panel` 固定宽度。
- 新增根变量 `--fit`：由 `main.ts` 按 `max(窗口宽/340, 窗口高/210)` 算出（面板展开时扣掉面板占位，迭代 3 轮收敛），clamp 到 0.7–2。
- 所有布局尺寸乘 `var(--fit)`（圆角、内边距、按钮、间隙），字号乘 `--scale`（= 用户缩放 × fit）。面板内部统一用 `--u: calc(1px * var(--fit))`，整块跟着放大。
- 取 `max` 而不是 `min`：拉右边就按宽度放大、拉下边就按高度放大；用 `min` 会出现「拖右边没反应」的假死感。放大到内容装不下时由 `measureScaleLimit()` 把字号收回来。

### 边框缩放（任务 4）

- 无边框窗口没有系统边框可拖 → `.grips` 铺 8 块透明热区（4 边 + 4 角，边 6px、角 `12×fit`），`pointerdown` 里调 `startResizeDragging(edge)`，交给系统做真正的窗口缩放，手感与系统窗口一致。
- 缩放过程中连续 `Resized` → `syncFit()` 重算 `--fit`。
- 尺寸记忆：`window-state.json` 从「只存 x/y」升级为 `SavedFrame{x,y,w,h}`（w/h 用 `serde(default) Option`，旧文件照样能读；只有 x/y 时按配置基准尺寸启动）。
- 面板展开时窗口多出来的宽度由 `set_panel_reserve(px)` 告诉 Rust，落盘时扣掉 —— 否则「开着设置退出」下次启动会得到一张比卡片宽一圈的窗口。
- 窗口最大尺寸分两档：收起 `680×420`、展开 `1212×420`（逻辑像素）。展开/收起时先改上限再改尺寸，反过来会被旧上限夹住。

### 锁定（任务 3）

- 卡片左下角一枚小锁（`#lock`，13px 图标，默认 `opacity: 0`，hover 卡片时 55%）。歪着的开环 = 未锁，扣上 = 已锁，用形状区分不只靠颜色。
- 锁定时：`body.locked` → `main.clock { pointer-events: none }`，`.gear` 隐藏、`.grips` 隐藏、右键菜单/滚轮/`Esc`/`Ctrl+,` 全部 return；唯一 `pointer-events: auto` 的是那枚小锁。
- 拖动靠的是 WRY 直接处理的 `data-tauri-drag-region`，JS 拦不住，所以锁定时只能把三个拖动区（卡片/时间/meta）的标记摘掉。
- 额外保险：锁定时调 `setResizable(false)`（锁 WS_THICKFRAME），解锁再打开。光藏手柄不够 —— 透明窗口的物理边缘在系统看来仍是缩放边框。
- 锁定与穿透互斥（穿透会让小锁点不到）：`update()` 里强制把 `clickThrough` 关掉，启动时也会清理历史数据里的这种组合。
- 锁定时「设置」打开的动作直接被丢弃，已展开的面板也会收起。
- 兜底出口：托盘「设置…」在锁定态下先解锁再展开面板（锁只防误操作，不防主人）。

### 程序化验证结论（2026-11-30，CDP 求值，非截图）

| 场景 | 断言 | 结果 |
|---|---|---|
| 340×210 基准 | `--fit=1`、`.hm` 字号 58px、卡片宽 340、8 个 grip | ✓ |
| 680×420（2 倍） | `--fit=2`、字号 116px、圆角 32px、小锁 44px | ✓ |
| 238×147（最小） | `--fit=0.7`、字号 40.6px | ✓ |
| 缩放跟随 | 476×294 → `--fit=1.4`，grip 角 17px、边 6px，位置贴边 | ✓ |
| 锁定态 | `main.clock` pointer-events `none`、锁自身 `auto`、锁色变 accent、grips `display:none`、拖动标记被摘、aria 变「解锁」 | ✓ |
| 解锁回滚 | pointer-events 恢复 `auto`、拖动标记回来、grips 恢复 | ✓ |
| 面板展开 | 606×210：卡片 340 在 x=0、面板 258 在 x=348（=340+8） | ✓ |
| 缩放上限显示 | `?panel=1&scale=2` → 滑块 max/value/文字都是 166%，设置里的 2 没被改写 | ✓ |
| 锁定拦设置 | 锁定后点齿轮，`panel-open` 不出现 | ✓ |
| 编译 | `npm run build`（tsc + vite）、`cargo check` 均通过 | ✓ |

### 用户真窗口确认（2026-11-30，全部通过）

1. 拖四边/四角缩放、内容等比跟随 ✓
2. 缩放后重启恢复尺寸 ✓（修了跨 DPI 复利缩小的 bug，见下一节）
3. 锁定后不可拖动、齿轮/滚轮/右键无反应、托盘「设置…」可解锁 ✓
4. 锁定时窗口边缘拉不动 ✓
5. 面板展开加宽量与 fit 匹配、靠右边缘镜像正常 ✓

### 坑：跨 DPI 存物理尺寸，每次启动都被缩小一次（2026-11-30，已修）

用户实测第 2 项失败：拉到最大 → 关闭 → 重启，尺寸没恢复。

- 症状：`window-state.json` 里明明写着 `w:680,h:420`，重启后窗口却只有 222×137（下一次 127×78）。
  每次启动都除以 1.75（主屏 175%），层层复利。
- 根因：`SavedFrame.w/h` 存的是 `inner_size()` 的**物理像素**，而窗口创建时先落在 175% 的主屏、
  再被 `set_position` 挪到 96% 的副屏。跨屏那一下系统发 `WM_DPICHANGED`，为「保持逻辑尺寸不变」
  把物理尺寸乘上 96/168 —— 刚设好的 680 变成 388，下次启动再 388→222→127。
- 修法：`w/h` 改存**逻辑像素**（`inner_size / scale_factor`），恢复时用 `LogicalSize` 并
  **先 `set_position` 再 `set_size`**（让 DPI 重算发生在设尺寸之前）。位置仍存物理像素（与 Win32 一致）。
- 顺带：`restore_frame` 容忍开头 BOM。PowerShell `Set-Content -Encoding utf8` 写的文件带 BOM，
  `serde_json` 直接解析失败 → 表现成「位置和尺寸都像没存过」，排查时极易误判。
- 顺带：`CloseRequested` / `Destroyed` 时立刻落盘一次，避免「拉完边框 500ms 内就退出」丢掉最后一次尺寸。

### 真窗口数值验证（`scripts/window-rect.py`，2026-11-30）

`window-rect.py` 用 Win32 读外框/客户区/DPI 并换算逻辑尺寸，纯数值、不截图；`--resize WxH` 可模拟拖边框。

| 场景 | 期望 | 实测 |
|---|---|---|
| 状态文件 `680×420` @ 96% 副屏（x=3241） | 客户区 680×420，逻辑 680×420 | ✓ 且文件保持 680×420（不再缩水） |
| 状态文件 `680×420` @ 175% 主屏（x=982） | 客户区 1190×735，逻辑 680×420 | ✓ |
| 状态文件带 BOM | 仍能恢复（不再被当成「没存过」） | ✓ 1190×735 / 168dpi |
| 启动后把窗口拉到 500×300 | 500ms 后落盘 `w:500,h:300` | ✓ |
| 再拉回 680×420 | 落盘 `w:680,h:420` | ✓ |
| 拉到 640×400（物理，175% 屏）后立刻关闭 | 落盘逻辑值 366×229；重启回到 641×401 物理 | ✓ |
| 关闭瞬间（`CloseRequested`）落盘 | 文件立即写入，不等 500ms 防抖 | ✓ |



## v0.3.0 发布（2026-11-30）

- 内容：锁定功能、边框拖拽缩放（内容等比跟随）、窗口尺寸记忆（含跨 DPI 复利缩小修复）。
- 版本号统一升到 0.3.0（package.json / tauri.conf.json / Cargo.toml）。
- 发布：`git tag -a v0.3.0 -m "锁定 + 边框缩放"` 后推标签，release.yml 在 windows-latest 上出 NSIS 安装包 + 绿色版 exe。
- 结果（2026-11-30 17:27）：Release 工作流成功，**v0.3.0 已发布**
  https://github.com/18814439821/desktop-clock/releases/tag/v0.3.0
  - `DesktopClock_0.3.0_x64-setup.exe`（NSIS 安装包，1.21 MB）
  - `DesktopClock-v0.3.0-x64.exe`（绿色版，3.49 MB）

## 任务 5 天气显示 · 设计定稿（2026-11-30，待实现）

> 状态：**只定方案，还没写代码**。用户确认「先把实现细节和决定落库」。

### 一、已确认的决策

| 项 | 决定 | 理由 |
|---|---|---|
| 版面 | **C：时间下方独立一行**，位置在 `.time` 与 `.meta` 之间 | 用户选的。日期仍是最下面一行；天气单独一行以后好加湿度/风力 |
| 内容 | 图标 + 天气文字 + 温度 + **今日最低~最高** + **体感温度** | 用户要求加上高低温与体感 |
| 城市 | **手动输入 + 首次 IP 预填** | 零配置起步，又能随时改；出差/换网不会跟着跑偏 |
| 刷新 | **10 分钟**；失败退避 1 / 5 / 15 分钟封顶；启动、页面可见、网络恢复时立即刷 | 常驻时钟，流量和电量都要省 |
| 降级 | 缓存上次成功结果，断网继续显示（淡化 + tooltip 标注时间）；无任何数据则整行不显示 | 宁可显示旧值，也不要在卡片里留一个「--」的空洞 |

### 二、数据源（2026-11-30 在本机实测可用）

- **Open-Meteo forecast**：免注册、免 key、非商业免费无次数限制。实测北京返回
  `temperature_2m: 11.3`、`weather_code: 0`、`utc_offset_seconds: 28800`。
- **Open-Meteo geocoding**：`name=Beijing&language=zh` 能返回 `name:"北京" / admin1:"北京市" / country:"中国"`。
- **ipapi.co**：仅首次预填城市时用一次，失败静默跳过（不阻塞启动、不弹错）。

不选和风天气的原因是**要用户自己申请 key**，对「装完就能用」不友好；wttr.in 免 key 但属个人服务，稳定性没保证。

**不引 Rust 网络栈**（reqwest 会往 3.49 MB 的包里再塞几百 KB）：前端 `fetch` 足够，
代价只是要在 CSP 里放行 `connect-src`。

### 三、接口契约

```
# 实时 + 当日高低温（一次请求拿全）
GET https://api.open-meteo.com/v1/forecast
  ?latitude={lat}&longitude={lon}
  &current=temperature_2m,apparent_temperature,weather_code,is_day
  &daily=temperature_2m_max,temperature_2m_min
  &timezone=auto&forecast_days=1

# 城市搜索（中文）
GET https://geocoding-api.open-meteo.com/v1/search
  ?name={encodeURIComponent(q)}&count=6&language=zh&format=json

# IP 预填（仅无城市且天气开启时，一次）
GET https://ipapi.co/json/     → { city, region, latitude, longitude }
```

- IP 拿到的城市名可能是英文，**再用 geocoding 反查一次**换中文名 + admin1；查不到就直接用 ipapi 的经纬度与原名。
- 全部请求走 `AbortController`，8 秒超时；非 2xx 或字段缺失都按失败处理。

### 四、数据模型（拟）

```ts
// settings.ts
export interface City { name: string; admin1?: string; lat: number; lon: number }
interface Settings {
  weather: boolean;          // 默认 true
  city: City | null;         // 默认 null，首次由 IP 预填
}
// normalize 校验：lat ∈ [-90,90]、lon ∈ [-180,180]、name 非空，否则丢弃 city

// weather.ts
interface WeatherNow {
  code: number; isDay: boolean;
  temp: number; feels: number;   // 取整
  tmax: number; tmin: number;    // 当日
  at: number;                    // 拉取时间戳
}
interface WeatherState {
  status: "off" | "loading" | "ok" | "error";
  now?: WeatherNow; place?: string; error?: string;
}
```
缓存：`localStorage["clock:weather:v1"] = { place, lat, lon, now }`。

### 五、WMO code → 文案与图标

| code | 文案 | 图标 |
|---|---|---|
| 0 | 晴 | `sun` / `moon`（按 `is_day`） |
| 1 | 少云 | `partly` / `moon` |
| 2 | 多云 | `partly` |
| 3 | 阴 | `cloud` |
| 45 / 48 | 雾 | `fog` |
| 51–57 | 毛毛雨 | `rain` |
| 61 / 63 / 65 | 小 / 中 / 大雨 | `rain` |
| 66 / 67 | 冻雨 | `rain` |
| 71 / 73 / 75 / 77 | 小 / 中 / 大 / 米雪 | `snow` |
| 80–82 | 阵雨 | `rain` |
| 85 / 86 | 阵雪 | `snow` |
| 95–99 | 雷阵雨 | `thunder` |

图标 8 组（sun / moon / partly / cloud / fog / rain / snow / thunder），16×16 `viewBox`、
`stroke="currentColor"` 保持主题化；**只有 sun / partly 用 `--accent`**，其余走 `--fg-dim`。

### 六、卡片 UI 规格

```html
<div class="time">…</div>
<div class="wx" id="wx">            <!-- 无数据时 display:none，不占高度 -->
  <span class="wx-ico"></span>
  <span class="wx-txt">晴 11° 3°~14° 体感 9°</span>
</div>
<div class="meta">周一 · 11月30日</div>
```

- 文案格式：`{天气} {温度}° {最低}°~{最高}°`，`体感` **仅在 |feels − temp| ≥ 2** 时才追加（否则是噪音）。
- 字号 12px × `--scale`（与 `.meta` 同级），温度部分用 `--fg` 提亮，其余 `--fg-dim`。
- **stale**：`at` 超过 30 分钟时整行 `opacity: .55`，`title` 写「N 分钟前更新」。
- **不占位原则**：`weather` 关闭 / 没有城市 / 首次加载中都不显示，避免卡片里出现空行。
- `measureScaleLimit()` 必须把 `.wx` 的宽高计入（宽取三者最大，高按「时间 + wx + meta + 两个 gap」累加），
  否则放大到上限时会溢出卡片 —— 这是现有缩放上限算法唯一的扩展点。

### 七、设置面板规格

- 现有 6 行已把 210 高占得差不多，**只加一行**：
  `[天气]` 开关 chip + 城市按钮（显示「北京市」，点击进搜索浮层；未设置时显示「未设置」）。
- 城市搜索浮层（覆盖在面板内容上的 `.sheet`）：返回按钮 + 输入框 + 结果列表（最多 6 条，显示「北京市 · 中国」）。
  输入防抖 300ms；空输入清空列表；查询失败提示「搜索失败，检查网络」。
- 面板提示区（现有 `data-out="pending"` 那行）复用：有穿透待生效提示时优先显示它，否则显示天气错误（如「天气获取失败，显示 2 小时前」）。
- 面板不新增窗口、不改变面板宽度（258 不变）。

### 八、改动清单（预估）

| 文件 | 改动 |
|---|---|
| `src/weather.ts` | 新增：接口封装、WMO 映射、图标 SVG、缓存、定时与退避 |
| `src/settings.ts` | 新增 `weather` / `city` 与 `City` 类型、normalize 校验 |
| `src/main.ts` | 启动时初始化天气、渲染 `.wx`、计入 `measureScaleLimit`、城市变更时切换 |
| `index.html` | `.time` 与 `.meta` 之间插入 `.wx` |
| `src/style.css` | `.wx` 三主题样式、`.sheet` 浮层样式 |
| `src/panel.ts` | 天气行、城市搜索浮层、状态提示 |
| `src-tauri/tauri.conf.json` | CSP 补 `connect-src 'self' https://api.open-meteo.com https://geocoding-api.open-meteo.com https://ipapi.co` |

### 九、验证计划

1. CDP 求值（不截图）：向 `localStorage["clock:weather:v1"]` 注入假数据后刷新页面，断言 `.wx` 文案、图标 `data-ico`、`display`、`opacity`；
   关掉天气断言 `.wx` 不占高度、`measureScaleLimit` 上限回升。
2. 真实接口：本地跑 `npm run dev` 后请求一次，断言返回的 `temp/feels/tmax/tmin` 与 Open-Meteo 一致（误差 ≤1）。
3. 断网模拟：DevTools 里 block 域名，确认退避间隔与 stale 淡化。
4. release 包 + 真窗口：确认 CSP 放行后真机（WebView2）能取到数据 —— 浏览器能通不代表 WebView2 能通。
5. 人工确认：卡片放大到上限时 `.wx` 不溢出、三主题下可读、锁定态下不干扰。

### 十、风险与坑（预判）

1. **CSP 是最大坑**：当前是 `default-src 'self'`，没有 `connect-src` 时 `fetch` 会被直接拦掉，浏览器预览却正常（vite 不套 CSP）—— 只在真机暴露。
2. 城市切换要**丢弃在途响应**（带一个自增 token），否则慢请求回来会覆盖新城市的数据。
3. 面板新增一行后，`fit=1` 时高度可能刚好卡住，需要实测；必要时把 `.hints` 的第三行（滚轮提示）并成一行。
4. IP 预填只做一次且失败静默，否则每次启动都多一次外网请求。
5. 12 小时制 / 关闭秒数会改变宽度，验证缩放上限时要覆盖组合。

## 任务 5 天气显示 · 实现记录（2026-11-30 开始，2026-12-01 完成代码）

按上面「设计定稿」实现，与设计的差异都记在末尾。

### 改动

| 文件 | 内容 |
|---|---|
| `src/weather.ts`（新） | Open-Meteo 取数、中文 geocoding、IP 预填、WMO→文案/图标、缓存、10 分钟定时 + 1/5/15 分钟退避、online / visibilitychange 触发 |
| `src/settings.ts` | `City` 类型、`weather`（默认 true）、`city`（默认 null）、`normalizeCity` 校验经纬度与空名 |
| `index.html` | `.time` 与 `.meta` 之间插入 `.wx`（图标 + 文本），并挂 `data-tauri-drag-region` |
| `src/style.css` | `.wx` 三主题样式（`--scale` 缩放、晴/少云图标戴 `--accent`、`.stale` 淡化 55%）、城市浮层 `.sheet` 全套；面板压缩了一档（见下） |
| `src/panel.ts` | 新增「天气」行（开关 chip + 城市按钮）、城市搜索浮层（300ms 防抖 + 序号防竞态 + HTML 转义）、提示区复用；面板最多只显示 1 行提示 + 1 行快捷键 |
| `src/main.ts` | `renderWeather` 独立于时钟重绘、`markStale` 挂在每秒 tick 上、`.wx` 计入 `measureScaleLimit`、`syncWeather` 接在 `apply()`、首次启动 IP 预填 |
| `src-tauri/tauri.conf.json` | CSP 增加 `connect-src` 三个域名 |
| `scripts/cdp-shot.mjs` | 新增 `--pre <js>`（`Page.addScriptToEvaluateOnNewDocument`），用来预置 localStorage / 拦 fetch 后再加载页面 |

### 与设计定稿的偏离

1. **面板变矮了一点**：多出的「天气」行把 210 高占满，实测溢出 22px。处理是「行高 19→18、chip 内边距 4→3、快捷键提示从 2 行并成 1 行、面板底部内边距 8→6、加 `overflow:hidden` 兜底」。现在内容底边距面板底部还有 5px 余量，`scrollHeight − clientHeight = 2`（只剩被裁掉的内边距）。
2. **体感阈值**按设计执行：`|feels − temp| ≥ 2` 才显示 —— 实测杭州 11°/体感 9° 会显示，真实 16°/16° 不显示。
3. 手动刷新接口 `handle.refresh()` 已实现但**暂未接 UI**（10 分钟自动刷 + 启动/可见/联网都会刷，先不给面板加按钮）。

### 验证（CDP 求值 + 预置数据，命令见下）

```
node scripts/cdp-shot.mjs --url "http://localhost:5173/" --w 340 --h 210 \
  --pre "<预置 localStorage / 拦 fetch>" --eval "<断言表达式>"
```

| 场景 | 结果 |
|---|---|
| 天气开 + 缓存命中 | 行 `display:flex`、文案 `晴 16° 8°~23°`（真实接口覆盖了预置值）、icon `sun`、`杭州 · 刚刚更新`、无 stale ✓ |
| 断网 + 2 小时前缓存 | `display:flex`、`opacity:.55`、`stale=true`、文案含 `体感 9°`、icon `rain`、title `2 小时前更新`、面板提示「天气为 2 小时前的数据」 ✓ |
| 天气关 | `display:none`、高度 0、无空行占位 ✓ |
| 缩放上限受天气行影响 | 关秒、窗口 340×210、scale=2：有天气 1.91 / 无天气 1.97，两者都 `fits=true`（无溢出） ✓ |
| 面板布局 | 258×210，内容底边留 5px，`scrollHeight−clientHeight=2`（仅裁内边距） ✓ |
| 城市搜索（真实接口） | 输入「北京」→ 列表 3 条（北京·北京市 / 重庆 / 四川），点第一条 → 浮层关闭、`settings.city.name` 变「北京」 ✓ |
| 浮层覆盖 | `sheet` 256×208 内嵌于 258×210 面板，输入框自动聚焦，宽 236 ✓ |

### 真机结果（2026-12-01，全部通过）

1. **CSP 与真实接口**：真机 WebView2 里 `api.open-meteo.com` 返回 200，端到端拿到「多云 22° 18°~26° 体感 24°」 ✓
2. **IP 预填**：真机首次启动自动落到「广州 / 广东」（ipwho.is 英文名 → geocoding 反查中文）✓
3. **面板**：真机 869×303（fit 1.44），面板 372 宽，6 行齐全（含「天气」），城市按钮显示「广州」，`scrollHeight − clientHeight = 0` 不溢出 ✓
4. 剩下的只有观感：三主题下的可读性由用户目视确认（不靠截图判断功能）。

### 真机验证（WebView2，2026-12-01）

release 包没有 devtools 入口，但 WebView2 认环境变量：

```
WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=9222" + 启动 exe
node scripts/cdp-attach.mjs --port 9222 --eval "<表达式>"      # 附加到真机页面求值
```

真机里实测（不是浏览器预览）：

| 检查 | 结果 |
|---|---|
| `api.open-meteo.com` | 200，能拿到 `latitude/longitude` ✓（说明 **CSP 放行生效**） |
| `ipapi.co` | **`TypeError: Failed to fetch`** —— 国内直连不通 ✗ |
| ipwho.is / ipinfo.io（curl 及真机） | 均可用，返回城市与经纬度 ✓ |

> 这解释了「真机启动后没有任何天气」：天气链路的第一个环节（IP 预填）就断了，
> 没有城市 → 不发请求 → 也就没有缓存。**浏览器预览里永远测不出来**，因为预览跑在
> vite 上、用的是本机网络且不套 CSP。

### 因此改的一处设计

IP 预填改成**多源依次降级**：`ipwho.is` → `ipinfo.io` → `ipapi.co`，每个 4 秒超时，
全部失败才静默放弃。CSP 的 `connect-src` 同步放行这三个域名。

### 新增工具

- `scripts/cdp-attach.mjs`：连到已运行的 WebView2/Chromium 调试端口求值（`--console` 还能打 console 与异常）。
- `scripts/read-localstorage.py`：从 WebView2 的 LevelDB 里翻出某个 localStorage key 的 JSON 值，
  用来确认「有没有真的写入」（键值 UTF-8/UTF-16 都试，跳过二进制噪声）。

## 坑：反复开关设置后时间越来越大（2026-12-01，已修）

用户反馈：打开设置时时间大小会变，多次开关并保存关闭后时间越来越大，但缩放设置没改。

真机 CDP 采样（`cdp-attach.mjs`，开关各 3 轮）：

| 动作 | 窗口宽 | `--fit` | `.hm` 字号 |
|---|---|---|---|
| 初始 | 821 | 2 | 168.2px |
| 开设置 | 1353 | 1.857 | 156.2px（变小） |
| 关设置 | **859**（应为 821） | 2 | 168.2px |
| 再开关 | 1391 → 891 | — | — |
| 再开关 | 1423 → 917 | — | — |

- **根因**：展开时按 `fit_old` 加宽（266×2 = 532），收起时却按 `fit_new` 减宽（266×1.857 = 494），
  差的 38px 留在窗口上。而 `fit = max(宽/340, 高/210)`，窗口越宽 fit 越大 → 时间越大。
  展开瞬间 fit 变小则是因为 `computeFit` 用三次迭代近似求解「宽度 − 面板占位」，收敛值不等于原值。
- **修法**：`fit` 只用**卡片尺寸**算（面板展开时喂 `cardSize`，不喂整窗宽度）；
  单独记住 `cardSize`，收起时 `setSize(cardSize)` 精确还原，不再「加上再加回」。
- **兼容旧数据**：0.3.0 可能已经把超大尺寸落盘，而 `setMaxSize` 不会回头把已超限的窗口缩回去，
  所以启动时显式检查一次，超过 `MAX_CLOSED`（680×420）就拉回。
- 修复后复测：`917 ↔ 1449`（正好 +266×2）三轮完全一致，`--fit` 恒为 2、字号恒为 168.2px。

## v0.4.0 发布（2026-12-01）

- 内容：**天气显示**（Open-Meteo 实时 + 当日高低温 + 体感，多源 IP 预填，城市搜索，10 分钟刷新 + 退避 + 缓存降级，离线淡化显示），
  以及**修复**「反复开关设置后窗口越关越宽、时间越来越大」。
- 版本号统一升到 0.4.0（package.json / tauri.conf.json / Cargo.toml）。
- 发版后发现的问题归入下个版本再处理（如有）。
- 结果（2026-12-01 15:33）：Release 工作流成功，**v0.4.0 已发布**
  https://github.com/18814439821/desktop-clock/releases/tag/v0.4.0
  - `DesktopClock_0.4.0_x64-setup.exe`（NSIS 安装包，1.21 MB）
  - `DesktopClock-v0.4.0-x64.exe`（绿色版，3.33 MB）

## 任务 6 自动更新 · 实现记录（2026-12-01，v0.5.0）

### 一、方案

Tauri 官方 `tauri-plugin-updater`。客户端定时拉 GitHub Release 上的 `latest.json`，
比对 semver → 后台静默下载 → 校验 minisign 签名 → 面板提示「重启升级」→
调 NSIS 静默安装（`passive` 模式带进度条）→ 安装器装完自动拉起新版。

**用户选定策略：静默下载，提示装。** 不打断看时间，下载完由用户挑时机点重启。

### 二、签名密钥（最关键的资产）

- 私钥：`C:\Users\yqwl\.tauri\desktop-clock.key`（**仓库外**，已在 .gitignore 之外的位置）
- 密码：`C:\Users\yqwl\.tauri\desktop-clock.key.password`
- 公钥：写在 `tauri.conf.json` → `plugins.updater.pubkey`
- 生成命令：`npx tauri signer generate -w "C:/Users/yqwl/.tauri/desktop-clock.key" -p "<密码>"`

**丢了私钥或密码 = 所有已装出去的用户永远收不到更新**（公钥固化在旧版本里，换钥无效）。
备份建议：私钥内容 + 密码一起存进密码管理器。

### 三、改动清单

| 文件 | 改动 |
|------|------|
| `src-tauri/Cargo.toml` | `tauri-plugin-updater = "2"` |
| `src-tauri/src/lib.rs` | 注册插件；新增 `is_installed`、`open_release_page` 命令 |
| `src-tauri/tauri.conf.json` | `createUpdaterArtifacts: true`、`plugins.updater`（pubkey/endpoints/installMode: passive） |
| `src-tauri/capabilities/default.json` | `updater:default` |
| `src/update.ts` | 新增：状态机 + 定时检查 + 下载/安装 |
| `src/panel.ts` | 标题栏右侧加版本号按钮，`sync` 多收一个 `UpdateView` |
| `src/main.ts` | 接 `startUpdater`，面板提示行优先显示更新状态 |
| `src/style.css` | `.head-right` / `.version-btn`（含 `.hot` 高亮态） |
| `.github/workflows/release.yml` | 注入签名环境变量、收集 `.sig`、生成并上传 `latest.json` |
| `package.json` | `@tauri-apps/plugin-updater` |

### 四、关键决策

- **入口放在标题栏，不新增行**：窗口 340×210，面板内容本来就贴边，再插一行会裁掉底部的保存按钮。
  版本号按钮平时显示 `v0.5.0`，检查完变「已最新」，下载完变高亮「重启升级」，一个控件承载四种状态。
- **`install()` 前后不要调 relaunch**：Windows 上 `install()` 启动安装器后就结束当前进程，
  重启由安装器负责（`InstallOptions.restartAfterInstall` 默认 true）。调 relaunch 是死代码。
- **绿色版降级**：单 exe 没有卸载信息，走 updater 会被 NSIS 装到 `%LOCALAPPDATA%`，变成两份并存、
  反复提示更新。用「exe 同级有无 `uninstall.exe`」判定，绿色版只提示「去下载」，点开浏览器。
- **检查时机**：启动后延迟 8 秒（避开首屏和天气请求），之后每 6 小时；只在该 idle/error 时复查。
- **不用 `dangerouslyInsecureTransportProtocol`**，endpoint 走 GitHub 的 HTTPS。

### 五、踩过的坑

- **`latest.json` 不能带 BOM**：`Set-Content -Encoding utf8` 在 PS 5.1 下会写 BOM，
  客户端 serde_json 直接解析失败 → 表现为「检查更新失败」。改用
  `[System.IO.File]::WriteAllText(..., [System.Text.UTF8Encoding]::new($false))`。
- **`Get-Content -Raw` 读 `tauri.conf.json` 会乱码**：文件里有中文，默认编码不是 UTF-8，
  `ConvertFrom-Json` 失败后 `$version` 变成空串，脚本却继续往下跑，出一个 version 为空的
  latest.json。已加 `-Encoding utf8` + `$ErrorActionPreference = "Stop"` + 版本号非空校验。
- **签名密钥缺失时 `tauri build` 直接失败**：本地构建也要先 export
  `TAURI_SIGNING_PRIVATE_KEY` / `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`，否则 `createUpdaterArtifacts`
  拿不到 key 会报错。这不是 CI 专属要求。
- **v0.4.0 及更早的用户收不到更新**：老版本里没有 updater 代码。v0.5.0 是「种子版本」，
  自动更新从它之后才开始生效。
- **GitHub 的 `releases/latest` 会跳过 pre-release**，天然可当灰度通道用。

### 六、发版前置条件（必须先做）

GitHub 仓库 → Settings → Secrets and variables → Actions，加两条：

| Secret | 值 |
|--------|-----|
| `TAURI_SIGNING_PRIVATE_KEY` | `~/.tauri/desktop-clock.key` 文件的**全部内容**（单行 base64） |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | `~/.tauri/desktop-clock.key.password` 的内容 |

没加 → Release 工作流在 `npx tauri build` 一步直接失败。

### 七、验证记录

已完成（2026-12-01，v0.5.0 发布前）：

- `cargo check` 通过（tauri-plugin-updater 2.14.1 + reqwest + minisign-verify 全部编译通过）。
- `npm run build` 通过（tsc + vite）。
- `npx tauri build` 通过，产出 `DesktopClock_0.4.0_x64-setup.exe.sig`（444 字节单行 base64）。
- 本地预演 `latest.json` 生成：version / signature / url 三个字段正确，无 BOM（首字节 `{`）。
- 面板 UI：标题栏右侧「更新」按钮 + 关闭按钮排布正常，面板溢出 1px（亚像素，改动前就有）。

已完成（2026-12-01 17:05，v0.5.0 发布后）：

- Release #6 成功，`v0.5.0` 已发布：
  `DesktopClock_0.5.0_x64-setup.exe`（1.88 MB）+ `.sig`（444 B）+ `latest.json`（775 B）+ 绿色版 exe。
- `https://github.com/18814439821/desktop-clock/releases/latest/download/latest.json` 返回 200，
  内容：`version=0.5.0`、`pub_date=2026-12-01T09:02:52Z`、url 指向 v0.5.0 的 setup.exe。
- **签名验签通过**（关键）：把 GitHub 上的 setup.exe + .sig 拉回本地，用
  `tauri.conf.json` 里的 pubkey 解析后调 `minisign_verify` 校验 → `OK 签名与公钥匹配`。
  说明 Secrets 里的私钥、仓库里的公钥、CI 产出的签名三者一致，后续版本不会卡在验签。
  （注意：pubkey 和 .sig 都是「base64 套 minisign 明文」双层结构，校验前要先剥一层 base64。）

待验证（需要装 v0.5.0 之后）：

1. 装 v0.5.0 安装版 → 面板版本号显示 `v0.5.0` → 点一下显示「已最新」
   （验证 HTTP 请求 + JSON 解析 + semver 比对；同样也是验证 CSP/代理没挡路）。
2. 真正走一遍下载/验签/安装/重启，需要**再发一个 v0.5.1**（v0.5.0 才能把自己升上去）。
   预期表现：启动 8 秒后后台下载 → 版本号变高亮「重启升级」→ 点击 → passive 进度窗 →
   应用退出 → 装完自动重启 → 版本号显示 v0.5.1。

### 八、验证工具（临时，未入库）

验签用的临时工程在 `D:\tmp\sigcheck`（minisign-verify + 20 行 main.rs），
用法：先 base64 解码 pubkey/.sig 成明文文件，再
`cargo run --release -- pubkeys.txt setup.exe sigkeys.txt`。

## v0.5.1 发布（2026-12-01）

- 内容：**仅版本号 bump**，专为验证「检测 → 下载 → 验签 → 安装 → 重启」整段链路。
- `latest.json` 已指向 0.5.1（`pub_date=2026-12-01T09:15:59Z`）。
- 验证路径：装 v0.5.0 → 启动 → 8 秒后自动拉 latest.json → 后台下载 0.5.1 →
  标题栏版本号从 `v0.5.0` 变高亮「重启升级」→ 点击 → passive 进度窗 →
  应用自动退出 → 安装器重启新版 → 标题栏显示 `v0.5.1`。
- 判定标准：面板标题栏文字从 `v0.5.0` 变成 `v0.5.1` 即整条链路打通。

### 端到端验证结果（2026-12-01 17:21，用户确认通过）

装了 v0.5.0 → 启动后自动检出 0.5.1 → 后台下载 → 点「重启升级」→ 安装器装完自动重启 →
标题栏显示 `v0.5.1`。系统层面交叉验证：`HKCU\...\Uninstall\DesktopClock` 的
`DisplayVersion = 0.5.1`，`InstallLocation = C:\Users\yqwl\AppData\Local\DesktopClock`。

**结论：检测 / 下载 / 验签 / 安装 / 重启 / 状态显示六个环节全部走通，方案成立，
后续发版不用再动更新相关代码。**

### 以后的日常发版流程

改三处版本号（`package.json` / `tauri.conf.json` / `Cargo.toml`）→ 提交 →
`git tag -a vX.Y.Z -m "..."` → 推 tag。CI 自动构建、签名、生成 latest.json、发 Release。
已装用户最迟 6 小时后（或下次启动 8 秒后）自动升级，无需任何人工操作。

想灰度时把 Release 标成 pre-release 即可 —— GitHub 的 `releases/latest` 会跳过它，
只有手动下载的人会拿到。

### 绝对不要做的事

- 不要删除/替换 `tauri.conf.json` 里的 pubkey。它固化了「谁是可信发布者」，
  换掉等于把已经装了旧版的用户全部抛下（旧版本只认旧公钥）。
- 不要丢失 `~/.tauri/desktop-clock.key` 与密码。丢了就再也签不出更新包，
  唯一出路是让用户手动重装一次新版本。

## 任务 7 底框最大尺寸随屏幕 · 设计定稿（2026-12-01，待实现）

> 用户要求：「底框最大为屏幕的宽」。以下逐条是 grill 后确认的口径，**不要再自行发挥**。

### 一、尺寸口径

- **哪块屏**：窗口当前所在显示器（`currentMonitor()`），不是固定主屏。拖到副屏按副屏算。
- **用哪块区域**：工作区 `monitor.work_area`（已扣任务栏），不是 `monitor.size`。
- **单位**：逻辑像素（`work_area.size / scale_factor`），与 `SavedFrame` 存逻辑像素的既有约定一致。

### 二、上限公式（比例优先）

```
maxW = min(workW, workH * 340 / 210)
maxH = min(workH, maxW * 210 / 340)
```

- 满尺寸这个「角」严格落在 340:210 上，数字与宽度同步放大。
- **代价（已与用户确认）**：16:9 屏上到不了满宽 —— 1920×1080（工作区 1040）时 maxW=1683（约 87% 屏宽）；
  2560×1440 时 maxW=2266；21:9 带鱼屏才轮到屏宽做上限。用户选择「比例优先，不到屏宽也行」。
- `fit` 上限不再写死 2：`computeFit` 只保留下限 0.7，上限由屏幕推导（1920 屏约 4.95）。
- 最小尺寸仍 238×147（0.7 倍），`tauri.conf.json` 的 `minWidth/minHeight` 保留。
- **删掉** `tauri.conf.json` 的 `maxWidth/maxHeight`：静态值会在首帧夹住窗口，改由 JS 算好后 `setMaxSize`。

### 三、面板三形态（横向不够就竖着，竖着也不够就覆盖）

面板占位常量：`PANEL_W=258`、`PANEL_H=210`、`GAP=8`；纵向/覆盖用 `panelScale = min(fit, 1.6)`，
并排仍用满 `fit`（避免 680×420 下老用户看到面板从 516 缩到 413）。

| 形态 | 触发条件 | 窗口变化 | 面板 |
|---|---|---|---|
| 并排（现状，默认） | `cardW + (258+8)*fit ≤ workW` | 宽度 +266×fit，靠右边缘时镜像到左侧 | 跟满 fit，`height:100%` |
| 纵向 | 并排放不下，且 `cardH + (210+8)*panelScale ≤ workH` | 高度 +218×panelScale，**下方优先**，下方不够再上方（上方时窗口 Y 上移同样距离） | 宽 258×panelScale，右对齐卡片右边缘（与齿轮同侧） |
| 覆盖 | 上下都没空间 | 窗口尺寸不变 | `position:absolute` 贴卡片顶部右侧，258×panelScale × 210×panelScale，层级高于卡片内容 |

- 判形态必须用**卡片尺寸**（`cardSize`），不能拿整窗尺寸（沿用「反复开关设置后时间越来越大」的修法）。
- 面板开着时若屏幕/尺寸变化导致形态应切换，要重新判定并重设窗口（并恢复预留）。
- `set_panel_reserve(px)` 现在只预留宽度，纵向/覆盖要改成预留 `{w,h}` —— 否则「开着纵向面板退出」下次启动会得到一张多出一块高度的窗口。

### 四、跨屏与回夹

- 监听 `onMoved` + `onScaleChanged`（节流 ~200ms）→ 重算 `maxW/maxH` → `setMaxSize`。
- 新上限装不下当前窗口时**立即缩回**（用户确认），否则会出现「窗口一半在屏外、还拖不动」。
- 启动顺序：先恢复位置（跨屏会触发 `WM_DPICHANGED`）→ 再按目标屏算上限 → 再回夹，别用主屏的值先把窗口夹一遍。
- 删掉「启动时超过 680×420 就拉回」的兼容逻辑，换成按当前屏 clamp。

### 五、不跟着改的东西

- `SCALE_RANGE`（用户缩放 0.7–2）不变：fit 变大后它仍是「相对倍数」，`measureScaleLimit()` 会自动收滑块上限。
- `.panel` 内部尺寸的 `--u` 机制不变，封顶只作用在 `--u` 的基准倍率上。
- 锁定态、穿透、grips 禁用规则不变（面板开着时仍不可拖边框）。

### 六、风险

1. **系统缩放不受控**：`startResizeDragging` 交给系统，用户拖单边仍会得到非比例窗口；「比例」只保证最大那个角成立。硬锁比例会抖，不做。
2. **面板形态跳变**：卡片贴着满宽时点齿轮会从并排/纵向/覆盖之间切换，窗口尺寸会跳一次，属预期。
3. **跨 DPI 复利**（坑 14）：新上限必须用逻辑像素算，回夹也用 `LogicalSize`，否则 175% ↔ 96% 来回拖会逐次缩水。
4. **首帧**：conf 里删掉 max 后，JS 未就绪的那一帧窗口可被拉得很大；启动时立刻算并设上限即可覆盖。

### 七、验证计划（数值优先，不靠截图）

1. CDP 求值：设 `window-state.json` 为 1683×1040 → 断言 `--fit≈4.95`、`.hm` 字号、`measureScaleLimit` 上限、无溢出。
2. `window-rect.py --resize 1920x1040` → 断言客户区被夹在 1683×1040（逻辑），DPI 175% 屏上物理 2945×1820。
3. 三形态：340×210（并排）、1683×420（纵向）、1683×1040（覆盖）各断言 `.panel` 的 `position/width/height` 与窗口 `innerSize`。
4. 跨屏回夹：`window-state.json` 写 1683×1040 后在 96% 副屏启动 → 断言缩到该屏上限且落盘值同改。
5. 人工确认：拖四角手感、满宽时齿轮可点、纵向面板不遮住时间、覆盖模式可关闭。

## 任务 7 · 实现记录（2026-12-02）

### 改动

| 文件 | 内容 |
|---|---|
| `src/main.ts` | 新增 `ScreenBox` / `limitsOf` / `readScreen` / `fitMax`，上限按工作区推导；`computeFit` 的 clamp 上限改成「屏幕推出来的 fit」；`pickPanelMode`（side/down/up/overlay）；`setPanelOpen` 按形态改窗口（长宽或不动）；`applyScreen` + `onMoved/onScaleChanged` 重算上限并立即回夹；`set_panel_reserve` 改成收 `{w,h}`；删掉 `FIT_MAX/MAX_CLOSED/MAX_OPEN` 两档上限与启动时的 680×420 兼容回夹 |
| `src-tauri/src/lib.rs` | `PositionTracker` 增加 `reserve_h`，`snapshot_frame` 同时扣宽和高；`set_panel_reserve(w, h)` |
| `src/style.css` | `--panel-h`、`--ps` 变量；`body[data-panel="down/up/overlay"]` 三套面板版式（竖排右对齐、反向列、绝对定位右上） |
| `src-tauri/tauri.conf.json` | 删掉 `maxWidth: 1212` / `maxHeight: 420`（静态值会夹住首帧，改由 JS 按屏幕设定） |

### 与设计定稿的偏离

1. **不再需要两档上限**：既然上限本身就是屏幕工作区的推导值，而并排/纵向展开的尺寸都被 `pickPanelMode` 的判定限制在 `maxW/maxH` 以内，原来的 `MAX_CLOSED`/`MAX_OPEN` 与「先改上限再改尺寸」的顺序问题一起消失了。
2. **覆盖模式完全不碰窗口**，也不登记预留（落盘天然就是卡片尺寸）。
3. **兜底**：`currentMonitor()` 返回 null 时不设上限、`fitMax` 兜底 8 倍；浏览器预览把视口当作一块屏幕模拟。

### 验证（真实窗口 + CDP 求值，2026-12-02）

环境：本机 175% 主屏（工作区 1463×867 逻辑）+ 96% 副屏（1920×1032）。全程用 `window-rect.py`（Win32 读数）+ `cdp-attach.mjs`（页面内求值），不截图。

| 场景 | 断言 | 实测 |
|---|---|---|
| 启动回夹 | 存档 `1683×1040` → 副屏上限 | ✓ `1671×1032`（`maxW=min(1920, 1032×340/210)=1671`）|
| fit 不再封顶 | 1671×1032 | ✓ `--fit=4.914`、`.hm` 285px、`--ps=1.6` |
| 并排 side | 700×420（fit 2.059）| ✓ 窗口 1248×420，面板 531 宽 @x=717（=700+8×2.059）|
| 纵向 down | 1400×420 | ✓ 窗口 1400×769、面板 413×336 @(987,433)、卡片仍 1400×420、`flex-direction: column` |
| 纵向 up | 窗口在 y=500、卡片 1400×700 | ✓ 窗口上移到 y=151、高 1049、面板在顶部、`column-reverse` |
| 覆盖 overlay | 1400×700 @y=60；1400×900 | ✓ 窗口尺寸不变，面板 413×336 贴右上 |
| 覆盖可点 | 面板中心 `elementFromPoint` | ✓ 命中 `.chip.city-btn`（`z-index:7` 盖住手柄层）|
| 跨屏回夹 | 副屏 1800×1100 → 拖到 175% 主屏 | ✓ 立即缩到 1403×866（= 主屏 maxW 1404 / maxH 867）|
| 预留高度 | down 模式（窗口 1400×769）落盘 | ✓ 文件里是 `h:420`（卡片高度）|
| 开关三轮 | 1400×420 ↔ down | ✓ 每轮 `1400×420` / `1400×769`，`--fit` 恒 4.1176，无累计漂移 |
| 内容不溢出 | 1400×420 与 1671×1032 | ✓ `scrollHeight == clientHeight`；宽度富余时 `--scale` 自动收到 0.72，字号不再顶出卡片 |
| 旧上限尺寸 | 680×420 | ✓ `--fit=2`、`.hm` 116px，与改动前一致（无回归）|

### 待人工确认（只有人能做的部分）

1. 拖四角缩放手感、拉到最宽时是否停在该屏约 87% 宽度（比例优先的预期）。
2. 从大屏拖到小屏时「立即缩回」是否可以接受（会看到一次跳动）。
3. 三种面板形态在三个主题下的观感，以及锁定态下小锁仍可点。

### 已知边界

- 系统的 `SetWindowPos` 可以绕过 max 限制（验证时用它模拟拖拽才发现）；用户实际拖边框走的是系统缩放流程，会被上限夹住。
- `--ps` 封顶 1.6 只作用于 down/up/overlay，并排仍跟满 fit（防老尺寸下面板缩水的回归）。
- 卡片「宽而扁」时数字仍受高度限制（`fit=max` + `measureScaleLimit` 收回字号），这是几何必然，不是 bug。

## v0.6.0 发布（2026-12-02）

- 内容：任务 7 —— 底框上限随屏幕工作区（比例优先）、fit 不再封顶、面板并排/纵向/覆盖三形态、跨屏回夹、预留宽高。
- 版本号三处统一升到 0.6.0（`package.json` / `tauri.conf.json` / `Cargo.toml`），`Cargo.lock` 由 `cargo check` 自动刷新。
- 提交：`900b221` feat → `9532be0` docs → `909695d` chore(release) v0.6.0，tag `v0.6.0` 已推。
- 结果（2026-12-02 16:12）：Release #8、CI 均成功。
  https://github.com/18814439821/desktop-clock/releases/tag/v0.6.0
  - `DesktopClock_0.6.0_x64-setup.exe`（1.88 MB）+ `.sig` + `latest.json`
  - `DesktopClock-v0.6.0-x64.exe`（4.84 MB 绿色版）
- `latest.json` 已核对：`version=0.6.0`、`pub_date=2026-12-02T08:12:05Z`、url 指向 v0.6.0 的 setup.exe，签名存在。
- 备注：绿色版从 v0.5.0 起就是 4.84 MB（updater 插件带来的体积，不是本次改动），仍在「< 5 MB」目标内。
- 已装 0.5.1 的用户最迟 6 小时内（或下次启动 8 秒后）自动升级到 0.6.0。





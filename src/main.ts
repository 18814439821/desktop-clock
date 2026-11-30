import { readClock, startTicker } from "./clock";
import { CASCADE_MS, DigitStrip } from "./flip";
import { createPanel } from "./panel";
import {
  OPACITY_RANGE,
  SCALE_RANGE,
  THEMES,
  clamp,
  loadSettings,
  normalize,
  saveSettings,
  type Settings,
} from "./settings";
import "./style.css";

const widget = document.getElementById("widget") as HTMLElement;
const gear = document.getElementById("gear") as HTMLButtonElement;
const panelRoot = document.getElementById("panel") as HTMLElement;
const clockEl = document.querySelector("main.clock") as HTMLElement;
const timeEl = document.querySelector(".time") as HTMLElement;
const hmEl = document.getElementById("hm") as HTMLElement;
const ssEl = document.getElementById("ss") as HTMLElement;
const meridiemEl = document.getElementById("meridiem") as HTMLElement;
const metaEl = document.getElementById("meta") as HTMLElement;

const isTauri = "__TAURI_INTERNALS__" in window;

// 与 style.css 里的 --clock-w / --panel-w / --gap 保持一致
const CLOCK_WIDTH = 340;
const PANEL_WIDTH = 258;
const GAP = 8;
const WINDOW_HEIGHT = 210;

// 与 main.clock 的 padding 保持一致：内容最多撑到这里为止
const CARD_PAD_X = 16;
const CARD_PAD_Y = 12;

// 浏览器里预览时铺背景、并把卡片按真实窗口尺寸居中；桌面端窗口本身是透明的
if (!isTauri) {
  document.body.classList.add("preview");
}

let settings = loadSettings();

const hmStrip = new DigitStrip(hmEl);
const ssStrip = new DigitStrip(ssEl);

/** 系统开了「减少动态效果」就不翻页，直接跳字 */
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

const render = (now: Date): void => {
  const parts = readClock(now, settings);
  const animate = settings.animate && !reducedMotion.matches;
  // 秒位先翻，分位等两拍再动：跨分时是「秒归零 → 分进位」的连带，不是整块闪
  ssStrip.set(parts.ss, animate);
  hmStrip.set(parts.hm, animate, animate ? CASCADE_MS * 2 : 0);
  ssEl.classList.toggle("hidden", !settings.showSeconds);
  meridiemEl.textContent = parts.meridiem;
  metaEl.textContent = parts.meta;
  scheduleFit();
};

/**
 * 能放大到多大，由「当前内容实际占多宽」反推，而不是写死一个百分比：
 * 12 小时制多了 AM/PM、关掉秒后宽度变窄，上限都不一样。
 */
const measureScaleLimit = (): number => {
  const availableW = clockEl.clientWidth - CARD_PAD_X * 2;
  const availableH = clockEl.clientHeight - CARD_PAD_Y * 2;
  const timeRect = timeEl.getBoundingClientRect();
  const metaRect = metaEl.getBoundingClientRect();
  const contentW = Math.max(timeRect.width, metaRect.width);
  const contentH = timeRect.height + 6 + metaRect.height;

  if (availableW <= 0 || availableH <= 0 || contentW <= 0 || contentH <= 0) {
    return SCALE_RANGE[1];
  }

  const byWidth = availableW / contentW;
  const byHeight = availableH / contentH;
  const limit = settings.scale * Math.min(byWidth, byHeight);
  return clamp(Math.floor(limit * 100) / 100, SCALE_RANGE[0], SCALE_RANGE[1]);
};

let scaleLimit: number = SCALE_RANGE[1];
let fitFrame = 0;

/** 等一帧让布局落定再量，避免文字刚改完就取到旧尺寸 */
const scheduleFit = (): void => {
  if (fitFrame) return;
  fitFrame = requestAnimationFrame(() => {
    fitFrame = 0;
    const limit = measureScaleLimit();
    if (settings.scale > limit + 0.005) {
      // 内容变宽（比如切到 12 小时制）导致当前字号放不下，主动收回
      scaleLimit = limit;
      settings = normalize({ ...settings, scale: limit });
      apply();
      persist();
      return;
    }
    if (Math.abs(limit - scaleLimit) > 0.005) {
      scaleLimit = limit;
      syncPanel();
    }
  });
};

const syncPanel = (): void => {
  panel.sync(settings, scaleLimit, isPanelOpen() && settings.clickThrough);
};

const apply = (): void => {
  document.body.dataset.theme = settings.theme;
  document.documentElement.style.setProperty("--alpha", String(settings.opacity));
  document.documentElement.style.setProperty("--scale", String(settings.scale));
  syncPanel();
  syncNativeState();
};

let saveTimer = 0;
const persist = (): void => {
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => saveSettings(settings), 250);
};

// 与 Rust 侧窗口状态对齐：只有真的变了才发命令，避免每秒重绘都跨进程调用
let lastPin: Settings["pin"] | null = null;
let appliedThrough: boolean | null = null;

/** 穿透单独走一条通道：它只能在面板关闭时生效，否则用户会点不到面板 */
const setClickThroughNative = (enabled: boolean): void => {
  if (!isTauri || appliedThrough === enabled) return;
  appliedThrough = enabled;
  void import("@tauri-apps/api/core").then(({ invoke }) => {
    void invoke("set_click_through", { enabled });
  });
};

let appliedAutoStart: boolean | null = null;

/** 开机自启写的是系统登录项，只在开关真正变化时调用一次 */
const syncAutoStart = (): void => {
  if (!isTauri || settings.autoStart === appliedAutoStart) return;
  appliedAutoStart = settings.autoStart;
  const wanted = settings.autoStart;
  void import("@tauri-apps/plugin-autostart").then(({ enable, disable }) => {
    void (wanted ? enable() : disable());
  });
};

const syncNativeState = (): void => {
  syncAutoStart();
  if (!isTauri) return;
  if (settings.pin === lastPin) return;
  lastPin = settings.pin;
  void import("@tauri-apps/api/core").then(({ invoke }) => {
    void invoke("set_pin_mode", { onTop: settings.pin === "top" });
  });
};

const update = (patch: Partial<Settings>): void => {
  let next: Partial<Settings> = { ...settings, ...patch };

  // 切主题时带上该主题的推荐不透明度：浅色主题在深色壁纸上需要更实，
  // 否则半透明白底会发灰。用户手动拖过的值在下次切主题前一直有效
  if (patch.theme !== undefined && patch.theme !== settings.theme && patch.opacity === undefined) {
    const preset = THEMES.find((item) => item.id === patch.theme);
    if (preset) next.opacity = preset.opacity;
  }

  settings = normalize(next);
  apply();
  persist();
  render(new Date());
};

const isPanelOpen = (): boolean => document.body.classList.contains("panel-open");

/** 展开时为了放下面板而向左平移的物理像素，收起时要按这个值挪回去 */
let mirrorShift = 0;

/**
 * 设置面板并排在时钟旁边：窗口整体加宽，时钟位置和尺寸都不变，
 * 这样调任何参数都能实时看到效果，不用反复开关面板。
 * 靠近屏幕右边缘时把面板翻到左侧展开，避免窗口出屏。
 */
const setPanelOpen = async (open: boolean): Promise<void> => {
  if (isPanelOpen() === open) return;
  document.body.classList.toggle("panel-open", open);

  // 打开设置时先临时解除穿透，否则面板根本点不动；
  // 关闭时再按用户的选择重新生效（这也就是「穿透必须保存后才生效」）
  setClickThroughNative(open ? false : settings.clickThrough);
  panel.sync(settings, scaleLimit, open && settings.clickThrough);

  if (!isTauri) return;

  try {
    const [{ getCurrentWindow, currentMonitor }, { LogicalSize, PhysicalPosition }] =
      await Promise.all([
        import("@tauri-apps/api/window"),
        import("@tauri-apps/api/dpi"),
      ]);
    const win = getCurrentWindow();
    const wide = CLOCK_WIDTH + GAP + PANEL_WIDTH;
    const sideOffset = PANEL_WIDTH + GAP;

    if (!open) {
      document.body.classList.remove("panel-left");
      await win.setSize(new LogicalSize(CLOCK_WIDTH, WINDOW_HEIGHT));
      if (mirrorShift > 0) {
        const position = await win.outerPosition();
        await win.setPosition(new PhysicalPosition(position.x + mirrorShift, position.y));
        mirrorShift = 0;
      }
      return;
    }

    const [position, monitor, scale] = await Promise.all([
      win.outerPosition(),
      currentMonitor(),
      win.scaleFactor(),
    ]);

    const overflowRight = monitor
      ? position.x + Math.round(wide * scale) > monitor.position.x + monitor.size.width
      : false;

    await win.setSize(new LogicalSize(wide, WINDOW_HEIGHT));

    if (overflowRight && monitor) {
      // 面板放左边：时钟在窗口内右移一段，窗口整体左移同样的距离
      document.body.classList.add("panel-left");
      const shift = Math.round(sideOffset * scale);
      mirrorShift = shift;
      const targetX = Math.max(monitor.position.x, position.x - shift);
      mirrorShift = position.x - targetX;
      await win.setPosition(new PhysicalPosition(targetX, position.y));
    }
  } catch (error) {
    console.error("调整窗口尺寸失败", error);
  }
};

const panel = createPanel(
  panelRoot,
  update,
  () => void setPanelOpen(false),
  () => void setPanelOpen(false),
);

apply();
// 穿透只在面板关闭时生效，但上次退出前保存的状态要在启动时补上
if (settings.clickThrough) setClickThroughNative(true);
startTicker(render);

gear.addEventListener("click", (event) => {
  event.stopPropagation();
  void setPanelOpen(!isPanelOpen());
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && isPanelOpen()) {
    void setPanelOpen(false);
    return;
  }
  // Ctrl/Cmd + , 开关设置，和大多数桌面应用一致
  if ((event.ctrlKey || event.metaKey) && event.key === ",") {
    event.preventDefault();
    void setPanelOpen(!isPanelOpen());
  }
});

// 滚轮直接调：滚轮改缩放，按住 Shift 改透明度。面板内滚动不拦截
widget.addEventListener(
  "wheel",
  (event) => {
    if ((event.target as HTMLElement).closest(".panel")) return;
    event.preventDefault();
    const delta = event.deltaY > 0 ? -0.05 : 0.05;
    if (event.shiftKey) {
      update({ opacity: clamp(settings.opacity + delta, ...OPACITY_RANGE) });
    } else {
      update({ scale: clamp(settings.scale + delta, SCALE_RANGE[0], scaleLimit) });
    }
  },
  { passive: false },
);

// 右键弹系统原生菜单：设置 / 置顶 / 穿透 / 隐藏 / 退出
document.addEventListener("contextmenu", (event) => {
  event.preventDefault();
  if (!isTauri) return;
  void import("@tauri-apps/api/core").then(({ invoke }) => {
    void invoke("show_context_menu");
  });
});

// 托盘「设置…」菜单通过事件唤起面板，跨进程只传一个信号，不传状态
if (isTauri) {
  void import("@tauri-apps/api/event").then(({ listen }) => {
    void listen("clock:open-settings", () => {
      void setPanelOpen(true);
    });
    // 托盘或快捷键改了窗口状态后回传，保证界面和真实层级一致。
    // 字段名走 camelCase，缺字段时保留当前值，避免 undefined 把状态打回默认
    void listen<{ onTop?: boolean; clickThrough?: boolean }>("clock:window-mode", (event) => {
      const onTop = event.payload.onTop ?? (settings.pin === "top");
      const clickThrough = event.payload.clickThrough ?? settings.clickThrough;
      lastPin = onTop ? "top" : "desktop";
      appliedThrough = clickThrough;
      settings = normalize({ ...settings, pin: lastPin, clickThrough });
      apply();
      persist();
    });
  });
}

// 仅开发期：?panel=1 展开设置，?theme=paper|ghost 预览配色，?hour12=1 预览 12 小时制，?scale=1.4 预览缩放
if (import.meta.env.DEV) {
  const params = new URLSearchParams(window.location.search);
  let touched = false;

  const theme = params.get("theme");
  if (theme) {
    const preset = THEMES.find((item) => item.id === theme);
    settings = normalize({
      ...settings,
      theme: theme as Settings["theme"],
      opacity: preset ? preset.opacity : settings.opacity,
    });
    touched = true;
  }
  if (params.has("hour12")) {
    settings = normalize({ ...settings, hour12: params.get("hour12") !== "0" });
    touched = true;
  }
  if (params.has("scale")) {
    settings = normalize({ ...settings, scale: Number(params.get("scale")) });
    touched = true;
  }
  if (touched) {
    apply();
    render(new Date());
  }
  if (params.has("panel")) {
    document.body.classList.add("panel-open");
  }
}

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
import {
  STALE_MS,
  createWeather,
  describe,
  guessCity,
  ICONS,
  searchCity,
  timeAgo,
  type WeatherState,
} from "./weather";
import { act as updateAct, startUpdater, type UpdateView } from "./update";
import "./style.css";

const widget = document.getElementById("widget") as HTMLElement;
const gear = document.getElementById("gear") as HTMLButtonElement;
const lockBtn = document.getElementById("lock") as HTMLButtonElement;
const panelRoot = document.getElementById("panel") as HTMLElement;
const clockEl = document.querySelector("main.clock") as HTMLElement;
const timeEl = document.querySelector(".time") as HTMLElement;
const hmEl = document.getElementById("hm") as HTMLElement;
const ssEl = document.getElementById("ss") as HTMLElement;
const meridiemEl = document.getElementById("meridiem") as HTMLElement;
const metaEl = document.getElementById("meta") as HTMLElement;
const wxEl = document.getElementById("wx") as HTMLElement;
const wxIcoEl = document.getElementById("wx-ico") as HTMLElement;
const wxTxtEl = document.getElementById("wx-txt") as HTMLElement;

const isTauri = "__TAURI_INTERNALS__" in window;

// 基准尺寸：340×210 时界面就是设计稿的样子。窗口被拉大/拉小之后，
// 所有界面尺寸乘 --fit 等比缩放，字号再乘用户自己的缩放偏好
const BASE_W = 340;
const BASE_H = 210;
const PANEL_W = 258;
/** 面板在设计稿下的自然高度：并排时跟卡片同高，竖排时按这个值算占位 */
const PANEL_H = 210;
const GAP = 8;
/** 0.7 倍 = 238×147，也是 tauri.conf 里的最小窗口 */
const FIT_MIN = 0.7;
/** 上限「比例优先」：满尺寸那个角必须落在 340:210 上，不然满宽时数字会被拉扁 */
const CARD_RATIO = BASE_W / BASE_H;
/** 竖排/覆盖时面板不跟满 fit：满宽时 fit≈5，面板会被放大到一屏高 */
const PANEL_SCALE_MAX = 1.6;
/** 浏览器预览没有真实显示器，上限给一个足够大的兜底 */
const PREVIEW_FIT_MAX = 8;

// 浏览器里预览时铺背景、并把卡片按真实窗口尺寸居中；桌面端窗口本身是透明的
if (!isTauri) {
  document.body.classList.add("preview");
}

let settings = loadSettings();

const hmStrip = new DigitStrip(hmEl);
const ssStrip = new DigitStrip(ssEl);

/** 系统开了「减少动态效果」就不翻页，直接跳字 */
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

// ---------- 天气 ----------

let weatherState: WeatherState = { status: "off" };

/**
 * 天气行独立于时钟重绘：数据只在拉到新值 / 切城市时变一次，
 * 每秒走一遍时钟不该顺手重写这行 DOM。
 */
function renderWeather(state: WeatherState): void {
  weatherState = state;
  const now = state.now;
  const show = settings.weather && !!now;
  wxEl.classList.toggle("show", show);
  if (!show || !now) {
    wxTxtEl.textContent = "";
    wxEl.title = "";
    scheduleFit();
    syncPanel();
    return;
  }

  const { label, icon } = describe(now.code, now.isDay);
  if (wxIcoEl.dataset.ico !== icon) {
    wxIcoEl.dataset.ico = icon;
    wxIcoEl.innerHTML = ICONS[icon];
  }

  // 文案：晴 11° 3°~14° 体感 9°。体感只在明显偏离气温时出现，否则是噪音
  const tail: string[] = [];
  if (Number.isFinite(now.tmin) && Number.isFinite(now.tmax)) tail.push(`${now.tmin}°~${now.tmax}°`);
  if (Number.isFinite(now.feels) && Math.abs(now.feels - now.temp) >= 2) tail.push(`体感 ${now.feels}°`);
  // 只拼自家常量与取整后的数字，没有外部字符串，innerHTML 是安全的
  wxTxtEl.innerHTML = `${label} <span class="temp">${now.temp}°</span>${
    tail.length ? ` ${tail.join(" ")}` : ""
  }`;

  wxEl.title = `${state.place ?? ""} · ${timeAgo(now.at)}更新`.trim();
  markStale();
  scheduleFit();
  syncPanel();
}

/** 每秒的时钟重绘里顺手刷新「旧值」状态，不用再排一个定时器 */
const markStale = (): void => {
  const now = weatherState.now;
  const stale = !!now && Date.now() - now.at > STALE_MS;
  if (wxEl.classList.contains("stale") !== stale) {
    wxEl.classList.toggle("stale", stale);
    syncPanel();
  }
};

const weather = createWeather({ report: renderWeather });

const render = (now: Date): void => {
  const parts = readClock(now, settings);
  const animate = settings.animate && !reducedMotion.matches;
  // 秒位先翻，分位等两拍再动：跨分时是「秒归零 → 分进位」的连带，不是整块闪
  ssStrip.set(parts.ss, animate);
  hmStrip.set(parts.hm, animate, animate ? CASCADE_MS * 2 : 0);
  ssEl.classList.toggle("hidden", !settings.showSeconds);
  meridiemEl.textContent = parts.meridiem;
  metaEl.textContent = parts.meta;
  markStale();
  scheduleFit();
};

// ---------- 窗口尺寸 → 界面缩放 ----------

/** 当前窗口的 CSS 像素尺寸（物理像素 ÷ DPI 缩放） */
const currentWindowSize = async (): Promise<{ w: number; h: number }> => {
  if (!isTauri) return { w: window.innerWidth, h: window.innerHeight };
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  const win = getCurrentWindow();
  const [size, factor] = await Promise.all([win.innerSize(), win.scaleFactor()]);
  return { w: size.width / factor, h: size.height / factor };
};

/**
 * 窗口上限来自「窗口当前所在显示器的工作区」，不再是写死的 680×420：
 * 换屏、改系统缩放、任务栏挪位置都要重算。
 *
 * 上限按**比例优先**算：先看高度够撑多宽，再看宽度允许多高，满尺寸那个角
 * 正好落在 340:210 上。代价是 16:9 屏上到不了满宽（1920×1040 → 1683 宽），
 * 这是与用户确认过的取舍：宁可不满宽，也不要满宽时数字被拉扁。
 */
interface ScreenBox {
  /** 窗口上限（逻辑像素） */
  maxW: number;
  maxH: number;
  /** 工作区（逻辑像素） */
  workW: number;
  workH: number;
  /** 工作区左上角与缩放比（物理像素），判断「能不能往上弹」用 */
  left: number;
  top: number;
  scale: number;
}

let screenBox: ScreenBox | null = null;

const limitsOf = (workW: number, workH: number): { maxW: number; maxH: number } => {
  const maxW = Math.min(workW, workH * CARD_RATIO);
  // 再夹一次：workH 太小时 maxW/ratio 会小于 workH，两者必须同时满足
  return { maxW, maxH: Math.min(workH, maxW / CARD_RATIO) };
};

const readScreen = async (): Promise<ScreenBox | null> => {
  if (!isTauri) {
    const { maxW, maxH } = limitsOf(window.innerWidth, window.innerHeight);
    return {
      maxW,
      maxH,
      workW: window.innerWidth,
      workH: window.innerHeight,
      left: 0,
      top: 0,
      scale: 1,
    };
  }
  const { currentMonitor } = await import("@tauri-apps/api/window");
  const monitor = await currentMonitor();
  if (!monitor) return null;
  const scale = monitor.scaleFactor || 1;
  const workW = monitor.workArea.size.width / scale;
  const workH = monitor.workArea.size.height / scale;
  return {
    ...limitsOf(workW, workH),
    workW,
    workH,
    left: monitor.workArea.position.x,
    top: monitor.workArea.position.y,
    scale,
  };
};

/** fit 的上限由屏幕推出来：屏幕装得下多宽，界面就能放多大（不再是写死的 2 倍） */
const fitMax = (): number => (screenBox ? screenBox.maxW / BASE_W : PREVIEW_FIT_MAX);

/**
 * fit = 界面相对设计稿的倍数。
 *
 * 取「宽/340」和「高/210」里**较大**的那个：拉右边就按宽度放大、拉下边就按
 * 高度放大、两条边一起拉就一起长。用 min() 的话，窗口比设计稿更宽时拖右边
 * 边框什么都不会变（被高度卡住），手感像坏了。
 * 放大过头导致内容放不下时，再由 measureScaleLimit 把字号收回来。
 *
 * **只喂卡片尺寸**（不含面板占位）：面板展开时窗口会加宽，如果拿整窗宽度算
 * fit，展开/收起各算一次、两次的宽度基准还不一样，误差会累积 —— 表现就是
 * 「反复开关设置后时间越来越大」。浏览器预览没有真实加宽，只能从宽度里扣。
 */
const computeFit = (cardW: number, cardH: number): number => {
  let value = Math.max(cardW / BASE_W, cardH / BASE_H);
  if (!isTauri && isPanelOpen()) {
    for (let i = 0; i < 3; i += 1) {
      value = Math.max((cardW - (PANEL_W + GAP) * value) / BASE_W, cardH / BASE_H);
    }
  }
  return clamp(value, FIT_MIN, fitMax());
};

let fit = 1;

/**
 * 卡片本身（不含面板那一段）的窗口尺寸，CSS 像素。
 * 面板展开期间窗口尺寸变了，但它不代表卡片尺寸，所以单独记着；
 * 收起时按这个值精确还原，不再「加上再加回」地算，避免逐次漂移。
 */
let cardSize = { w: BASE_W, h: BASE_H };

/** 把 fit 写到根节点上，字号也跟着重算 */
const applyFit = (next: number): void => {
  fit = next;
  document.documentElement.style.setProperty("--fit", String(fit));
  // 竖排/覆盖时的面板缩放（封顶 1.6），CSS 里面板的 --u 直接用这个值
  document.documentElement.style.setProperty("--ps", String(panelScale()));
  applyScale();
};

/**
 * 能放大到多大，由「当前内容实际占多宽」反推，而不是写死一个百分比：
 * 12 小时制多了 AM/PM、关掉秒后宽度变窄，上限都不一样。
 * 返回值是「用户单位」的上限（不含 fit），滑块拿它当最大值。
 */
const measureScaleLimit = (): number => {
  const style = getComputedStyle(clockEl);
  const padX = parseFloat(style.paddingLeft) || 16;
  const padY = parseFloat(style.paddingTop) || 12;
  const availableW = clockEl.clientWidth - padX * 2;
  const availableH = clockEl.clientHeight - padY * 2;
  const timeRect = timeEl.getBoundingClientRect();
  const metaRect = metaEl.getBoundingClientRect();
  // 天气行显示时要一起算进来，否则放大到上限会顶出卡片
  const wxRect = wxEl.classList.contains("show") ? wxEl.getBoundingClientRect() : null;
  const contentW = Math.max(timeRect.width, metaRect.width, wxRect?.width ?? 0);
  let contentH = timeRect.height + 6 * fit + metaRect.height;
  if (wxRect) contentH += wxRect.height + 6 * fit;

  if (availableW <= 0 || availableH <= 0 || contentW <= 0 || contentH <= 0) {
    return SCALE_RANGE[1];
  }

  // 内容是在「当前实际字号」下量的，所以先算出还能再放大多少倍，再按 fit 折算
  const effective = parseFloat(document.documentElement.style.getPropertyValue("--scale")) || 1;
  const ratio = Math.min(availableW / contentW, availableH / contentH);
  const limit = (effective * ratio) / fit;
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
    if (Math.abs(limit - scaleLimit) > 0.005) {
      scaleLimit = limit;
      applyScale();
      syncPanel();
    }
  });
};

/** 字号 = 用户缩放 × fit；用户设得比当前窗口装得下的更多时，只按渲染上限收，不改设置 */
const applyScale = (): void => {
  const userScale = clamp(settings.scale, SCALE_RANGE[0], scaleLimit);
  document.documentElement.style.setProperty("--scale", String(userScale * fit));
};

/** 窗口尺寸变了：重算 fit，再重新量一遍内容能放多大 */
let syncFitFrame = 0;
const syncFit = (): void => {
  if (syncFitFrame) return;
  syncFitFrame = requestAnimationFrame(() => {
    syncFitFrame = 0;
    void (async () => {
      // 面板展开时窗口里有一段是面板，不能拿它当卡片尺寸，否则 fit 会跟着变
      const expanded = isTauri && isPanelOpen();
      const size = expanded ? cardSize : await currentWindowSize();
      if (!expanded) cardSize = { w: size.w, h: size.h };
      const next = computeFit(size.w, size.h);
      if (Math.abs(next - fit) < 0.002) {
        scheduleFit();
        return;
      }
      // 旧上限是按旧 fit 量的，先放开再用新 fit 重算，否则会被收错的字号闪一下
      scaleLimit = SCALE_RANGE[1];
      applyFit(next);
      scheduleFit();
    })();
  });
};

/** 面板提示区只放一行，穿透待生效优先，其次才是天气状态 */
const weatherNote = (): string => {
  if (!settings.weather) return "";
  const now = weatherState.now;
  if (weatherState.status === "error") return "天气获取失败，检查网络";
  if (!settings.city) return "未选择城市，点右侧按钮搜索";
  if (weatherState.status === "loading" && !now) return "天气加载中…";
  if (now && Date.now() - now.at > STALE_MS) return `天气为 ${timeAgo(now.at)}的数据`;
  return "";
};

/** 检查更新的状态由 update.ts 推过来，面板只负责照着渲染 */
let updateView: UpdateView = {
  phase: "idle",
  label: "更新",
  note: "",
  hot: false,
  portable: false,
};

/** 面板提示区只放一行，穿透待生效优先，其次是更新状态，最后才是天气 */
const panelNote = (): string => {
  if (updateView.note) return updateView.note;
  return weatherNote();
};

const syncPanel = (): void => {
  panel.sync(
    settings,
    scaleLimit,
    isPanelOpen() && settings.clickThrough,
    panelNote(),
    updateView,
  );
};

/** 天气只在城市/开关变化时重新拉，apply() 每次改设置都会走到这里，靠内部判重 */
const syncWeather = (): void => {
  weather.update(settings.city, settings.weather);
};

/**
 * 拖动窗口靠的是原生 `data-tauri-drag-region`，这个标记由 WRY 直接处理，
 * JS 拦不住。所以锁定时只能把标记摘掉 —— 摘了之后按在卡片上就什么都不发生。
 */
const dragRegions = [clockEl, timeEl, metaEl, wxEl];
const syncDragRegions = (locked: boolean): void => {
  for (const element of dragRegions) {
    if (locked) element.removeAttribute("data-tauri-drag-region");
    else element.setAttribute("data-tauri-drag-region", "");
  }
};

const apply = (): void => {
  document.body.dataset.theme = settings.theme;
  document.body.classList.toggle("locked", settings.locked);
  document.documentElement.style.setProperty("--alpha", String(settings.opacity));
  document.documentElement.style.setProperty("--fit", String(fit));
  applyScale();
  syncDragRegions(settings.locked);
  lockBtn.title = settings.locked ? "已锁定 · 点击解锁" : "锁定（不可拖动 / 不可操作）";
  lockBtn.setAttribute("aria-label", settings.locked ? "解锁" : "锁定");
  syncWeather();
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

/**
 * 锁定时把系统级缩放也关掉：光藏手柄不够保险 —— 透明窗口的四边在
 * 系统看来仍然是缩放边框，鼠标贴到边缘还是能拉。锁上 WS_THICKFRAME
 * 才是真的「拉不动」。
 */
let appliedResizable: boolean | null = null;
const syncResizable = (): void => {
  if (!isTauri) return;
  const wanted = !settings.locked;
  if (appliedResizable === wanted) return;
  appliedResizable = wanted;
  void import("@tauri-apps/api/window").then(({ getCurrentWindow }) => {
    void getCurrentWindow().setResizable(wanted);
  });
};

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
  syncResizable();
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
  // 锁定和穿透互斥：窗口一旦穿透，那枚唯一能解锁的小锁就点不到了
  if (settings.locked && settings.clickThrough) {
    settings = normalize({ ...settings, clickThrough: false });
  }
  apply();
  persist();
  render(new Date());
  // 锁定之后面板既点不动也不该留着（它是可交互区域）
  if (settings.locked && isPanelOpen()) void setPanelOpen(false);
};

const isPanelOpen = (): boolean => document.body.classList.contains("panel-open");

/** 展开时为了放下面板而整体平移的物理像素，收起时要按这个值挪回去 */
let mirrorShift = { x: 0, y: 0 };

/** 面板展开/收起的中途不要重算屏幕：那一刻窗口是「卡片 + 面板」的混合态 */
let panelBusy = false;

/** 竖排/覆盖时的面板缩放：封顶 1.6，免得满宽时面板被放大到一屏高 */
function panelScale(): number {
  return Math.min(fit, PANEL_SCALE_MAX);
}

/** 面板展开时窗口里多出来的一段（宽或高），落盘要扣掉，否则下次启动会多出一块 */
const setPanelReserve = async (w: number, h: number): Promise<void> => {
  if (!isTauri) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("set_panel_reserve", { w, h });
};

type PanelMode = "side" | "down" | "up" | "overlay";

/**
 * 面板放哪：
 * 1. `side` 右侧并排 —— 放得下就用它，手感和历史行为一致，靠右边缘时镜像到左侧；
 * 2. `down` / `up` 上下展开 —— 并排放不下时竖向找空间：先试下方（窗口不用挪），
 *    下方会出屏再试上方（窗口整体上移同样距离）；
 * 3. `overlay` 覆盖 —— 卡片已经顶满上下限，窗口不再动，面板绝对定位盖在右上角。
 *
 * 判定只喂**卡片尺寸**（不含面板），沿用「反复开关设置后时间越来越大」的修法。
 */
const pickPanelMode = async (cardW: number, cardH: number): Promise<PanelMode> => {
  const box = screenBox;
  if (!box) return "side";
  if (cardW + (PANEL_W + GAP) * fit <= box.maxW + 1) return "side";

  const need = (PANEL_H + GAP) * panelScale();
  if (cardH + need <= box.maxH + 1) return "down";
  if (!isTauri) return "overlay";

  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  const position = await getCurrentWindow().outerPosition();
  // 往上弹要求窗口顶边还能再抬 need 个物理像素，抬出工作区就只能在卡片上覆盖
  if (position.y - need * box.scale >= box.top - 1) return "up";
  return "overlay";
};

/**
 * 设置面板默认并排在时钟旁边：窗口整体加宽，时钟位置和尺寸都不变，
 * 这样调任何参数都能实时看到效果，不用反复开关面板。
 * 卡片已经拉得很宽时并排会出屏，于是退化成上下展开，再不行就覆盖在卡片上。
 */
const setPanelOpen = async (open: boolean): Promise<void> => {
  if (isPanelOpen() === open) return;
  // 锁定态下面板虽然是可见的，但整块不接收指针，开着只会误导
  if (open && settings.locked) return;

  // 先量一次当前窗口：窗口可以被用户拉大拉小，尺寸不能再写死
  const size = await currentWindowSize();
  document.body.classList.toggle("panel-open", open);

  // 打开设置时先临时解除穿透，否则面板根本点不动；
  // 关闭时再按用户的选择重新生效（这也就是「穿透必须保存后才生效」）
  setClickThroughNative(open ? false : settings.clickThrough);
  syncPanel();

  if (!isTauri) {
    // 预览没有真窗口可加宽，只把形态写进 dataset，方便核对 CSS
    if (open) document.body.dataset.panel = await pickPanelMode(size.w, size.h);
    else delete document.body.dataset.panel;
    syncFit();
    return;
  }

  panelBusy = true;
  try {
    const [{ getCurrentWindow, currentMonitor }, { LogicalSize, PhysicalPosition }] =
      await Promise.all([
        import("@tauri-apps/api/window"),
        import("@tauri-apps/api/dpi"),
      ]);
    const win = getCurrentWindow();

    if (!open) {
      // 先清掉预留，再缩窗口：缩的那一下触发的 Resized 就会把正确尺寸落盘
      await setPanelReserve(0, 0);
      document.body.classList.remove("panel-left");
      delete document.body.dataset.panel;
      // 精确还原到展开前记下的卡片尺寸。以前是「当前尺寸 - 面板」现算，
      // 而展开/收起两次用的 fit 不是同一个，差值就留在窗口上，反复开关越关越大。
      await win.setSize(new LogicalSize(cardSize.w, cardSize.h));
      if (mirrorShift.x || mirrorShift.y) {
        const position = await win.outerPosition();
        await win.setPosition(
          new PhysicalPosition(position.x + mirrorShift.x, position.y + mirrorShift.y),
        );
        mirrorShift = { x: 0, y: 0 };
      }
      return;
    }

    // 展开前的窗口就是卡片本身，记下来供收起时还原（也供 fit 计算使用）
    cardSize = { w: size.w, h: size.h };
    const mode = await pickPanelMode(cardSize.w, cardSize.h);
    document.body.dataset.panel = mode;
    // 三种形态都要先读当前位置，镜像/上移都基于它
    const [position, scale] = await Promise.all([win.outerPosition(), win.scaleFactor()]);
    mirrorShift = { x: 0, y: 0 };

    // 上限已经是这块屏的极限，覆盖模式干脆不动窗口
    if (mode === "overlay") {
      await setPanelReserve(0, 0);
      return;
    }

    if (mode === "side") {
      // 面板和间距都是按 fit 缩放的，加宽量同样是 (258 + 8) * fit
      const sideOffset = (PANEL_W + GAP) * fit;
      const wide = cardSize.w + sideOffset;
      const monitor = await currentMonitor();
      const overflowRight = monitor
        ? position.x + Math.round(wide * scale) > monitor.position.x + monitor.size.width
        : false;

      // 先登记「这段宽度是面板的」，再加宽窗口，否则中间的 Resized 会把宽窗口存下来
      await setPanelReserve(Math.round(sideOffset * scale), 0);
      await win.setSize(new LogicalSize(wide, cardSize.h));

      if (overflowRight && monitor) {
        // 面板放左边：整行反向排布，窗口整体左移，时钟位置不动
        document.body.classList.add("panel-left");
        const shift = Math.round(sideOffset * scale);
        const targetX = Math.max(monitor.position.x, position.x - shift);
        mirrorShift = { x: position.x - targetX, y: 0 };
        await win.setPosition(new PhysicalPosition(targetX, position.y));
      }
      return;
    }

    // down / up：窗口只长高，宽度仍是卡片宽度，面板右对齐（与齿轮同侧）
    const extra = (PANEL_H + GAP) * panelScale();
    await setPanelReserve(0, Math.round(extra * scale));
    await win.setSize(new LogicalSize(cardSize.w, cardSize.h + extra));
    if (mode === "up") {
      const shift = Math.round(extra * scale);
      mirrorShift = { x: 0, y: shift };
      await win.setPosition(new PhysicalPosition(position.x, position.y - shift));
    }
  } catch (error) {
    console.error("调整窗口尺寸失败", error);
    // 尺寸没改成，预留就得撤掉，否则落盘的是「卡片 - 面板」
    void setPanelReserve(0, 0);
  } finally {
    panelBusy = false;
    // 展开/收起后卡片尺寸不变，fit 理论上不变；重新量一遍兜底
    syncFit();
  }
};

/**
 * 按窗口所在的屏幕收紧上限，并把已经超限的窗口拉回来。
 *
 * `setMaxSize` 不会回头缩小已有窗口，所以必须显式 setSize —— 否则从大屏
 * 拖到小屏会留下一半在屏外、还拖不动的窗口。上限相同（同一块屏、没改缩放）
 * 时直接返回，避免 Moved 事件每秒几十次都跑一遍。
 */
const applyScreen = async (): Promise<void> => {
  if (panelBusy) return;
  const box = await readScreen();
  if (!box) return;
  const same =
    !!screenBox &&
    Math.abs(screenBox.maxW - box.maxW) < 1 &&
    Math.abs(screenBox.maxH - box.maxH) < 1 &&
    screenBox.left === box.left &&
    screenBox.top === box.top;
  screenBox = box;
  if (same) return;

  if (isTauri) {
    const [{ getCurrentWindow }, { LogicalSize }] = await Promise.all([
      import("@tauri-apps/api/window"),
      import("@tauri-apps/api/dpi"),
    ]);
    const win = getCurrentWindow();
    await win.setMaxSize(new LogicalSize(Math.round(box.maxW), Math.round(box.maxH)));

    // 面板开着时形态可能变（并排 → 上下 → 覆盖），收起再按新上限重开
    if (isPanelOpen()) {
      await setPanelOpen(false);
      await setPanelOpen(true);
      return;
    }

    const size = await currentWindowSize();
    const w = Math.min(size.w, box.maxW);
    const h = Math.min(size.h, box.maxH);
    if (size.w - w > 1 || size.h - h > 1) {
      await win.setSize(new LogicalSize(Math.round(w), Math.round(h)));
    }
  }
  syncFit();
};

/** 移动/改缩放会连续触发，等手停下来再算一次屏幕 */
let screenTimer = 0;
const scheduleScreen = (): void => {
  window.clearTimeout(screenTimer);
  screenTimer = window.setTimeout(() => void applyScreen(), 200);
};

const panel = createPanel(
  panelRoot,
  update,
  () => void setPanelOpen(false),
  () => void setPanelOpen(false),
  { searchCity, onUpdate: () => void updateAct() },
);

// ---------- 边框拉伸 ----------

const RESIZE_EDGES = [
  "North",
  "South",
  "West",
  "East",
  "NorthWest",
  "NorthEast",
  "SouthWest",
  "SouthEast",
] as const;

/**
 * 窗口是无边框的（decorations: false），没有系统边框可拖，所以自己铺一圈
 * 透明热区，按下就交给系统做真正的窗口缩放 —— 拖起来的手感和系统窗口一致，
 * 缩放过程中浏览器会连续收到 Resized，内容靠 syncFit 跟着等比变大。
 */
const buildGrips = (): void => {
  const layer = document.createElement("div");
  layer.className = "grips";
  for (const edge of RESIZE_EDGES) {
    const grip = document.createElement("div");
    grip.className = "grip";
    grip.dataset.edge = edge;
    grip.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      if (!isTauri || settings.locked || settings.clickThrough || isPanelOpen()) return;
      event.preventDefault();
      void import("@tauri-apps/api/window").then(({ getCurrentWindow }) => {
        void getCurrentWindow().startResizeDragging(edge);
      });
    });
    layer.appendChild(grip);
  }
  widget.appendChild(layer);
};

buildGrips();

apply();
syncFit();
// 历史数据里可能同时存了锁定和穿透：穿透会让那枚小锁点不到，先清掉
if (settings.locked && settings.clickThrough) {
  settings = normalize({ ...settings, clickThrough: false });
  saveSettings(settings);
}
// 穿透只在面板关闭时生效，但上次退出前保存的状态要在启动时补上
if (settings.clickThrough) setClickThroughNative(true);
startTicker(render);

// 启动 8 秒后再查（别和首屏、天气请求抢带宽），之后每 6 小时复查
if (isTauri) {
  void startUpdater((next) => {
    updateView = next;
    syncPanel();
  });
}

// 天气开着但从没选过城市：用 IP 猜一次填进去（失败就静默，等用户自己搜）
if (settings.weather && !settings.city) {
  void guessCity().then((city) => {
    if (!city || settings.city || !settings.weather) return;
    update({ city });
  });
}

// 尺寸变化要重新折算 fit；位置/系统缩放变化还要重算「这块屏允许多大」
if (isTauri) {
  void import("@tauri-apps/api/window").then(({ getCurrentWindow }) => {
    const win = getCurrentWindow();
    void win.onResized(() => syncFit());
    // 跨屏拖动、换显示器、系统改缩放都会改上限；两种事件够用，插拔显示器也会触发 Moved
    void win.onMoved(() => scheduleScreen());
    void win.onScaleChanged(() => scheduleScreen());
  });
} else {
  window.addEventListener("resize", () => {
    void applyScreen().then(syncFit);
  });
}

// 启动时先按当前屏幕算一次上限并回夹：Rust 侧恢复尺寸时还不知道屏幕上限，
// 换过显示器/改过缩放的旧存档可能已经超限
void applyScreen();

gear.addEventListener("click", (event) => {
  event.stopPropagation();
  if (settings.locked) return;
  void setPanelOpen(!isPanelOpen());
});

lockBtn.addEventListener("click", (event) => {
  event.stopPropagation();
  update({ locked: !settings.locked });
});

document.addEventListener("keydown", (event) => {
  if (settings.locked) return;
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
    if (settings.locked) return;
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
  if (!isTauri || settings.locked) return;
  void import("@tauri-apps/api/core").then(({ invoke }) => {
    void invoke("show_context_menu");
  });
});

// 托盘「设置…」菜单通过事件唤起面板，跨进程只传一个信号，不传状态
if (isTauri) {
  void import("@tauri-apps/api/event").then(({ listen }) => {
    void listen("clock:open-settings", () => {
      // 托盘是锁定态的外部出口：万一小锁点不到（窗口被藏起来、或误开了穿透），
      // 从这里还能回来。锁只防误操作，不防主人
      if (settings.locked) update({ locked: false });
      void setPanelOpen(true);
    });
    // 托盘或快捷键改了窗口状态后回传，保证界面和真实层级一致。
    // 字段名走 camelCase，缺字段时保留当前值，避免 undefined 把状态打回默认
    void listen<{ onTop?: boolean; clickThrough?: boolean }>("clock:window-mode", (event) => {
      const onTop = event.payload.onTop ?? (settings.pin === "top");
      // 锁定时不允许穿透：窗口一旦穿透，那枚唯一能解锁的小锁就点不到了
      const clickThrough = settings.locked ? false : (event.payload.clickThrough ?? settings.clickThrough);
      lastPin = onTop ? "top" : "desktop";
      appliedThrough = clickThrough;
      settings = normalize({ ...settings, pin: lastPin, clickThrough });
      apply();
      persist();
      if (event.payload.clickThrough === true && !clickThrough) {
        // 后端已经真的开了穿透，把它关回去（appliedThrough 先清空才会重发命令）
        appliedThrough = null;
        setClickThroughNative(false);
      }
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
  // 锁定态没有别的入口，预览要核对样式只能靠这个参数
  if (params.has("locked")) {
    settings = normalize({ ...settings, locked: true });
    touched = true;
  }
  if (touched) {
    apply();
    render(new Date());
  }
  if (params.has("panel")) {
    document.body.classList.add("panel-open");
    // 面板占位也要参与 fit 折算，否则预览里的比例不对
    syncFit();
  }
}

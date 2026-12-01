export type ThemeId = "graphite" | "paper" | "ghost";
/** top = 始终置顶；desktop = 贴到桌面，会被其他窗口覆盖 */
export type PinMode = "top" | "desktop";

/** 手动选定的城市；经纬度给天气接口，name 只用来显示 */
export interface City {
  name: string;
  /** 省 / 州，用来区分同名城市（如「浙江省 杭州市」） */
  admin1?: string;
  lat: number;
  lon: number;
}

export interface Settings {
  theme: ThemeId;
  /** 12 小时制，关掉就是 24 小时制 */
  hour12: boolean;
  showSeconds: boolean;
  /** 数字翻页动画；关掉就是直接跳字（低配机 / 喜欢安静的人） */
  animate: boolean;
  /** 0.3 - 1，控制卡片底色不透明度 */
  opacity: number;
  /** 0.7 - 2，实际可放大的上限由卡片尺寸和当前内容宽度决定 */
  scale: number;
  pin: PinMode;
  /** 开启后鼠标事件直接穿透到下层窗口，只能用快捷键或托盘关回来 */
  clickThrough: boolean;
  /** 开机自动启动（写入系统登录项） */
  autoStart: boolean;
  /**
   * 锁定：界面整体失去交互（不能拖动、不能点设置、不能缩放），
   * 只留左下角那枚小锁可以点回来。跟「穿透」的区别是穿透把鼠标交给
   * 下层窗口，锁定只是让这一层不响应。
   */
  locked: boolean;
  /** 卡片上显示天气（时间下方一行）；关掉整行不占位 */
  weather: boolean;
  /** 未设置时首次启动会用 IP 猜一次填进来 */
  city: City | null;
}

export const THEMES: ReadonlyArray<{ id: ThemeId; label: string; opacity: number }> = [
  { id: "graphite", label: "石墨", opacity: 0.72 },
  { id: "paper", label: "纸白", opacity: 0.94 },
  { id: "ghost", label: "无底", opacity: 0.72 },
];

export const OPACITY_RANGE = [0.3, 1] as const;
/** 缩放下限写死，上限由实际内容测量决定（见 main.ts 的 measureScaleLimit） */
export const SCALE_RANGE = [0.7, 2] as const;

export const DEFAULTS: Settings = {
  theme: "graphite",
  hour12: false,
  showSeconds: true,
  animate: true,
  opacity: 0.72,
  scale: 1,
  pin: "top",
  clickThrough: false,
  autoStart: false,
  locked: false,
  weather: true,
  city: null,
};

const STORAGE_KEY = "clock:settings:v1";

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** 城市来自 localStorage / 搜索接口，字段不可信，越界或缺失一律当作没设 */
function normalizeCity(input: unknown): City | null {
  if (!input || typeof input !== "object") return null;
  const raw = input as Partial<City>;
  const lat = Number(raw.lat);
  const lon = Number(raw.lon);
  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  if (!name || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  return { name, admin1: typeof raw.admin1 === "string" && raw.admin1 ? raw.admin1 : undefined, lat, lon };
}

/** 把任意来源（旧版本、手改的 localStorage、URL 参数）的数据归一成合法设置 */
export function normalize(input: Partial<Settings> | null | undefined): Settings {
  const raw = input ?? {};
  const theme = THEMES.some((t) => t.id === raw.theme) ? (raw.theme as ThemeId) : DEFAULTS.theme;
  const pin: PinMode = raw.pin === "desktop" ? "desktop" : DEFAULTS.pin;
  return {
    theme,
    hour12: typeof raw.hour12 === "boolean" ? raw.hour12 : DEFAULTS.hour12,
    showSeconds: typeof raw.showSeconds === "boolean" ? raw.showSeconds : DEFAULTS.showSeconds,
    animate: typeof raw.animate === "boolean" ? raw.animate : DEFAULTS.animate,
    opacity: typeof raw.opacity === "number" ? clamp(raw.opacity, ...OPACITY_RANGE) : DEFAULTS.opacity,
    scale: typeof raw.scale === "number" ? clamp(raw.scale, ...SCALE_RANGE) : DEFAULTS.scale,
    pin,
    clickThrough: typeof raw.clickThrough === "boolean" ? raw.clickThrough : DEFAULTS.clickThrough,
    autoStart: typeof raw.autoStart === "boolean" ? raw.autoStart : DEFAULTS.autoStart,
    locked: typeof raw.locked === "boolean" ? raw.locked : DEFAULTS.locked,
    weather: typeof raw.weather === "boolean" ? raw.weather : DEFAULTS.weather,
    city: normalizeCity(raw.city),
  };
}

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULTS };
    return normalize(JSON.parse(raw) as Partial<Settings>);
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings(settings: Settings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // 隐私模式下 localStorage 可能不可写，静默降级为「本次有效」
  }
}

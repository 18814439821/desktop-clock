/**
 * 天气数据层：Open-Meteo 取数 + 中文城市搜索 + IP 预填 + 定时/退避 + 本地缓存。
 *
 * 为什么不用 Rust 侧请求：安装包只有 3.5 MB，reqwest 一进来就是几百 KB；
 * 前端 fetch 唯一的代价是 CSP 要放行 connect-src（见 tauri.conf.json）。
 */

import type { City } from "./settings";

export type WeatherIcon = "sun" | "moon" | "partly" | "cloud" | "fog" | "rain" | "snow" | "thunder";

export interface WeatherNow {
  /** WMO 天气码 */
  code: number;
  /** 白天/夜间，用来决定画太阳还是月亮 */
  isDay: boolean;
  temp: number;
  feels: number;
  /** 当日最低 / 最高 */
  tmin: number;
  tmax: number;
  /** 拉取成功的时间戳（ms） */
  at: number;
}

export interface WeatherState {
  status: "off" | "loading" | "ok" | "error";
  now?: WeatherNow;
  place?: string;
  error?: string;
}

const FORECAST = "https://api.open-meteo.com/v1/forecast";
const GEOCODE = "https://geocoding-api.open-meteo.com/v1/search";
const IPAPI = "https://ipapi.co/json/";
const CACHE_KEY = "clock:weather:v1";

/** 正常刷新间隔 */
const BASE_MS = 10 * 60_000;
/** 连续失败后的重试间隔：1 分钟 → 5 分钟 → 15 分钟封顶 */
const RETRY_MS = [60_000, 5 * 60_000, 15 * 60_000];
/** 超过这个时长没刷到新数据就当「旧值」，界面上淡化 */
export const STALE_MS = 30 * 60_000;

const timeout = (ms: number): AbortSignal => {
  const controller = new AbortController();
  setTimeout(() => controller.abort(), ms);
  return controller.signal;
};

const getJson = async <T>(url: string, ms = 8000): Promise<T> => {
  const response = await fetch(url, { signal: timeout(ms) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return (await response.json()) as T;
};

const round = (value: unknown): number => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.round(number) : NaN;
};

// ---------- WMO 天气码 ----------

export const describe = (code: number, isDay: boolean): { label: string; icon: WeatherIcon } => {
  if (code === 0) return { label: "晴", icon: isDay ? "sun" : "moon" };
  if (code === 1) return { label: "少云", icon: isDay ? "partly" : "moon" };
  if (code === 2) return { label: "多云", icon: "partly" };
  if (code === 3) return { label: "阴", icon: "cloud" };
  if (code === 45 || code === 48) return { label: "雾", icon: "fog" };
  if (code >= 51 && code <= 57) return { label: "毛毛雨", icon: "rain" };
  if (code >= 61 && code <= 65) {
    const label = code === 61 ? "小雨" : code === 63 ? "中雨" : "大雨";
    return { label, icon: "rain" };
  }
  if (code === 66 || code === 67) return { label: "冻雨", icon: "rain" };
  if (code >= 71 && code <= 77) {
    const label = code === 71 ? "小雪" : code === 73 ? "中雪" : "大雪";
    return { label, icon: "snow" };
  }
  if (code >= 80 && code <= 82) return { label: "阵雨", icon: "rain" };
  if (code === 85 || code === 86) return { label: "阵雪", icon: "snow" };
  if (code >= 95) return { label: "雷阵雨", icon: "thunder" };
  return { label: "未知", icon: "cloud" };
};

/** 16×16 线性图标，颜色全走 currentColor，主题换色不用改这里 */
export const ICONS: Record<WeatherIcon, string> = {
  sun: `<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="3.1" fill="currentColor"/><g stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M12.6 3.4l-1.1 1.1M4.5 11.5l-1.1 1.1"/></g></svg>`,
  moon: `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M11.6 9.9A5.2 5.2 0 0 1 6.1 4.4a5.4 5.4 0 1 0 5.5 5.5z" fill="currentColor"/></svg>`,
  partly: `<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="6" cy="5.6" r="2.3" fill="currentColor"/><g stroke="currentColor" stroke-width="1.1" stroke-linecap="round"><path d="M6 1.6v1.1M2 5.6h1.1M3.2 2.8l.8.8M8.8 2.8l-.8.8"/></g><path d="M5.6 13.2h5.1a2.4 2.4 0 0 0 .2-4.8 3.2 3.2 0 0 0-6.1.6 2.1 2.1 0 0 0 .8 4.2z" fill="currentColor" opacity="0.55"/></svg>`,
  cloud: `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 12.8h7a2.7 2.7 0 0 0 .2-5.4 3.6 3.6 0 0 0-6.9.7 2.4 2.4 0 0 0-.3 4.7z" fill="currentColor"/></svg>`,
  fog: `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.8 9.9h6.4a2.4 2.4 0 0 0 .2-4.8 3.3 3.3 0 0 0-6.3.6 2.2 2.2 0 0 0-.3 4.2z" fill="currentColor" opacity="0.6"/><g stroke="currentColor" stroke-width="1.2" stroke-linecap="round"><path d="M3.4 12.2h9.2M5 14.1h6"/></g></svg>`,
  rain: `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 9.6h7a2.5 2.5 0 0 0 .2-5 3.4 3.4 0 0 0-6.5.6 2.3 2.3 0 0 0-.7 4.4z" fill="currentColor"/><g stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><path d="M5.6 11.6l-.9 2.2M8.4 11.6l-.9 2.2M11.2 11.6l-.9 2.2"/></g></svg>`,
  snow: `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 9.6h7a2.5 2.5 0 0 0 .2-5 3.4 3.4 0 0 0-6.5.6 2.3 2.3 0 0 0-.7 4.4z" fill="currentColor"/><g fill="currentColor"><circle cx="5.4" cy="12.2" r="0.9"/><circle cx="8.2" cy="13.4" r="0.9"/><circle cx="11" cy="12.2" r="0.9"/></g></svg>`,
  thunder: `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 9.2h7a2.5 2.5 0 0 0 .2-5 3.4 3.4 0 0 0-6.5.6 2.3 2.3 0 0 0-.7 4.4z" fill="currentColor"/><path d="M8.9 9.8L6.6 13h1.8l-.8 2.2 2.9-3.6H8.6l.9-1.8z" fill="currentColor"/></svg>`,
};

// ---------- 网络 ----------

interface ForecastResponse {
  current?: {
    temperature_2m?: number;
    apparent_temperature?: number;
    weather_code?: number;
    is_day?: number;
  };
  daily?: { temperature_2m_max?: number[]; temperature_2m_min?: number[] };
}

const fetchNow = async (city: City): Promise<WeatherNow> => {
  const url =
    `${FORECAST}?latitude=${city.lat}&longitude=${city.lon}` +
    `&current=temperature_2m,apparent_temperature,weather_code,is_day` +
    `&daily=temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=1`;
  const data = await getJson<ForecastResponse>(url);
  const current = data.current ?? {};
  const temp = round(current.temperature_2m);
  if (!Number.isFinite(temp)) throw new Error("温度字段缺失");
  return {
    code: Number(current.weather_code ?? 0) || 0,
    isDay: current.is_day !== 0,
    temp,
    feels: Number.isFinite(round(current.apparent_temperature)) ? round(current.apparent_temperature) : temp,
    tmin: round(data.daily?.temperature_2m_min?.[0]),
    tmax: round(data.daily?.temperature_2m_max?.[0]),
    at: Date.now(),
  };
};

interface GeocodeResponse {
  results?: Array<{
    name?: string;
    admin1?: string;
    country?: string;
    latitude?: number;
    longitude?: number;
  }>;
}

/** 中文城市搜索，给设置面板的输入框用 */
export const searchCity = async (query: string): Promise<City[]> => {
  const keyword = query.trim();
  if (keyword.length === 0) return [];
  const url = `${GEOCODE}?name=${encodeURIComponent(keyword)}&count=6&language=zh&format=json`;
  const data = await getJson<GeocodeResponse>(url);
  return (data.results ?? [])
    .filter((item) => typeof item.latitude === "number" && typeof item.longitude === "number")
    .map((item) => ({
      name: item.name ?? keyword,
      admin1: item.admin1 ?? item.country ?? undefined,
      lat: item.latitude as number,
      lon: item.longitude as number,
    }));
};

interface IpResponse {
  city?: string;
  region?: string;
  latitude?: number;
  longitude?: number;
  /** ipinfo.io 用 "lat,lon" 一个字符串 */
  loc?: string;
  success?: boolean;
}

const toCoords = (value: unknown): number => {
  const number = Number(value);
  return Number.isFinite(number) ? number : NaN;
};

/**
 * 只在「从没设过城市」时用一次。多个免费接口依次试：
 * 2026-12-01 实测 ipapi.co 在国内直连失败（TypeError: Failed to fetch），
 * ipwho.is / ipinfo.io 都通，所以把 ipapi 降为最后兜底。
 * 拿到英文城市名再反查一次中文；全失败返回 null，不打扰用户。
 */
export const guessCity = async (): Promise<City | null> => {
  const sources: Array<{ url: string; parse: (data: IpResponse) => City | null }> = [
    {
      url: "https://ipwho.is/",
      parse: (data) => {
        if (data.success === false) return null;
        return {
          name: (data.city ?? "").trim(),
          admin1: data.region,
          lat: toCoords(data.latitude),
          lon: toCoords(data.longitude),
        };
      },
    },
    {
      url: "https://ipinfo.io/json",
      parse: (data) => {
        const [lat, lon] = String(data.loc ?? "").split(",");
        return { name: (data.city ?? "").trim(), admin1: data.region, lat: toCoords(lat), lon: toCoords(lon) };
      },
    },
    {
      url: IPAPI,
      parse: (data) => ({
        name: (data.city ?? "").trim(),
        admin1: data.region,
        lat: toCoords(data.latitude),
        lon: toCoords(data.longitude),
      }),
    },
  ];

  for (const source of sources) {
    try {
      const data = await getJson<IpResponse>(source.url, 4000);
      const rough = source.parse(data);
      if (!rough || !Number.isFinite(rough.lat) || !Number.isFinite(rough.lon)) continue;
      if (rough.name) {
        try {
          const [first] = await searchCity(rough.name);
          if (first) return first;
        } catch {
          /* 反查失败就用 IP 给的原值 */
        }
      }
      return { ...rough, name: rough.name || "当前位置" };
    } catch {
      /* 换下一个源 */
    }
  }
  return null;
};

// ---------- 缓存 ----------

interface Cached {
  place: string;
  lat: number;
  lon: number;
  now: WeatherNow;
}

const readCache = (city: City): Cached | null => {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const cached = JSON.parse(raw) as Cached;
    // 城市换过就不认旧缓存，否则会拿上一个城市的天气冒充
    if (Math.abs(cached.lat - city.lat) > 0.02 || Math.abs(cached.lon - city.lon) > 0.02) return null;
    if (typeof cached.now?.temp !== "number") return null;
    return cached;
  } catch {
    return null;
  }
};

const writeCache = (place: string, city: City, now: WeatherNow): void => {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ place, lat: city.lat, lon: city.lon, now }));
  } catch {
    /* 隐私模式下写不了就算了，本次会话内仍然可用 */
  }
};

// ---------- 控制器 ----------

export interface WeatherHandle {
  /** 设置变化时调用：城市或开关变了就重新拉 */
  update(city: City | null, enabled: boolean): void;
  /** 面板里的手动刷新 */
  refresh(): void;
}

export interface WeatherOptions {
  report: (state: WeatherState) => void;
}

export const createWeather = (options: WeatherOptions): WeatherHandle => {
  let city: City | null = null;
  let enabled = false;
  let now: WeatherNow | null = null;
  let place = "";
  let fails = 0;
  let timer = 0;
  /** 每次请求带一个序号，回来时对不上就丢掉（切城市时最常见的竞态） */
  let token = 0;
  let lastError = "";

  const snapshot = (status: WeatherState["status"]): WeatherState => ({
    status,
    now: now ?? undefined,
    place: place || undefined,
    error: status === "error" ? lastError : undefined,
  });

  const stop = (): void => {
    if (timer) window.clearTimeout(timer);
    timer = 0;
  };

  const schedule = (ms: number): void => {
    stop();
    timer = window.setTimeout(() => void load(), ms);
  };

  const load = async (): Promise<void> => {
    stop();
    if (!enabled) {
      options.report({ status: "off" });
      return;
    }
    if (!city) {
      options.report({ status: "off" });
      return;
    }
    const mine = ++token;
    // 有缓存就先亮出来（loading 时不清空，避免每秒闪一下）
    options.report(snapshot(now ? "ok" : "loading"));
    try {
      const next = await fetchNow(city);
      if (mine !== token) return;
      now = next;
      place = city.name;
      fails = 0;
      lastError = "";
      writeCache(place, city, now);
      options.report(snapshot("ok"));
      schedule(BASE_MS);
    } catch (error) {
      if (mine !== token) return;
      fails += 1;
      lastError = error instanceof Error ? error.message : "网络错误";
      options.report(snapshot(now ? "ok" : "error"));
      schedule(RETRY_MS[Math.min(fails - 1, RETRY_MS.length - 1)]);
    }
  };

  const watch = (): void => {
    window.addEventListener("online", () => {
      if (enabled) void load();
    });
    document.addEventListener("visibilitychange", () => {
      if (!enabled || document.visibilityState !== "visible") return;
      // 休眠唤醒 / 长时间不可见之后回来，数据可能已经过期
      if (!now || Date.now() - now.at > BASE_MS) void load();
    });
  };

  watch();

  return {
    update(nextCity: City | null, nextEnabled: boolean): void {
      const cityChanged =
        !city !== !nextCity ||
        (city && nextCity && (Math.abs(city.lat - nextCity.lat) > 0.0001 || Math.abs(city.lon - nextCity.lon) > 0.0001));
      const enabledChanged = enabled !== nextEnabled;
      enabled = nextEnabled;
      city = nextCity;

      if (!enabled) {
        stop();
        token += 1; // 让在途请求作废
        now = null;
        place = "";
        options.report({ status: "off" });
        return;
      }
      if (!city) {
        stop();
        options.report({ status: "off" });
        return;
      }
      if (cityChanged) {
        // 换城市时立刻清掉旧数据，避免「北京的 11°」挂在新城市名下
        now = null;
        place = "";
        fails = 0;
        const cached = readCache(city);
        if (cached) {
          now = cached.now;
          place = cached.place;
          options.report(snapshot("ok"));
        }
      }
      if (cityChanged || enabledChanged) void load();
    },
    refresh(): void {
      if (enabled && city) void load();
    },
  };
};

/** 面板和卡片共用：把时间戳说成人话 */
export const timeAgo = (at: number): string => {
  const minutes = Math.max(0, Math.round((Date.now() - at) / 60_000));
  if (minutes < 1) return "刚刚";
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  return `${Math.round(hours / 24)} 天前`;
};

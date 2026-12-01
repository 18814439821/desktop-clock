import { DEFAULTS, SCALE_RANGE, THEMES, clamp, type City, type Settings } from "./settings";
import type { UpdateView } from "./update";

export interface PanelHandle {
  sync(
    settings: Settings,
    scaleLimit: number,
    pendingThrough: boolean,
    note: string,
    update: UpdateView,
  ): void;
}

export interface PanelOptions {
  /** 城市搜索由调用方注入，面板只管展示（避免 panel 依赖网络层） */
  searchCity: (query: string) => Promise<City[]>;
  /** 点版本号：检查更新 / 安装 / 打开下载页，分支在 update.ts 里 */
  onUpdate: () => void;
}

const chip = (act: string, value: string, label: string): string =>
  `<button type="button" class="chip" data-act="${act}" data-value="${value}">${label}</button>`;

const escapeHtml = (text: string): string =>
  text.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch] ?? ch);

/**
 * 设置面板直接叠在时钟卡片旁边，不额外开窗口 —— 窗口尺寸保持 340×210，
 * 免得在 M1 阶段就引入「改设置 → 改窗口大小 → 重排」的连锁问题。
 */
export function createPanel(
  root: HTMLElement,
  onChange: (patch: Partial<Settings>) => void,
  onClose: () => void,
  onSave: () => void,
  options: PanelOptions,
): PanelHandle {
  let state: Settings | null = null;

  root.innerHTML = `
    <header class="panel-head">
      <span>设置</span>
      <div class="head-right">
        <button type="button" class="version-btn" data-act="update" data-out="update" title="检查更新">更新</button>
        <button type="button" class="icon-btn" data-act="close" aria-label="关闭设置">&#10005;</button>
      </div>
    </header>
    <div class="row">
      <span class="label">主题</span>
      <div class="chips">${THEMES.map((t) => chip("theme", t.id, t.label)).join("")}</div>
    </div>
    <div class="row">
      <span class="label">格式</span>
      <div class="chips">
        ${chip("hour12", "false", "24 小时")}
        ${chip("hour12", "true", "12 小时")}
        ${chip("seconds", "toggle", "秒")}
        ${chip("animate", "toggle", "翻页")}
      </div>
    </div>
    <div class="row">
      <span class="label">窗口</span>
      <div class="chips">
        ${chip("pin", "top", "置顶")}
        ${chip("pin", "desktop", "贴桌面")}
        ${chip("through", "toggle", "穿透")}
        ${chip("autostart", "toggle", "自启")}
      </div>
    </div>
    <div class="row">
      <span class="label">天气</span>
      <div class="chips">${chip("weather", "toggle", "天气")}</div>
      <button type="button" class="chip city-btn" data-act="city-open" data-out="city">未设置</button>
    </div>
    <label class="row">
      <span class="label">透明</span>
      <input type="range" data-act="opacity" min="30" max="100" step="1" />
      <span class="value" data-out="opacity">72%</span>
    </label>
    <label class="row">
      <span class="label">缩放</span>
      <input type="range" data-act="scale" min="85" max="115" step="1" />
      <span class="value" data-out="scale">100%</span>
    </label>
    <div class="hints">
      <span class="note" data-out="pending"></span>
      <span>Ctrl+Alt+T 置顶 · Ctrl+Alt+L 穿透 · 滚轮缩放</span>
    </div>
    <div class="panel-actions">
      <button type="button" class="link-btn" data-act="reset">恢复默认</button>
      <button type="button" class="save-btn" data-act="save">保存并关闭</button>
    </div>

    <!-- 城市搜索盖在面板上，不额外开窗、也不把面板撑高 -->
    <div class="sheet" data-out="sheet" hidden>
      <div class="sheet-head">
        <button type="button" class="icon-btn" data-act="city-close" aria-label="返回">&#8592;</button>
        <span>选择城市</span>
      </div>
      <input
        class="city-input"
        type="text"
        data-act="city-query"
        placeholder="输入城市名，如 杭州"
        autocomplete="off"
        spellcheck="false"
      />
      <div class="sheet-list" data-out="cities"></div>
      <p class="sheet-note" data-out="city-state"></p>
    </div>
  `;

  root.addEventListener("click", (event) => {
    const target = (event.target as HTMLElement).closest<HTMLElement>("[data-act]");
    if (!target) return;
    const act = target.dataset.act;

    if (act === "close") {
      onClose();
      return;
    }
    if (act === "update") {
      options.onUpdate();
      return;
    }
    if (act === "save") {
      onSave();
      return;
    }
    if (act === "theme") {
      onChange({ theme: target.dataset.value as Settings["theme"] });
      return;
    }
    if (act === "hour12") {
      onChange({ hour12: target.dataset.value === "true" });
      return;
    }
    if (act === "seconds" && state) {
      onChange({ showSeconds: !state.showSeconds });
      return;
    }
    if (act === "animate" && state) {
      onChange({ animate: !state.animate });
      return;
    }
    if (act === "pin") {
      onChange({ pin: target.dataset.value === "desktop" ? "desktop" : "top" });
      return;
    }
    if (act === "through" && state) {
      onChange({ clickThrough: !state.clickThrough });
      return;
    }
    if (act === "autostart" && state) {
      onChange({ autoStart: !state.autoStart });
      return;
    }
    if (act === "weather" && state) {
      onChange({ weather: !state.weather });
      return;
    }
    if (act === "city-open") {
      openCity();
      return;
    }
    if (act === "city-close") {
      closeCity();
      return;
    }
    if (act === "city-pick") {
      const picked = results[Number(target.dataset.i)];
      if (picked) {
        // 选了城市基本就是想看天气，顺手把开关打开
        onChange({ city: picked, weather: true });
        closeCity();
      }
      return;
    }
    if (act === "reset") {
      onChange({ ...DEFAULTS });
    }
  });

  root.addEventListener("input", (event) => {
    const input = event.target as HTMLInputElement;
    if (input.dataset.act === "opacity") {
      onChange({ opacity: clamp(Number(input.value) / 100, 0.3, 1) });
    } else if (input.dataset.act === "scale") {
      onChange({ scale: clamp(Number(input.value) / 100, ...SCALE_RANGE) });
    } else if (input.dataset.act === "city-query") {
      // 每敲一个字都发请求会被限流，等 300ms 静默再搜
      window.clearTimeout(cityTimer);
      const value = input.value;
      cityTimer = window.setTimeout(() => void runSearch(value), 300);
    }
  });

  // ---------- 城市搜索浮层 ----------

  const sheet = root.querySelector<HTMLElement>('[data-out="sheet"]') as HTMLElement;
  const cityList = root.querySelector<HTMLElement>('[data-out="cities"]') as HTMLElement;
  const cityNote = root.querySelector<HTMLElement>('[data-out="city-state"]') as HTMLElement;
  const cityQuery = root.querySelector<HTMLInputElement>('[data-act="city-query"]') as HTMLInputElement;
  const cityBtn = root.querySelector<HTMLElement>('[data-out="city"]') as HTMLElement;

  let cityTimer = 0;
  /** 每次搜索一个序号，慢请求回来发现序号变了就丢掉（连续输入时最常见） */
  let cityToken = 0;
  let results: City[] = [];

  const openCity = (): void => {
    sheet.hidden = false;
    results = [];
    cityList.innerHTML = "";
    cityNote.textContent = "输入城市名后从列表里选一个";
    cityQuery.value = "";
    cityQuery.focus();
  };

  const closeCity = (): void => {
    sheet.hidden = true;
    cityToken += 1;
    window.clearTimeout(cityTimer);
  };

  const runSearch = async (query: string): Promise<void> => {
    const keyword = query.trim();
    const mine = ++cityToken;
    if (!keyword) {
      results = [];
      cityList.innerHTML = "";
      cityNote.textContent = "输入城市名后从列表里选一个";
      return;
    }
    cityNote.textContent = "搜索中…";
    try {
      const found = await options.searchCity(keyword);
      if (mine !== cityToken) return;
      results = found;
      cityList.innerHTML = found
        .map(
          (city, index) =>
            `<button type="button" class="city-item" data-act="city-pick" data-i="${index}">` +
            `<b>${escapeHtml(city.name)}</b><span>${escapeHtml(city.admin1 ?? "")}</span></button>`,
        )
        .join("");
      cityNote.textContent = found.length ? "" : "没找到，换个名字试试";
    } catch {
      if (mine !== cityToken) return;
      results = [];
      cityList.innerHTML = "";
      cityNote.textContent = "搜索失败，检查网络";
    }
  };

  const opacityInput = root.querySelector<HTMLInputElement>('[data-act="opacity"]') as HTMLInputElement;
  const scaleInput = root.querySelector<HTMLInputElement>('[data-act="scale"]') as HTMLInputElement;
  const opacityOut = root.querySelector<HTMLElement>('[data-out="opacity"]') as HTMLElement;
  const scaleOut = root.querySelector<HTMLElement>('[data-out="scale"]') as HTMLElement;
  const pendingOut = root.querySelector<HTMLElement>('[data-out="pending"]') as HTMLElement;
  const updateBtn = root.querySelector<HTMLElement>('[data-out="update"]') as HTMLElement;

  const sync = (
    settings: Settings,
    scaleLimit: number,
    pendingThrough: boolean,
    note: string,
    update: UpdateView,
  ): void => {
    state = settings;

    root.querySelectorAll<HTMLElement>('[data-act="theme"]').forEach((el) => {
      el.classList.toggle("active", el.dataset.value === settings.theme);
    });
    root.querySelectorAll<HTMLElement>('[data-act="hour12"]').forEach((el) => {
      el.classList.toggle("active", (el.dataset.value === "true") === settings.hour12);
    });
    root.querySelector<HTMLElement>('[data-act="seconds"]')?.classList.toggle("active", settings.showSeconds);
    root.querySelector<HTMLElement>('[data-act="animate"]')?.classList.toggle("active", settings.animate);
    root.querySelectorAll<HTMLElement>('[data-act="pin"]').forEach((el) => {
      el.classList.toggle("active", el.dataset.value === settings.pin);
    });
    root.querySelector<HTMLElement>('[data-act="through"]')?.classList.toggle("active", settings.clickThrough);
    root.querySelector<HTMLElement>('[data-act="autostart"]')?.classList.toggle("active", settings.autoStart);
    root.querySelector<HTMLElement>('[data-act="weather"]')?.classList.toggle("active", settings.weather);
    cityBtn.textContent = settings.city ? settings.city.name : "未设置";
    cityBtn.title = settings.city
      ? `${settings.city.admin1 ? `${settings.city.admin1} ` : ""}${settings.city.name} · 点击更换`
      : "选择城市";

    // 穿透不会立刻生效，这里明确告诉用户什么时候才生效；没有这根提示时让位给更新/天气状态
    pendingOut.textContent = pendingThrough ? "穿透将在关闭设置后生效" : note;

    // 版本号按钮兼作更新入口：平时显示版本，下载完变「重启升级」
    updateBtn.textContent = update.label;
    updateBtn.classList.toggle("hot", update.hot);
    updateBtn.title = update.portable && update.phase === "ready"
      ? "绿色版无法自动覆盖，点此打开下载页"
      : "检查更新";

    // 缩放上限随内容变化（12 小时制更宽、关掉秒数更窄），滑块范围跟着走
    const limitPercent = Math.max(100, Math.round(scaleLimit * 100));
    scaleInput.min = String(Math.round(SCALE_RANGE[0] * 100));
    scaleInput.max = String(limitPercent);
    scaleInput.dataset.limit = String(limitPercent);

    opacityInput.value = String(Math.round(settings.opacity * 100));
    // 窗口小的时候用户偏好可能超过当前能放下的上限，滑块和数字都按实际生效值显示，
    // 但不动设置本身 —— 窗口拉大以后那个偏好还会回来
    const shownScale = Math.min(settings.scale, scaleLimit);
    scaleInput.value = String(Math.round(shownScale * 100));
    opacityOut.textContent = `${Math.round(settings.opacity * 100)}%`;
    scaleOut.textContent = `${Math.round(shownScale * 100)}%`;
  };

  return { sync };
}

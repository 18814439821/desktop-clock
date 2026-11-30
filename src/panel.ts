import { DEFAULTS, SCALE_RANGE, THEMES, clamp, type Settings } from "./settings";

export interface PanelHandle {
  sync(settings: Settings, scaleLimit: number, pendingThrough: boolean): void;
}

const chip = (act: string, value: string, label: string): string =>
  `<button type="button" class="chip" data-act="${act}" data-value="${value}">${label}</button>`;

/**
 * 设置面板直接叠在时钟卡片旁边，不额外开窗口 —— 窗口尺寸保持 340×210，
 * 免得在 M1 阶段就引入「改设置 → 改窗口大小 → 重排」的连锁问题。
 */
export function createPanel(
  root: HTMLElement,
  onChange: (patch: Partial<Settings>) => void,
  onClose: () => void,
  onSave: () => void,
): PanelHandle {
  let state: Settings | null = null;

  root.innerHTML = `
    <header class="panel-head">
      <span>设置</span>
      <button type="button" class="icon-btn" data-act="close" aria-label="关闭设置">&#10005;</button>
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
      <span>Ctrl+Alt+T 切换置顶 · Ctrl+Alt+L 切换穿透</span>
      <span>时钟上滚轮缩放 · Shift+滚轮调透明</span>
    </div>
    <div class="panel-actions">
      <button type="button" class="link-btn" data-act="reset">恢复默认</button>
      <button type="button" class="save-btn" data-act="save">保存并关闭</button>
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
    }
  });

  const opacityInput = root.querySelector<HTMLInputElement>('[data-act="opacity"]') as HTMLInputElement;
  const scaleInput = root.querySelector<HTMLInputElement>('[data-act="scale"]') as HTMLInputElement;
  const opacityOut = root.querySelector<HTMLElement>('[data-out="opacity"]') as HTMLElement;
  const scaleOut = root.querySelector<HTMLElement>('[data-out="scale"]') as HTMLElement;
  const pendingOut = root.querySelector<HTMLElement>('[data-out="pending"]') as HTMLElement;

  const sync = (settings: Settings, scaleLimit: number, pendingThrough: boolean): void => {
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

    // 穿透不会立刻生效，这里明确告诉用户什么时候才生效
    pendingOut.textContent = pendingThrough ? "穿透将在关闭设置后生效" : "";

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

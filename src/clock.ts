const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];

export interface ClockOptions {
  hour12: boolean;
  showSeconds: boolean;
}

export interface TimeParts {
  /** 时:分，24 小时制带前导零，12 小时制不带 */
  hm: string;
  /** 秒，两位 */
  ss: string;
  /** 12 小时制下的 AM/PM，24 小时制为空串 */
  meridiem: string;
  /** 日期行，例如 11月27日 星期五 */
  meta: string;
}

const pad2 = (n: number): string => (n < 10 ? `0${n}` : String(n));

export function readClock(now: Date, options: ClockOptions): TimeParts {
  const rawHours = now.getHours();
  let hours = rawHours;
  let meridiem = "";

  if (options.hour12) {
    meridiem = rawHours < 12 ? "AM" : "PM";
    hours = rawHours % 12;
    if (hours === 0) hours = 12;
  }

  const hh = options.hour12 ? String(hours) : pad2(hours);
  const mm = pad2(now.getMinutes());

  return {
    hm: `${hh}:${mm}`,
    ss: pad2(now.getSeconds()),
    meridiem,
    meta: `${now.getMonth() + 1}月${now.getDate()}日 星期${WEEKDAYS[now.getDay()]}`,
  };
}

/**
 * 按整秒边界自校正的定时器。
 * 不用 setInterval(1000)：它会把每次回调的执行耗时累积成漂移，
 * 而且页面进入后台被节流后会越走越偏。
 */
export function startTicker(onTick: (now: Date) => void): () => void {
  let timer = 0;
  let lastTick = 0;
  let stopped = false;

  const tick = (): void => {
    if (stopped) return;
    const now = Date.now();
    lastTick = now;
    onTick(new Date(now));
    // 对齐到下一个整秒：假设睡了 3.4 秒，这里只等 0.6 秒，偏差不累积
    timer = window.setTimeout(tick, 1000 - (now % 1000));
  };

  // 系统休眠唤醒、或窗口从隐藏恢复时，立刻补一次并重新对齐
  const onVisible = (): void => {
    if (document.visibilityState !== "visible") return;
    if (Date.now() - lastTick < 900) return;
    window.clearTimeout(timer);
    tick();
  };

  tick();
  document.addEventListener("visibilitychange", onVisible);
  window.addEventListener("focus", onVisible);

  return () => {
    stopped = true;
    window.clearTimeout(timer);
    document.removeEventListener("visibilitychange", onVisible);
    window.removeEventListener("focus", onVisible);
  };
}

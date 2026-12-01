import { invoke } from "@tauri-apps/api/core";
import { getVersion } from "@tauri-apps/api/app";
import { check, type Update } from "@tauri-apps/plugin-updater";

/**
 * 更新状态机。策略是「静默下载，提示装」：
 * 检查到新版本就在后台下好，面板右上角的版本号变成「重启升级」，
 * 用户自己选时机点，不打断看时间。
 *
 * 绿色版（单 exe）走不了这条路：Tauri 的更新是调 NSIS 安装器覆盖安装，
 * 装完会落到 %LOCALAPPDATA%，和手里的绿色版变成两份，越升越多。
 * 所以检测到没有 uninstall.exe 时降级成「打开下载页」。
 */

export type UpdatePhase = "idle" | "checking" | "latest" | "downloading" | "ready" | "error";

export interface UpdateView {
  phase: UpdatePhase;
  /** 右上角按钮文字 */
  label: string;
  /** 面板底部提示（优先级高于天气状态） */
  note: string;
  /** 有可执行动作时高亮 */
  hot: boolean;
  /** 绿色版：点了只能开浏览器 */
  portable: boolean;
}

type Listener = (view: UpdateView) => void;

const FIRST_DELAY_MS = 8_000;
const RECHECK_MS = 6 * 60 * 60 * 1000;
const LATEST_HOLD_MS = 4_000;

let version = "";
let portable = false;
let pending: Update | null = null;
let phase: UpdatePhase = "idle";
let target = "";
let percent = 0;
let note = "";
let listener: Listener | null = null;
let timer = 0;

const view = (): UpdateView => ({
  phase,
  label: labelOf(),
  note,
  hot: phase === "ready",
  portable,
});

const emit = (): void => {
  listener?.(view());
};

function labelOf(): string {
  switch (phase) {
    case "checking":
      return "检查中…";
    case "latest":
      return "已最新";
    case "downloading":
      return percent > 0 ? `${percent}%` : "下载中…";
    case "ready":
      return portable ? "去下载" : "重启升级";
    case "error":
      return "重试";
    default:
      return version ? `v${version}` : "更新";
  }
}

function setPhase(next: UpdatePhase, message = ""): void {
  phase = next;
  note = message;
  emit();
}

/** 检查是否有新版本；已有结果时不重复查，避免点两下发两次请求 */
export async function checkNow(): Promise<void> {
  if (phase === "checking" || phase === "downloading" || phase === "ready") return;
  window.clearTimeout(timer);
  setPhase("checking");
  try {
    const update = await check();
    if (!update) {
      pending = null;
      setPhase("latest");
      timer = window.setTimeout(() => {
        if (phase === "latest") setPhase("idle");
      }, LATEST_HOLD_MS);
      return;
    }
    pending = update;
    target = update.version;
    if (portable) {
      setPhase("ready", `v${target} 已发布，点右上角去下载`);
      return;
    }
    await download(update);
  } catch {
    pending = null;
    setPhase("error", "检查更新失败，稍后再试");
  }
}

async function download(update: Update): Promise<void> {
  setPhase("downloading", `v${target} 下载中`);
  let total = 0;
  let got = 0;
  try {
    await update.download((event) => {
      if (event.event === "Started") {
        total = event.data.contentLength ?? 0;
      } else if (event.event === "Progress") {
        got += event.data.chunkLength;
        // 停在 99：真正落盘、校验还要一会儿，先给满会让人以为卡住了
        const next = total ? Math.min(99, Math.round((got / total) * 100)) : 0;
        if (next !== percent) {
          percent = next;
          emit();
        }
      }
    });
    percent = 100;
    setPhase("ready", `v${target} 已下载，点右上角重启升级`);
  } catch {
    pending = null;
    percent = 0;
    setPhase("error", "下载失败，稍后再试");
  }
}

/** 点右上角按钮：没结果就查，有结果就安装（绿色版开下载页） */
export async function act(): Promise<void> {
  if (phase === "ready") {
    if (portable || !pending) {
      await invoke("open_release_page");
      return;
    }
    setPhase("ready", `正在安装 v${target}…`);
    try {
      // Windows 上安装器会先结束当前进程，这行的后续不一定跑得到
      await pending.install();
    } catch {
      setPhase("error", "安装失败，去下载页手动装");
    }
    return;
  }
  await checkNow();
}

export async function startUpdater(onView: Listener): Promise<void> {
  listener = onView;
  try {
    version = await getVersion();
  } catch {
    version = "";
  }
  try {
    portable = !(await invoke<boolean>("is_installed"));
  } catch {
    portable = false;
  }
  emit();

  timer = window.setTimeout(() => void checkNow(), FIRST_DELAY_MS);
  window.setInterval(() => {
    // 只有「没动静」的时候才复查；已经在下载/待安装就别插手
    if (phase === "idle" || phase === "error") void checkNow();
  }, RECHECK_MS);
}

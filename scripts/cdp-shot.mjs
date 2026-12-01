/**
 * 用 CDP 驱动无头 Edge 截网页的图：真实时间推进（动画照常播放），
 * 截图时机由 --delay 控制，尺寸/缩放由参数指定。
 *
 * 用法：
 *   node scripts/cdp-shot.mjs --url "http://localhost:5173/?" --out /tmp/a.png
 *   node scripts/cdp-shot.mjs --url "..." --out b.png --w 620 --h 360 --scale 2 --delay 900
 */

import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const EDGE = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";

const argv = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
};

const url = opt("url", "http://localhost:5173/");
const out = opt("out", join(tmpdir(), "shot.png"));
const width = Number(opt("w", 460));
const height = Number(opt("h", 280));
const scale = Number(opt("scale", 2));
const delay = Number(opt("delay", 700));
/** 在页面脚本执行前注入的 JS（用来预置 localStorage 等状态） */
const pre = opt("pre", "");
const port = Number(opt("port", 9333 + Math.floor(Math.random() * 200)));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = spawn(
  EDGE,
  [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${join(tmpdir(), `cdp-prof-${port}`)}`,
    "--headless=new",
    "--disable-gpu",
    "--hide-scrollbars",
    "--no-first-run",
    "--no-default-browser-check",
    "about:blank",
  ],
  { stdio: "ignore" },
);

const waitForDevtools = async () => {
  for (let i = 0; i < 100; i += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (res.ok) return;
    } catch {
      /* 还没起来 */
    }
    await sleep(100);
  }
  throw new Error("devtools 端口没起来");
};

await waitForDevtools();

const target = await (
  await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: "PUT" })
).json();

const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  ws.onopen = resolve;
  ws.onerror = reject;
});

let nextId = 1;
const pending = new Map();
const listeners = new Set();

ws.onmessage = (event) => {
  const msg = JSON.parse(event.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
    return;
  }
  for (const fn of listeners) fn(msg);
};

const send = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });

const once = (method, timeout = 10000) =>
  new Promise((resolve) => {
    const timer = setTimeout(() => {
      listeners.delete(fn);
      resolve(null);
    }, timeout);
    const fn = (msg) => {
      if (msg.method !== method) return;
      clearTimeout(timer);
      listeners.delete(fn);
      resolve(msg.params);
    };
    listeners.add(fn);
  });

try {
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Emulation.setDeviceMetricsOverride", {
    width,
    height,
    deviceScaleFactor: scale,
    mobile: false,
  });
  const loaded = once("Page.loadEventFired");
  if (pre) await send("Page.addScriptToEvaluateOnNewDocument", { source: pre });
  await send("Page.navigate", { url });
  await loaded;

  // 让字体、动画、布局都跑起来再截
  await sleep(delay);

  const probe = await send("Runtime.evaluate", {
    expression: opt(
      "eval",
      `JSON.stringify({ title: document.title, anims: document.getAnimations().length })`,
    ),
    returnByValue: true,
    awaitPromise: true,
  });
  console.log(probe.result.value ?? probe.result.description ?? probe.result);

  const shot = await send("Page.captureScreenshot", { format: "png", fromSurface: true });
  writeFileSync(out, Buffer.from(shot.data, "base64"));
  console.log(`${out} (${width}x${height} @${scale}x)`);
} finally {
  ws.close();
  browser.kill();
}

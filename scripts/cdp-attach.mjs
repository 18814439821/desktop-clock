/**
 * 连到「已经在跑」的 WebView2 / Chromium 调试端口求值，不启动新浏览器。
 *
 * 用途：真机（Tauri release 包）里没有 devtools 入口，但 WebView2 认环境变量
 *   WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=9222"
 * 开着这个变量跑起来，就能用 CDP 直接读 localStorage、跑 fetch、看 console 报错 ——
 * 比截图可靠得多。
 *
 * 用法：
 *   node scripts/cdp-attach.mjs --port 9222 --eval "JSON.stringify(location.href)"
 *   node scripts/cdp-attach.mjs --port 9222 --eval "..." --console   # 同时打印 console
 */

const argv = process.argv.slice(2);
const opt = (name, fallback) => {
  const index = argv.indexOf(`--${name}`);
  return index >= 0 && argv[index + 1] ? argv[index + 1] : fallback;
};

const port = Number(opt("port", 9222));
const expression = opt("eval", "JSON.stringify({ href: location.href })");
const showConsole = argv.includes("--console");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const listTargets = async () => {
  const response = await fetch(`http://127.0.0.1:${port}/json/list`);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
};

let targets = null;
for (let attempt = 0; attempt < 40; attempt += 1) {
  try {
    targets = await listTargets();
    if (targets.some((item) => item.type === "page")) break;
  } catch {
    /* 端口还没起来 */
  }
  await sleep(250);
}

const page = targets?.find((item) => item.type === "page");
if (!page) {
  console.error("没有找到可附加的页面");
  process.exit(1);
}

const socket = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  socket.onopen = resolve;
  socket.onerror = reject;
});

let nextId = 1;
const pending = new Map();

socket.onmessage = (event) => {
  const message = JSON.parse(event.data);
  if (message.id && pending.has(message.id)) {
    const { resolve, reject } = pending.get(message.id);
    pending.delete(message.id);
    message.error ? reject(new Error(JSON.stringify(message.error))) : resolve(message.result);
    return;
  }
  if (showConsole && message.method === "Runtime.consoleAPICalled") {
    const text = message.params.args
      .map((arg) => arg.value ?? arg.description ?? arg.type)
      .join(" ");
    console.error(`[console.${message.params.type}] ${text}`);
  }
  if (showConsole && message.method === "Runtime.exceptionThrown") {
    const details = message.params.exceptionDetails;
    console.error(`[exception] ${details.text} ${details.exception?.description ?? ""}`);
  }
};

const send = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });

try {
  await send("Runtime.enable");
  const result = await send("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  const value = result.result?.value ?? result.result?.description;
  console.log(typeof value === "string" ? value : JSON.stringify(value));
} finally {
  socket.close();
}

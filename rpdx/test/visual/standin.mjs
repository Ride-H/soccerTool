// #250 視覚スモークの終わり方の見本 — 代役のブラウザーと、その動かし方（依存ゼロ）
//
// smoke.mjs が「ブラウザーが途中で落ちた・返事をしなくなった」ときに決めたとおりに終わるかを、
// 本物のブラウザー無しで確かめるための部品。合否は rpdx/test/visualexit.test.mjs が見る。
//  - 代役: 「DevTools listening on …」と出し、WebSocket で決まった答えを返す。撮影には golden の絵を返す。
//    知らない命令・知らない評価にはエラーを返す（smoke.mjs に画面を足したら、ここにも答えを足す）。
//  - 動かし方: 道具（cdp.mjs・smoke.mjs・png.mjs・golden）を一時フォルダへ写し、写しのほうを動かす。
//    この場所で動かすと、代役の絵が out/ に残り、golden を作り直すときの材料に混ざるため。
//  - 道具の側には、試し用の口を作らない。上限を縮めるのも、写しの文を書き換えて行う。
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const SHOT_DONE = "globalThis.__RPDX_SHOT_DONE || 0", TITLE = "document.title";

/* ============================ 代役のブラウザー ============================ */
// 置き去りになっても、この時間で自分から終わる。見本の制限時間（60 秒）より長くする
const LIFE_MS = 180000;

// 届いた文を 1 つずつ切り出す。1 回の受け取りに、途中までの文や 2 つ以上の文が入ることがあるので、ためてから切る
const reader = (onText, onClose) => {
  let buf = Buffer.alloc(0);
  return (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 2) {
      const op = buf[0] & 15;
      if (!(buf[0] & 128) || !(buf[1] & 128)) throw new Error("分けて送られた文・目隠しの無い文は読めない");
      let len = buf[1] & 127, at = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); at = 4; }
      else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); at = 10; }
      if (buf.length < at + 4 + len) return;
      const key = buf.subarray(at, at + 4), body = Buffer.from(buf.subarray(at + 4, at + 4 + len));
      for (let i = 0; i < len; i++) body[i] ^= key[i & 3];
      buf = buf.subarray(at + 4 + len);
      if (op === 1) onText(body.toString("utf8"));
      else if (op === 8) { onClose(); return; }
      else throw new Error("読めない種類の文: " + op);
    }
  };
};

// 送る文を 1 つの枠に入れる（長さの書き方は 3 通り。撮影の答えは 70 万字ほどになる）
const frame = (text) => {
  const body = Buffer.from(text), n = body.length;
  let head;
  if (n < 126) head = Buffer.from([0x81, n]);
  else if (n < 65536) head = Buffer.from([0x81, 126, n >> 8, n & 255]);
  else { head = Buffer.alloc(10); head[0] = 0x81; head[1] = 127; head.writeBigUInt64BE(BigInt(n), 2); }
  return Buffer.concat([head, body]);
};

// 撮影に返す golden。背番号なしの回の golden は無いので、カメラの違う絵を返して差が出るようにする
const shotOf = (tab) => {
  if (tab.scripts.some((s) => s.includes("kitNumbers"))) return "broadcast_t1732";
  if (/[?&]tier=cinematic(&|$)/.test(tab.url)) return "cinematic_shadow_t1732";
  if (/[?&]cam=tactical(&|$)/.test(tab.url)) return "tactical_t1732";
  if (/[?&]cam=pitch(&|$)/.test(tab.url)) return "follow_t1732";
  return "broadcast_t1732";
};

// dir: 見本のフォルダ（plan.json を読み、pid と log.txt を書く） / args: 本物のブラウザーに渡される引数
const serve = (dir, args) => {
  const plan = JSON.parse(readFileSync(join(dir, "plan.json"), "utf8"));
  const log = (kind, what = "") => appendFileSync(join(dir, "log.txt"), `${Date.now()} ${kind} ${what}`.trimEnd() + "\n");
  process.on("uncaughtException", (e) => { log("broken", e.message); process.exit(70); });
  writeFileSync(join(dir, "pid"), String(process.pid));
  // つながりが切れても、親が居なくなっても、自分では終わらない（後始末が働いたかを、外から見るため）
  setTimeout(() => { log("life"); process.exit(0); }, LIFE_MS);
  // 本物と同じように、渡された設定のフォルダに物を書く
  const profile = args.find((a) => a.startsWith("--user-data-dir=")).slice("--user-data-dir=".length);
  writeFileSync(join(profile, "Local State"), "{}");

  let stopped = false, mute = false, never = false, nTab = 0;
  const tabs = new Map();                                     // sessionId -> { url, scripts }
  const die = () => process.kill(process.pid, "SIGKILL");     // つながりだけでなく、プログラムごと終わる
  const framesOf = (tab) => Number((/[?&]shotframes=(\d+)/.exec(tab.url) || [])[1] || 0);

  const evaluate = (expr, tab) => {
    if (expr === SHOT_DONE || expr === SHOT_DONE.replaceAll(" ", "")) return never ? 0 : framesOf(tab);
    if (expr === "window.__rafFired || 0") return framesOf(tab);
    if (expr === "document.getElementById('fatal') ? 1 : 0") return 0;
    if (expr === TITLE) return plan.title || "RPD-X";
    if (expr === "!!(globalThis.RPDX && RPDX.app && RPDX.app.match)") return true;
    if (expr === "JSON.stringify(RPDX.app.renderer.partStats())") return JSON.stringify({ used: plan.particles || 1808, cap: 9000 });
    if (expr.includes("RPDX.quality.state()")) return /[?&]tier=cinematic(&|$)/.test(tab.url) ? "cinematic/true" : "lightweight/false";
    if (expr.includes("getBoundingClientRect()")) return "[]";
    if (expr.includes("R.project(")) return JSON.stringify({ goalL: true, goalR: true, bar: true, kicker: true, gk: true, ball: true });
    return undefined;
  };
  // 答えの中身。知らないものは null
  const answer = ({ method, params = {}, sessionId }) => {
    const tab = tabs.get(sessionId);
    switch (method) {
      case "Target.createTarget": return { targetId: `tab-${++nTab}` };
      case "Target.attachToTarget":
        tabs.set(`session-${params.targetId}`, { url: "about:blank", scripts: [] });
        return { sessionId: `session-${params.targetId}` };
      case "Page.enable": case "Runtime.enable": case "Emulation.setDeviceMetricsOverride":
      case "Target.closeTarget": case "Browser.close": return {};
      case "Page.addScriptToEvaluateOnNewDocument": tab.scripts.push(params.source); return { identifier: String(tab.scripts.length) };
      case "Page.navigate": tab.url = params.url; return { frameId: "frame" };
      case "Runtime.evaluate": {
        const value = evaluate(params.expression, tab);
        return value === undefined ? null : { result: { value } };
      }
      case "Page.captureScreenshot": return { data: readFileSync(join(here, "golden", `${shotOf(tab)}.png`)).toString("base64") };
      default: return null;
    }
  };

  // plan.stop.how: die = 答えずに終わる / mute = 黙る / answer-die・answer-mute = その命令には答えてから / never = 描き終わらない
  const onText = (socket, text) => {
    if (mute) return;
    const msg = JSON.parse(text), { id, method, params = {}, sessionId } = msg;
    const put = (o, then) => socket.write(frame(JSON.stringify(sessionId ? { ...o, sessionId } : o)), then);
    const hit = plan.stop && !stopped && plan.stop.on === method && (!plan.stop.expr || plan.stop.expr === params.expression);
    const how = hit ? plan.stop.how : "";
    if (hit) { stopped = true; log("stop", plan.stop.expr ? `${method} ${plan.stop.expr}` : method); }
    if (how === "die") { die(); return; }
    if (how === "mute") { mute = true; return; }
    if (how === "never") never = true;
    const result = answer(msg);
    const reply = () => put(result ? { id, result }
      : { id, error: { code: -32601, message: `代役が知らない: ${method} ${String(params.expression || "").slice(0, 80)}` } },
    how === "answer-die" ? () => die() : undefined);
    if (method === "Browser.close") { setTimeout(() => { log("closed"); reply(); }, plan.closeDelayMs || 0); return; }
    reply();
    if (how === "answer-mute") { mute = true; return; }
    if (method === "Page.navigate" && how !== "answer-die") put({ method: "Page.loadEventFired", params: {} });
  };

  const server = createServer();
  server.on("upgrade", (req, socket, head) => {
    socket.on("error", () => { /* 相手が先に終わっても、代役は残る */ });
    if (plan.stop && plan.stop.on === "connect") { log("stop", "connect"); return; }
    const accept = createHash("sha1").update(req.headers["sec-websocket-key"] + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    const read = reader((text) => onText(socket, text), () => socket.end());
    if (head.length) read(head);
    socket.on("data", read);
  });
  // この端末の中だけで待ち受ける
  server.listen(0, "127.0.0.1", () => {
    process.stderr.write(`\nDevTools listening on ws://127.0.0.1:${server.address().port}/devtools/browser/standin\n`);
  });
};

/* ============================ 見本の一覧 ============================ */
// plan: 代役のふるまい / short: 写しの上限を縮める所 / add: 写しに足す行。書き換えは [ファイル, 元の文, 替える文]。
// 上限を縮めるのは「答えない」見本と「描き終わらない」見本だけ。ほかは本番の値のまま動かす。
const REPLY = [["cdp.mjs", "const REPLY_LIMIT_MS = 90000;", "const REPLY_LIMIT_MS = 5000;"]];
const CONNECT = [["cdp.mjs", "const CONNECT_LIMIT_MS = 30000;", "const CONNECT_LIMIT_MS = 5000;"]];
const WHOLE = [["smoke.mjs", "const WHOLE_LIMIT_MIN = 10;", "const WHOLE_LIMIT_MIN = 10 / 60;"]];
const afterFirst = (line) => [["smoke.mjs", "\n  const s2 = await runScenario(", `\n  ${line}\n  const s2 = await runScenario(`]];
const stopAt = (on, how, expr) => ({ on, how, ...(expr ? { expr } : {}) });
const ONE_FAIL = { particles: 8000 };                          // 「粒子が上限を圧迫していない」が不合格になる

// 終わりまで進む見本（1 つ十数秒）を先に並べる。同時に動かしたとき、全体が短くなる
export const SAMPLES = {
  "最後まで進む": { plan: {} },
  "最後まで進む・不合格 1 件": { plan: { ...ONE_FAIL } },
  "閉じる所で切れる": { plan: { stop: stopAt("Browser.close", "die") } },
  "閉じる所で切れる・不合格 1 件": { plan: { ...ONE_FAIL, stop: stopAt("Browser.close", "die") } },
  "閉じる所で答えない": { plan: { stop: stopAt("Browser.close", "mute") }, short: REPLY },
  "閉じる所で答えない・不合格 1 件": { plan: { ...ONE_FAIL, stop: stopAt("Browser.close", "mute") }, short: REPLY },
  "閉じる所で遅れて答える": { plan: { closeDelayMs: 1500 } },
  "評価で切れる": { plan: { stop: stopAt("Runtime.evaluate", "die", TITLE) } },
  "撮影で切れる": { plan: { stop: stopAt("Page.captureScreenshot", "die") } },
  "タブを作る所で切れる": { plan: { stop: stopAt("Target.createTarget", "die") } },
  "読み込みの待ちで切れる": { plan: { stop: stopAt("Page.navigate", "answer-die") } },
  "画面を開く命令で切れる": { plan: { stop: stopAt("Page.navigate", "die") } },
  "評価で答えない": { plan: { stop: stopAt("Runtime.evaluate", "mute", TITLE) }, short: REPLY },
  "撮影で答えない": { plan: { stop: stopAt("Page.captureScreenshot", "mute") }, short: REPLY },
  "画面を開く命令に答えない": { plan: { stop: stopAt("Page.navigate", "mute") }, short: REPLY },
  "画面を開いたあと答えない": { plan: { stop: stopAt("Page.navigate", "answer-mute") }, short: REPLY },
  "つながる所で答えない": { plan: { stop: stopAt("connect", "mute") }, short: CONNECT },
  "描き終わらない": { plan: { stop: stopAt("Runtime.evaluate", "never", SHOT_DONE) }, short: WHOLE },
  "待つものが無くなる": { plan: {}, add: afterFirst(`browser.proc.kill("SIGKILL"); await new Promise(() => {});`) },
  "途中で終了コード 0 にして終わる": { plan: { title: "別の題" }, add: afterFirst("process.exit(0);") },
};

/* ============================ 見本を 1 つ動かす ============================ */
const CLOSING = /^視覚スモーク: (?:全チェック合格|\d+ 件失敗（out\/ に実画像あり）)$/m;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const quoted = (s) => `'${s.replaceAll("'", `'\\''`)}'`;
const readOr = (path, other) => { try { return readFileSync(path, "utf8"); } catch { return other; } };
const readLog = (dir) => readOr(join(dir, "log.txt"), "").split("\n").filter(Boolean).map((l) => {
  const [at, kind, ...what] = l.split(" ");
  return { at: Number(at), kind, what: what.join(" ") };
});

export const runSample = async ({ plan = {}, short = [], add = [] }, { limitMs = 60000 } = {}) => {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), "rpdx-exit-"));
  const vis = join(dir, "rpdx", "test", "visual"), tmp = join(dir, "tmp"), bin = join(dir, "browser");
  let child = null, gone = false;
  try {
    for (const d of [join(vis, "golden"), join(dir, "dist"), tmp]) mkdirSync(d, { recursive: true });
    for (const f of ["cdp.mjs", "smoke.mjs", "png.mjs", "standin.mjs"]) copyFileSync(join(here, f), join(vis, f));
    for (const f of readdirSync(join(here, "golden"))) copyFileSync(join(here, "golden", f), join(vis, "golden", f));
    writeFileSync(join(dir, "dist", "rpdx.html"), "<!doctype html>\n");   // smoke.mjs は在るかだけを見る。代役は開かない
    writeFileSync(join(dir, "plan.json"), JSON.stringify(plan));
    for (const [file, from, to] of [...short, ...add]) {
      const src = readFileSync(join(vis, file), "utf8");
      if (src.split(from).length !== 2) throw new Error(`写しの書き換えが 1 か所に決まらない: ${file} 「${from.trim()}」`);
      writeFileSync(join(vis, file), src.replace(from, () => to));
    }
    // 起こし役は、同じ番号のまま Node に入れ替わる（道具が止めるのが、代役そのものになるように）
    writeFileSync(bin, `#!/bin/sh\nexec ${quoted(process.execPath)} ${quoted(join(vis, "standin.mjs"))} --serve ${quoted(dir)} "$@"\n`, { mode: 0o755 });
    const env = { ...process.env, CHROME_BIN: bin, TMPDIR: tmp };
    delete env.UPDATE_GOLDEN;                                  // 在ると、比べずに写しの golden を書き直す
    delete env.NODE_V8_COVERAGE;                               // 在ると、写しがカバレッジの計測に混ざる

    const t0 = Date.now();
    child = spawn(process.execPath, [join(vis, "smoke.mjs")], { cwd: dir, env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "", timedOut = false, logAtClosing = null;
    child.stdout.setEncoding("utf8").on("data", (d) => {
      out += d;
      if (!logAtClosing && CLOSING.test(out)) logAtClosing = readLog(dir);   // 結びの行が届いた瞬間の、代役の記録
    });
    child.stderr.setEncoding("utf8").on("data", (d) => { err += d; });
    const timer = setTimeout(() => { timedOut = true; child.kill("SIGKILL"); }, limitMs);
    const code = await new Promise((resolve, reject) => { child.on("error", reject); child.on("close", resolve); });
    clearTimeout(timer);
    const endedAt = Date.now();

    // 終わって 2 秒以内に、起こしたブラウザーが居なくなるか
    const pid = Number(readOr(join(dir, "pid"), "0"));
    while (pid && !(gone = !alive(pid)) && Date.now() - endedAt < 2000) await sleep(50);
    const log = readLog(dir), stop = log.find((l) => l.kind === "stop");
    return {
      code, timedOut, ms: endedAt - t0, out, err, log, logAtClosing,
      closing: (CLOSING.exec(out) || [null])[0],
      stop: stop ? stop.what : null,
      afterStopMs: stop ? endedAt - stop.at : null,
      started: Boolean(pid), browserLeft: Boolean(pid) && !gone,
      profiles: readdirSync(tmp).filter((f) => f.startsWith("rpdx-vis-")),
    };
  } finally {
    // 合格でも不合格でも、自分が起こしたものだけを番号で止めて、写しを消す（居なくなったと見た番号には触らない）
    if (child) child.kill("SIGKILL");
    const pid = Number(readOr(join(dir, "pid"), "0"));
    if (pid && !gone) { try { process.kill(pid, "SIGKILL"); } catch { /* 終わっている */ } }
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
};

if (process.argv[2] === "--serve") serve(process.argv[3], process.argv.slice(4));

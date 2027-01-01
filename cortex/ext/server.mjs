// Cortex 的旁掛服務：送出注入用的程式與樣式，並保存 Karakeep 沒有的資料（目前只有清單順序）。
// 目前保存：清單順序、清單的 Lucide 圖示。
// 沒有外部套件，用 Node 內建的 http 與 sqlite。Karakeep 透過 next.config 的 rewrite 把 /cortex-ext/* 轉到這裡。
import { readdir, readFile, stat } from "node:fs/promises";
import http from "node:http";
import { DatabaseSync } from "node:sqlite";
import ingest from "./ingest.mjs";

const DIR = import.meta.dirname;
const KARAKEEP = process.env.KARAKEEP_URL ?? "http://web:3000";
const db = new DatabaseSync(process.env.DB_PATH ?? "/data/ext.db");
// 每種資料一張表、每個使用者一列 JSON。
db.exec("CREATE TABLE IF NOT EXISTS list_order (user_id TEXT PRIMARY KEY, ids TEXT NOT NULL)");
db.exec("CREATE TABLE IF NOT EXISTS list_icon (user_id TEXT PRIMARY KEY, ids TEXT NOT NULL)");
// 已讀狀態：base（第一次問的時間）之前進來的書籤一律算已讀，之後進來的要在 ids 裡才算已讀
db.exec("CREATE TABLE IF NOT EXISTS read_state (user_id TEXT PRIMARY KEY, base TEXT NOT NULL, ids TEXT NOT NULL)");
const ID = (x) => typeof x === "string" && x.length <= 64;
const ICON = /^[a-z0-9-]{1,60}$/;
// 路徑 → { 表, 回應的欄位名, 空值, 檢查 }
const DOCS = {
  "/cortex-ext/api/list-order": { table: "list_order", key: "order", empty: [], ok: (v) => Array.isArray(v) && v.length <= 5000 && v.every(ID) },
  "/cortex-ext/api/list-icons": { table: "list_icon", key: "icons", empty: {}, ok: (v) => v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length <= 5000 && Object.entries(v).every(([k, n]) => ID(k) && ICON.test(n)) },
};

// 即時通知：頁面開一條長連線（SSE）等在這裡；Karakeep 的資料庫檔一有變動就叫它們「去看一下」。
// 只看檔案的修改時間與大小（唯讀掛載在 KARAKEEP_DATA），不開資料庫、不依賴它的結構。沒掛就只有心跳，頁面會退回定時檢查。
const KK_DATA = process.env.KARAKEEP_DATA ?? "/karakeep";
const listeners = new Set();
const tell = (text) => { for (const res of listeners) res.write(text); };
const stamp = async () => (await Promise.all(["db.db", "db.db-wal"].map((f) => stat(`${KK_DATA}/${f}`).then((s) => `${s.mtimeMs}:${s.size}`, () => "-")))).join("|");
let last = await stamp(), told = 0, owed = null;
setInterval(async () => {
  const now = await stamp();
  if (now === last) return;
  last = now;
  // 連續的寫入合併：最多每 0.5 秒通知一次，最後一次變動一定會送到
  const wait = Math.max(0, told + 500 - Date.now());
  owed ??= setTimeout(() => { owed = null; told = Date.now(); tell("data: change\n\n"); }, wait);
}, 300);
setInterval(() => tell("data: ping\n\n"), 15_000);

const FILES = { "/cortex-ext/inject.js": "text/javascript", "/cortex-ext/inject.css": "text/css" };
// Lucide 圖示（lucide-static，ISC 授權）放在 ./lucide/icons，不進 repo，取得方式見 cortex/README.md
const iconNames = await readdir(DIR + "/lucide/icons").then((f) => f.filter((n) => n.endsWith(".svg")).map((n) => n.slice(0, -4)), () => []);

// 使用者是誰由 Karakeep 判斷：把帶來的身分原樣拿去問它。
// 瀏覽器帶 cookie；手機 App 沒有 cookie，帶的是 API key（Authorization: Bearer）。
const seen = new Map(); // 身分 → { id, until }
async function userId(req) {
  const { authorization, cookie } = req.headers;
  const headers = authorization ? { authorization } : cookie ? { cookie } : null;
  if (!headers) return null;
  const who = authorization || cookie;
  const hit = seen.get(who);
  if (hit && hit.until > Date.now()) return hit.id;
  const res = await fetch(`${KARAKEEP}/api/v1/users/me`, { headers });
  const id = res.ok ? (await res.json()).id : null;
  if (seen.size > 500) seen.clear();
  if (id) seen.set(who, { id, until: Date.now() + 60_000 });
  return id;
}

async function body(req) {
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 200_000) throw new Error("too large");
  }
  return JSON.parse(raw);
}

const send = (res, code, data, type = "application/json") =>
  res.writeHead(code, { "content-type": `${type}; charset=utf-8`, "cache-control": "no-cache" }).end(
    type === "application/json" ? JSON.stringify(data) : data,
  );

const ingestion = ingest({ db, send, karakeep: KARAKEEP });

http
  .createServer(async (req, res) => {
    try {
      const path = new URL(req.url, "http://x").pathname;
      if (path.startsWith("/cortex-ext/api/ingest/")) return await ingestion.handle(req, res, path.slice(23));
      if (FILES[path] && req.method === "GET") {
        return send(res, 200, await readFile(DIR + path.replace("/cortex-ext", "")), FILES[path]);
      }
      // Chrome 擴充功能的下載檔（cortex-browser 建置後壓縮放進來，不進 repo），登入後才給
      if (path === "/cortex-ext/cortex-extension.zip" && req.method === "GET") {
        if (!(await userId(req))) return send(res, 401, { error: "unauthorized" });
        const zip = await readFile(DIR + "/cortex-extension.zip").catch(() => null);
        if (!zip) return send(res, 404, { error: "not found" });
        return res.writeHead(200, { "content-type": "application/zip", "content-disposition": 'attachment; filename="cortex-extension.zip"', "cache-control": "no-cache" }).end(zip);
      }
      if (path === "/cortex-ext/icons.json" && req.method === "GET") return send(res, 200, iconNames);
      const icon = req.method === "GET" && path.match(/^\/cortex-ext\/icons\/([a-z0-9-]{1,60})\.svg$/);
      if (icon && iconNames.includes(icon[1])) {
        const svg = await readFile(`${DIR}/lucide/icons/${icon[1]}.svg`);
        return res.writeHead(200, { "content-type": "image/svg+xml", "cache-control": "public, max-age=31536000, immutable" }).end(svg);
      }
      if (path === "/cortex-ext/api/events" && req.method === "GET") {
        if (!(await userId(req))) return send(res, 401, { error: "unauthorized" });
        if (listeners.size >= 200) return send(res, 503, { error: "too many listeners" });
        // no-transform 與 x-accel-buffering：請中間的轉送層不要壓縮或攢著不送
        res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache, no-transform", "x-accel-buffering": "no" });
        res.write("data: ping\n\n");
        listeners.add(res);
        req.on("close", () => listeners.delete(res));
        return;
      }
      if (path === "/cortex-ext/api/read") {
        const id = await userId(req);
        if (!id) return send(res, 401, { error: "unauthorized" });
        db.prepare("INSERT OR IGNORE INTO read_state (user_id, base, ids) VALUES (?, ?, '[]')").run(id, new Date().toISOString());
        const row = db.prepare("SELECT base, ids FROM read_state WHERE user_id = ?").get(id);
        let read = JSON.parse(row.ids);
        if (req.method === "POST") {
          const add = (await body(req)).ids;
          if (!Array.isArray(add) || add.length > 1000 || !add.every(ID)) return send(res, 400, { error: "invalid ids" });
          // shortcut: 只留最近 5000 筆已讀，超過的舊書籤會變回未讀；真的累積到那麼多時改成往前推 base
          read = [...new Set([...read, ...add])].slice(-5000);
          db.prepare("UPDATE read_state SET ids = ? WHERE user_id = ?").run(JSON.stringify(read), id);
        } else if (req.method !== "GET") return send(res, 404, { error: "not found" });
        // arrived：建立時間在過去、但其實是 base 之後才匯入的書籤（還沒讀的）
        const done = new Set(read);
        return send(res, 200, { base: row.base, read, arrived: (await ingestion.arrived(id, row.base)).filter((b) => !done.has(b)) });
      }
      const doc = DOCS[path];
      if (doc) {
        const id = await userId(req);
        if (!id) return send(res, 401, { error: "unauthorized" });
        if (req.method === "GET") {
          const row = db.prepare(`SELECT ids FROM ${doc.table} WHERE user_id = ?`).get(id);
          return send(res, 200, { [doc.key]: row ? JSON.parse(row.ids) : doc.empty });
        }
        if (req.method === "PUT") {
          const value = (await body(req))[doc.key];
          if (!doc.ok(value)) return send(res, 400, { error: `invalid ${doc.key}` });
          db.prepare(`INSERT INTO ${doc.table} (user_id, ids) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET ids = excluded.ids`).run(id, JSON.stringify(value));
          return send(res, 200, { [doc.key]: value });
        }
      }
      send(res, 404, { error: "not found" });
    } catch (e) {
      send(res, 400, { error: String(e.message ?? e) });
    }
  })
  .listen(8787, () => console.log("cortex-ext listening on 8787"));

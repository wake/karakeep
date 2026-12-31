// Cortex 的旁掛服務：送出注入用的程式與樣式，並保存 Karakeep 沒有的資料（目前只有清單順序）。
// 沒有外部套件，用 Node 內建的 http 與 sqlite。Karakeep 透過 next.config 的 rewrite 把 /cortex-ext/* 轉到這裡。
import { readFile } from "node:fs/promises";
import http from "node:http";
import { DatabaseSync } from "node:sqlite";

const DIR = import.meta.dirname;
const KARAKEEP = process.env.KARAKEEP_URL ?? "http://web:3000";
const db = new DatabaseSync(process.env.DB_PATH ?? "/data/ext.db");
db.exec("CREATE TABLE IF NOT EXISTS list_order (user_id TEXT PRIMARY KEY, ids TEXT NOT NULL)");

const FILES = { "/cortex-ext/inject.js": "text/javascript", "/cortex-ext/inject.css": "text/css" };

// 使用者是誰由 Karakeep 判斷：把瀏覽器帶來的 cookie 原樣拿去問它。
const seen = new Map(); // cookie → { id, until }
async function userId(req) {
  const cookie = req.headers.cookie;
  if (!cookie) return null;
  const hit = seen.get(cookie);
  if (hit && hit.until > Date.now()) return hit.id;
  const res = await fetch(`${KARAKEEP}/api/v1/users/me`, { headers: { cookie } });
  const id = res.ok ? (await res.json()).id : null;
  if (seen.size > 500) seen.clear();
  if (id) seen.set(cookie, { id, until: Date.now() + 60_000 });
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

http
  .createServer(async (req, res) => {
    try {
      const path = new URL(req.url, "http://x").pathname;
      if (FILES[path] && req.method === "GET") {
        return send(res, 200, await readFile(DIR + path.replace("/cortex-ext", "")), FILES[path]);
      }
      if (path === "/cortex-ext/api/list-order") {
        const id = await userId(req);
        if (!id) return send(res, 401, { error: "unauthorized" });
        if (req.method === "GET") {
          const row = db.prepare("SELECT ids FROM list_order WHERE user_id = ?").get(id);
          return send(res, 200, { order: row ? JSON.parse(row.ids) : [] });
        }
        if (req.method === "PUT") {
          const { order } = await body(req);
          const ok = Array.isArray(order) && order.length <= 5000 && order.every((x) => typeof x === "string" && x.length <= 64);
          if (!ok) return send(res, 400, { error: "order must be an array of list ids" });
          db.prepare("INSERT INTO list_order (user_id, ids) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET ids = excluded.ids").run(id, JSON.stringify(order));
          return send(res, 200, { order });
        }
      }
      send(res, 404, { error: "not found" });
    } catch (e) {
      send(res, 400, { error: String(e.message ?? e) });
    }
  })
  .listen(8787, () => console.log("cortex-ext listening on 8787"));

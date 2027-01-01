// 外部匯入：別的工具（例如 Meta 的 Muse）把「已儲存清單」的匯出打到帶密鑰的網址，
// 這裡收下排隊、依網址去重，再一筆一筆慢慢存進 Karakeep，所以同一份匯出重送幾次都沒關係。
// 沒設 INGEST_SECRET 與 INGEST_API_KEY 時整個功能關閉。
import { createHash, timingSafeEqual } from "node:crypto";
import os from "node:os";

const SECRET = process.env.INGEST_SECRET ?? "";
const API_KEY = process.env.INGEST_API_KEY ?? ""; // Karakeep 的 API key：書籤存到這個使用者名下
const EVERY = Number(process.env.INGEST_INTERVAL_MS ?? 20_000);
const MAX_LOAD = Number(process.env.INGEST_MAX_LOAD ?? os.cpus().length * 0.75);
const PARENT = { facebook: "Facebook", threads: "Threads" };
// 要登入才看得到的站：Karakeep 自己去抓只會抓到登入牆，改用匯出帶來的內文當頁面內容
const WALLED = /(^|\.)(facebook\.com|fb\.watch|threads\.com|threads\.net|instagram\.com)$/;

const hash = (s) => createHash("sha256").update(s).digest();
const str = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const date = (v) => { const d = new Date(v); return v != null && !Number.isNaN(+d) ? d.toISOString() : null; };
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

// 接受 Muse 匯出的原樣：facebook_saved.json、threads_saved.json，或把兩份放在 { facebook, threads } 底下
const pick = (v) => (Array.isArray(v) ? v : Array.isArray(v?.items) ? v.items : Array.isArray(v?.posts) ? v.posts : []);
export const collect = (body) => [...pick(body), ...pick(body?.facebook), ...pick(body?.threads)];

export function normalize(it) {
  if (!it || typeof it !== "object") return null;
  const url = [it.permalink, it.url].find((u) => typeof u === "string" && u.length <= 2000 && URL.canParse(u) && /^https?:$/.test(new URL(u).protocol));
  if (!url) return null;
  const source = "author_username" in it || /(^|\.)threads\.(com|net)$/.test(new URL(url).hostname) ? "threads" : "facebook";
  const main = str(it.title ?? it.text, 100_000), extra = str(it.description, 20_000);
  return {
    url,
    source,
    // Facebook 有儲存時間；Threads 只有發文時間（UTC）
    saved: date(it.item_saved_at?.utc) ?? (Number.isFinite(it.saved_time) ? date(it.saved_time * 1000) : null) ?? (typeof it.post_creation_time === "string" ? date(it.post_creation_time.replace(" ", "T") + "Z") : null),
    payload: {
      text: extra && !main.includes(extra) ? `${main}\n\n${extra}`.trim() : main,
      author: str(it.author_name, 100) || str(it.author_username, 100),
      lists: Array.isArray(it.collection_names) ? it.collection_names.map((n) => str(n, 100)).filter(Boolean).slice(0, 10) : [],
    },
  };
}

export const titleOf = (p, url) => {
  const line = p.text.split("\n").find((l) => l.trim())?.trim().slice(0, 120);
  return [p.author, line].filter(Boolean).join("：") || url;
};
export const pageOf = (title, p, url) =>
  `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><title>${esc(title)}</title></head><body><article><h1>${esc(title)}</h1>` +
  (p.author ? `<p>${esc(p.author)}</p>` : "") +
  p.text.split(/\n{2,}/).map((x) => `<p>${esc(x).replace(/\n/g, "<br>")}</p>`).join("") +
  `<p><a href="${esc(url)}">原始貼文</a></p></article></body></html>`;

export default function ingest({ db, send, karakeep }) {
  db.exec("CREATE TABLE IF NOT EXISTS ingest_item (url TEXT PRIMARY KEY, source TEXT NOT NULL, saved TEXT, payload TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'queued', tries INTEGER NOT NULL DEFAULT 0, bookmark_id TEXT, error TEXT, created_at TEXT NOT NULL, done_at TEXT)");
  const enabled = SECRET.length >= 24 && API_KEY;
  const counts = () => Object.fromEntries(db.prepare("SELECT status, count(*) n FROM ingest_item GROUP BY status").all().map((r) => [r.status, r.n]));

  const api = async (method, path, body) => {
    const form = body instanceof FormData;
    const res = await fetch(`${karakeep}/api/v1${path}`, {
      method,
      headers: { authorization: `Bearer ${API_KEY}`, ...(body && !form ? { "content-type": "application/json" } : {}) },
      body: form ? body : body && JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${(await res.text()).slice(0, 200)}`);
    return res.status === 204 ? null : res.json();
  };

  // 匯出的分類 → 清單：放在以來源命名的父清單底下，沒有就建
  let lists = null;
  const listId = async (name, parentId) => {
    lists ??= (await api("GET", "/lists")).lists;
    let hit = lists.find((l) => l.name === name && (l.parentId ?? null) === parentId);
    if (!hit) lists.push((hit = await api("POST", "/lists", { name, icon: parentId ? "📁" : "📥", parentId })));
    return hit.id;
  };

  async function store(row) {
    const p = JSON.parse(row.payload), title = titleOf(p, row.url);
    const walled = WALLED.test(new URL(row.url).hostname) && p.text;
    let precrawledArchiveId;
    if (walled) {
      const form = new FormData();
      form.append("file", new Blob([pageOf(title, p, row.url)], { type: "text/html" }), "saved.html");
      precrawledArchiveId = (await api("POST", "/assets", form)).assetId;
    }
    const bm = await api("POST", "/bookmarks", {
      type: "link", url: row.url, title: title.slice(0, 1000), source: "import", crawlPriority: "low",
      ...(row.saved ? { createdAt: row.saved } : {}),
      ...(walled ? { precrawledArchiveId } : p.text ? { note: p.text.slice(0, 50_000) } : {}),
    });
    await api("POST", `/bookmarks/${bm.id}/tags`, { tags: [{ tagName: row.source }] });
    for (const name of p.lists) await api("PUT", `/lists/${await listId(name, await listId(PARENT[row.source], null))}/bookmarks/${bm.id}`);
    return bm.id;
  }

  let busy = false;
  if (enabled) setInterval(async () => {
    // 主機忙的時候先讓路；一次只做一筆
    if (busy || os.loadavg()[0] > MAX_LOAD) return;
    const row = db.prepare("SELECT * FROM ingest_item WHERE status = 'queued' ORDER BY tries, saved DESC LIMIT 1").get();
    if (!row) return;
    busy = true;
    try {
      db.prepare("UPDATE ingest_item SET status = 'done', bookmark_id = ?, error = NULL, done_at = ? WHERE url = ?").run(await store(row), new Date().toISOString(), row.url);
    } catch (e) {
      lists = null; // 清單可能被改過，下次重讀
      db.prepare("UPDATE ingest_item SET tries = tries + 1, error = ?, status = CASE WHEN tries >= 2 THEN 'failed' ELSE 'queued' END WHERE url = ?").run(String(e.message ?? e).slice(0, 500), row.url);
    } finally { busy = false; }
  }, EVERY);

  // 匯入的書籤沿用原本的儲存時間，所以「是不是新進的」要看它什麼時候存進來：給已讀功能用
  let owner;
  const arrived = async (userId, base) => {
    if (!enabled) return [];
    owner ??= await api("GET", "/users/me").then((u) => u.id, () => undefined);
    return owner === userId ? db.prepare("SELECT bookmark_id id FROM ingest_item WHERE status = 'done' AND done_at > ?").all(base).map((r) => r.id) : [];
  };

  // POST /cortex-ext/api/ingest/<密鑰>：送匯出內容；GET 同一個網址：看進度
  const handle = async (req, res, given) => {
    if (!enabled || !timingSafeEqual(hash(given), hash(SECRET))) return send(res, 404, { error: "not found" });
    if (req.method === "POST") {
      const chunks = [];
      let size = 0;
      for await (const c of req) { if ((size += c.length) > 30_000_000) return send(res, 413, { ok: false, error: "too large" }); chunks.push(c); }
      let items;
      try { items = collect(JSON.parse(Buffer.concat(chunks).toString())); } catch { return send(res, 400, { ok: false, error: "body must be JSON" }); }
      if (!items.length || items.length > 20_000) return send(res, 400, { ok: false, error: "expected 1–20000 items in items / facebook / threads" });
      const add = db.prepare("INSERT OR IGNORE INTO ingest_item (url, source, saved, payload, created_at) VALUES (?, ?, ?, ?, ?)"), now = new Date().toISOString();
      let queued = 0, skipped = 0;
      db.exec("BEGIN");
      for (const it of items) {
        const n = normalize(it);
        if (!n) { skipped++; continue; }
        // shortcut: 同一個網址只留先到的那筆（Facebook 會把影片貼文同時記成貼文與影片），後到那筆的分類不會合併
        queued += add.run(n.url, n.source, n.saved, JSON.stringify(n.payload), now).changes;
      }
      db.exec("COMMIT");
      const known = items.length - skipped - queued, pending = counts().queued ?? 0;
      return send(res, 200, { ok: true, received: items.length, queued, known, skipped, pending, message: `收到 ${items.length} 筆：新排入 ${queued}、已有或重複 ${known}、沒有網址而略過 ${skipped}。目前還有 ${pending} 筆等待存入。` });
    }
    if (req.method !== "GET") return send(res, 405, { error: "use POST or GET" });
    const failed = db.prepare("SELECT url, error FROM ingest_item WHERE status = 'failed' ORDER BY rowid DESC LIMIT 5").all();
    const last = db.prepare("SELECT url, done_at FROM ingest_item WHERE status = 'done' ORDER BY done_at DESC LIMIT 1").get();
    send(res, 200, { ok: true, counts: counts(), last: last ?? null, failed });
  };
  return { handle, arrived };
}

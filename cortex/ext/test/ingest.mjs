// 外部匯入：密鑰、去重、排隊後存成書籤（時間、標籤、清單、內文）。由 ingest.sh 在臨時測試站裡執行。
import assert from "node:assert/strict";
const B = "http://web:3000", [phase] = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (phase === "key") {
  const up = await fetch(B + "/api/auth/sign-up/email", { method: "POST", headers: { "content-type": "application/json", origin: B }, body: JSON.stringify({ name: "t", email: "u@example.com", password: "testtest12" }) });
  const cookie = up.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const r = await fetch(B + "/api/trpc/apiKeys.create", { method: "POST", headers: { "content-type": "application/json", origin: B, cookie }, body: JSON.stringify({ json: { name: "ingest" } }) });
  const key = (await r.json()).result?.data?.json?.key;
  assert(key, "建不出 API key：" + r.status);
  console.log(key);
  process.exit(0);
}
const { KEY, SECRET } = process.env, U = `${B}/cortex-ext/api/ingest/`;
const kk = async (path) => (await fetch(B + "/api/v1" + path, { headers: { authorization: "Bearer " + KEY } })).json();
const post = async (body) => { const r = await fetch(U + SECRET, { method: "POST", body: JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };
const ok = (what) => console.log("ok ", what);

assert.equal((await fetch(U + "wrong-secret-wrong-secret-wrong")).status, 404); ok("錯的密鑰 404");
assert.equal((await fetch(U + SECRET, { method: "POST", body: "not json" })).status, 400); ok("不是 JSON 400");
const text = "第一段第一行，這是一則夠長的貼文內容用來當作頁面內文。\n第一段第二行\n\n第二段：cortex-ingest-marker 讓搜尋找得到。" + "內容".repeat(200);
const fb = { items: [
  { type: "post", permalink: "https://facebook.com/someone/posts/pfbid0abc", saved_time: 1798744075, item_saved_at: { utc: "2026-12-31T19:07:55.000Z" }, title: text, collection_names: ["AI"] },
  { type: "video", permalink: "https://facebook.com/someone/posts/pfbid0abc", saved_time: 1798744075, title: text, collection_names: [] },
  { type: "link", permalink: "https://example.com/", saved_time: 1500000000, title: "外部連結的說明文字", collection_names: ["AI", "設計"] },
  { type: "post", title: "珍藏貼文", saved_time: 1500000000, collection_names: [] },
], meta: { filler: "x".repeat(3_000_000) } };
const th = { items: [{ media_id: "1", author_username: "someone", author_name: "某人", text: "短短一句", url: "https://www.threads.com/@someone/post/Dabc", media_type: "TEXT_ONLY", post_creation_time: "2026-12-31 07:25:17" }] };
const readState = async (ids) => (await fetch(B + "/cortex-ext/api/read", { method: ids ? "POST" : "GET", headers: { authorization: "Bearer " + KEY }, body: ids && JSON.stringify({ ids }) })).json();
assert.deepEqual((await readState()).arrived, []); // 順便建立已讀基準
let r = await post({ facebook: fb, threads: th });
assert.deepEqual([r.status, r.received, r.queued, r.known, r.skipped], [200, 5, 3, 1, 1], JSON.stringify(r)); ok("3MB 的內容穿得過轉送層；" + r.message);
r = await post(fb);
assert.deepEqual([r.queued, r.known, r.skipped], [0, 3, 1]); ok("重送不會重複排入");

let st;
for (let i = 0; i < 40 && (st = await (await fetch(U + SECRET)).json()).counts.done !== 3; i++) await sleep(1000);
assert.equal(st.counts.done, 3, JSON.stringify(st)); ok("三筆都存入：" + JSON.stringify(st.counts));
const { bookmarks } = await kk("/bookmarks?limit=20");
assert.equal(bookmarks.length, 3);
const by = (u) => bookmarks.find((b) => b.content.url === u);
const post1 = by("https://facebook.com/someone/posts/pfbid0abc"), link = by("https://example.com/"), thr = by("https://www.threads.com/@someone/post/Dabc");
assert.equal(post1.createdAt, "2026-12-31T19:07:55.000Z"); assert.equal(thr.createdAt, "2026-12-31T07:25:17.000Z"); ok("時間用匯出的儲存／發文時間");
assert.equal(post1.title, "第一段第一行，這是一則夠長的貼文內容用來當作頁面內文。"); assert.equal(thr.title, "某人：短短一句"); ok("標題");
assert.deepEqual([post1, link, thr].map((b) => b.tags.map((t) => t.name).join()), ["facebook", "facebook", "threads"]); ok("來源標籤");
assert.equal(link.note, "外部連結的說明文字"); ok("外部連結的文字放在備註");
const { lists } = await kk("/lists"), parent = lists.find((l) => l.name === "Facebook" && !l.parentId);
assert.deepEqual(lists.filter((l) => l.parentId === parent.id).map((l) => l.name).sort(), ["AI", "設計"]); assert.equal(lists.length, 3); ok("分類變成 Facebook 底下的清單，Threads 沒分類就不建");
const ai = await kk(`/lists/${lists.find((l) => l.name === "AI").id}/bookmarks`);
assert.equal(ai.bookmarks.length, 2); ok("書籤進了對應的清單");
assert.deepEqual((await readState()).arrived.sort(), [post1.id, link.id, thr.id].sort()); ok("匯入的書籤雖然時間在過去，仍算新進（未讀）");
assert.deepEqual((await readState([link.id])).arrived.sort(), [post1.id, thr.id].sort()); ok("讀過的從新進名單拿掉");
// 要登入才看得到的站：內文來自匯出，不去抓網頁
let got;
for (let i = 0; i < 60; i++) { got = (await kk(`/bookmarks/${post1.id}?includeContent=true`)).content; if (got.htmlContent?.includes("cortex-ingest-marker")) break; await sleep(2000); }
assert(got.htmlContent?.includes("cortex-ingest-marker"), "貼文內文沒有變成頁面內容：" + JSON.stringify(got).slice(0, 300)); ok("貼文內文變成書籤的頁面內容");
const short = (await kk(`/bookmarks/${thr.id}?includeContent=true`)).content;
console.log("info 很短的 Threads 貼文內容：", JSON.stringify(short.htmlContent)?.slice(0, 120), "crawledAt", short.crawledAt);
// 每行都短的貼文也要預設顯示文字，不是螢幕截圖（靠 apps/workers/workers/cortex/readerView.ts）
assert.equal(short.preferredPreview, "reader_view", "短貼文的預設預覽：" + short.preferredPreview); ok("短貼文預設也是閱讀模式");
console.log("ALL PASS");

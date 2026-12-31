import { chromium } from "playwright";
import assert from "node:assert/strict";
const B = "http://web:3000";
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: "zh-TW" })).newPage();
page.on("pageerror", (e) => console.log("PAGEERROR", e.message));
page.on("console", (m) => m.type() === "error" && console.log("CONSOLE", m.text().slice(0, 200)));
const ev = (fn, arg) => page.evaluate(fn, arg);
const api = (url, method = "GET", body) => ev(async ([url, method, body]) => {
  const r = await fetch(url, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) });
  return { status: r.status, data: await r.json().catch(() => null) };
}, [url, method, body]);

await page.goto(B + "/signin");
let r = await api("/api/auth/sign-up/email", "POST", { name: "t", email: "t@example.com", password: "testtest12" });
console.log("signup", r.status);
await page.goto(B + "/dashboard/bookmarks");
await page.waitForSelector("aside", { timeout: 30000 });
const mk = async (name, parentId) => (await api("/api/v1/lists", "POST", { name, icon: "📁", parentId })).data.id;
const A = await mk("Alpha"), Bb = await mk("Beta"), Z = await mk("Zeta"), C = await mk("Child", A);
const bm = (await api("/api/v1/bookmarks", "POST", { type: "text", text: "hello" })).data.id;
r = await api(`/api/v1/lists/${C}/bookmarks/${bm}`, "PUT"); console.log("addToList", r.status);
await page.goto(B + "/dashboard/bookmarks");
await page.waitForSelector("aside ul.sidebar-scrollbar a[href^='/dashboard/lists/']");
await page.waitForTimeout(1500);

const names = () => ev(() => [...document.querySelectorAll("aside ul.sidebar-scrollbar > div:not([data-state]) a[href^='/dashboard/lists/']")]
  .map((a) => [a.getBoundingClientRect().top, a.querySelector("span.truncate").textContent.trim()]).sort((x, y) => x[0] - y[0]).map((x) => x[1]));
const box = (name) => page.locator("aside ul.sidebar-scrollbar li", { hasText: name }).first().boundingBox();
const dragTo = async (from, to, frac) => {
  const a = await box(from), b = await box(to);
  await page.mouse.move(a.x + 80, a.y + a.height / 2); await page.mouse.down();
  await page.mouse.move(a.x + 90, a.y + a.height / 2 + 10, { steps: 3 });
  await page.mouse.move(b.x + 80, b.y + b.height * frac, { steps: 8 });
  await page.waitForTimeout(100); await page.screenshot({ path: `drag-${from}-${to}.png`, clip: { x: 0, y: 0, width: 420, height: 520 } });
  await page.mouse.up(); await page.waitForTimeout(1200);
};
console.log("stats raw", JSON.stringify((await api("/api/trpc/lists.stats")).data).slice(0, 200));
console.log("initial", await names());
assert.equal(await ev(() => getComputedStyle(document.querySelector("aside button")).cursor), "pointer");
await page.screenshot({ path: "s1.png" });

// 改順序
const url0 = page.url();
await dragTo("Zeta", "Alpha", 0.1);
console.log("after reorder", await names(), "url same:", page.url() === url0);
assert.deepEqual((await names()).slice(0, 2), ["Zeta", "Alpha"]);
await page.reload(); await page.waitForSelector("aside ul.sidebar-scrollbar a[href^='/dashboard/lists/']"); await page.waitForTimeout(1500);
assert.deepEqual((await names()).slice(0, 2), ["Zeta", "Alpha"]); console.log("order persists");

// 父清單數字（Child 有 1 筆）
const total = () => ev(() => { const li = [...document.querySelectorAll("aside ul.sidebar-scrollbar li")].find((l) => l.textContent.includes("Alpha")); const s = li.querySelector("span.font-light"); return [s.textContent, s.dataset.cxTotal]; });
console.log("alpha count [react, injected]", await total());
assert.equal((await total())[1], "1");

// 改階層：Beta 放進 Alpha
await dragTo("Beta", "Alpha", 0.5);
await page.waitForSelector("aside ul.sidebar-scrollbar a[href^='/dashboard/lists/']"); await page.waitForTimeout(1500);
r = await api(`/api/v1/lists/${Bb}`); console.log("beta parent is alpha:", r.data.parentId === A);
assert.equal(r.data.parentId, A);
// 搬回最上層：Beta 排到 Zeta 前面
const open = await page.locator("aside ul.sidebar-scrollbar li", { hasText: "Beta" }).count(); if (!open) { await page.locator("aside ul.sidebar-scrollbar li", { hasText: "Alpha" }).first().locator("button").first().click(); await page.waitForTimeout(500); }
console.log("with children", await names());
await dragTo("Beta", "Zeta", 0.1);
await page.waitForSelector("aside ul.sidebar-scrollbar a[href^='/dashboard/lists/']"); await page.waitForTimeout(1500);
r = await api(`/api/v1/lists/${Bb}`); assert.equal(r.data.parentId ?? null, null);
console.log("back to root", await names());
assert.equal((await names())[0], "Beta");
// 不能把父清單放進自己的子清單
await dragTo("Alpha", "Child", 0.5).catch(() => {});
r = await api(`/api/v1/lists/${A}`); assert.equal(r.data.parentId ?? null, null); console.log("cycle blocked");

// 精簡側欄
await page.click("#cx-compact-toggle"); await page.waitForTimeout(300);
const nav = await ev(() => { const ul = document.querySelector("aside > div:first-child > ul"); return [getComputedStyle(ul).display, getComputedStyle(ul.querySelector("a span.truncate")).display, ul.getBoundingClientRect().height]; });
console.log("compact nav", nav); assert.equal(nav[0], "flex"); assert.equal(nav[1], "none"); assert.ok(nav[2] < 60);
await page.screenshot({ path: "s2.png" });

// 寬度
const w0 = await ev(() => document.querySelector("aside").getBoundingClientRect().width);
const h = await page.locator("#cx-resize").boundingBox();
await page.mouse.move(h.x + 4, 300); await page.mouse.down(); await page.mouse.move(h.x + 104, 300, { steps: 5 }); await page.mouse.up();
const w1 = await ev(() => document.querySelector("aside").getBoundingClientRect().width);
console.log("width", w0, "->", w1); assert.ok(Math.abs(w1 - w0 - 100) < 6);
await page.reload(); await page.waitForSelector("aside ul.sidebar-scrollbar"); await page.waitForTimeout(800);
assert.ok(Math.abs((await ev(() => document.querySelector("aside").getBoundingClientRect().width)) - w1) < 2);
assert.equal(await ev(() => document.documentElement.classList.contains("cx-compact")), true);
await page.mouse.move(700, 500); await page.screenshot({ path: "s3.png", clip: { x: 0, y: 60, width: 400, height: 290 } });
// 清單圖示：右鍵 emoji → 選 Lucide 圖示 → 重新整理後還在 → 改回 emoji
const emojiOf = (name) => page.locator("aside ul.sidebar-scrollbar li", { hasText: name }).first().locator("span.text-lg");
await emojiOf("Zeta").click({ button: "right" }); await page.waitForSelector("#cx-icon-picker button[title]");
await page.fill("#cx-icon-picker input", "film"); await page.waitForTimeout(200);
await page.screenshot({ path: "picker.png", clip: { x: 0, y: 0, width: 520, height: 520 } });
await page.click('#cx-icon-picker button[title="film"]'); await page.waitForTimeout(600);
const shown = () => emojiOf("Zeta").evaluate((s) => [s.dataset.cxIcon ?? null, getComputedStyle(s, "::before").maskImage || getComputedStyle(s, "::before").webkitMaskImage]);
console.log("icon picker", await shown()); assert.equal((await shown())[0], "film"); assert.match((await shown())[1], /icons\/film\.svg/);
r = await api("/cortex-ext/icons/film.svg"); assert.equal(r.status, 200);
r = await api("/cortex-ext/icons/..%2Fserver.svg"); assert.notEqual(r.status, 200);
r = await api("/cortex-ext/api/list-icons", "PUT", { icons: { x: "../../etc" } }); assert.equal(r.status, 400);
await page.reload(); await page.waitForSelector("aside ul.sidebar-scrollbar a[href^='/dashboard/lists/']"); await page.waitForTimeout(1500);
assert.equal((await shown())[0], "film");
await page.goto(B + "/dashboard/lists/" + Z); await page.waitForSelector("main span.size-16"); await page.waitForTimeout(1500);
assert.equal(await ev(() => document.querySelector("main span.size-16").dataset.cxIcon), "film");
const rowH = (n) => page.locator("aside ul.sidebar-scrollbar li", { hasText: n }).first().evaluate((l) => l.getBoundingClientRect().height);
console.log("row heights", await rowH("Zeta"), await rowH("Beta")); assert.equal(await rowH("Zeta"), await rowH("Beta"));
await page.screenshot({ path: "icon.png", clip: { x: 0, y: 0, width: 760, height: 360 } });
await emojiOf("Zeta").click({ button: "right" }); await page.click("#cx-icon-picker .cx-reset"); await page.waitForTimeout(600);
assert.equal((await shown())[0], null); console.log("icon reset ok");
await emojiOf("Zeta").click({ button: "right" }); await page.click('#cx-icon-picker button[title]'); await page.waitForTimeout(600);

// 拉到最窄：頁首搜尋列要對齊內容區，精簡導覽不能被切掉
await ev(() => localStorage.setItem("cx-sb-w", "180")); await page.reload(); await page.waitForSelector("aside ul.sidebar-scrollbar"); await page.waitForTimeout(800);
const edges = await ev(() => { const nav = document.querySelector("aside > div:first-child > ul"), last = nav.lastElementChild.getBoundingClientRect(), as = document.querySelector("aside").getBoundingClientRect();
  const t = document.querySelector("#cx-compact-toggle").getBoundingClientRect(), f = document.querySelector("aside").lastElementChild.querySelector("a,button,span") ?? document.querySelector("aside").lastElementChild;
  return { search: document.querySelector("header input").closest("div.flex-1").getBoundingClientRect().left, main: document.querySelector("main").getBoundingClientRect().left, navRight: last.right, asideRight: as.right, toggleMid: t.top + t.height / 2 }; });
console.log("narrow", edges); assert.ok(Math.abs(edges.search - edges.main) < 3); assert.ok(edges.navRight <= edges.asideRight - 15);
await page.screenshot({ path: "narrow.png", clip: { x: 0, y: 0, width: 420, height: 800 } });
// 未登入不能讀寫順序
await page.context().clearCookies();
r = await api("/cortex-ext/api/list-order"); assert.equal(r.status, 401); console.log("unauth 401");
console.log("ALL PASS");
await browser.close();

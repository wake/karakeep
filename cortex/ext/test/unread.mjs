// 新進／已讀：新書籤不必重新整理就出現、未讀記號與標題數字、沒有焦點時不算已讀、看過後存到伺服器
import { chromium } from "playwright";
import assert from "node:assert/strict";
const B = "http://web:3000";
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "zh-TW" })).newPage();
page.on("pageerror", (e) => console.log("PAGEERROR", e.message));
const ev = (fn, arg) => page.evaluate(fn, arg);
const api = (url, method = "GET", body) => ev(async ([url, method, body]) => {
  const r = await fetch(url, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) });
  return { status: r.status, data: await r.json().catch(() => null) };
}, [url, method, body]);
const marks = () => ev(() => [...document.querySelectorAll("[data-cx-unread]")].map((c) => c.dataset.cxUnread).sort().join(","));
const until = async (what, fn, ms) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (await fn()) return console.log(`ok  ${what} (${((Date.now() - t0) / 1000).toFixed(1)}s)`); await page.waitForTimeout(500); }
  await page.screenshot({ path: "unread-fail.png" });
  assert.fail(`${what}: 等了 ${ms / 1000}s；記號=[${await marks()}] 標題=${await page.title()}`);
};

await page.goto(B + "/signin");
console.log("signup", (await api("/api/auth/sign-up/email", "POST", { name: "t", email: "u@example.com", password: "testtest12" })).status);
await api("/api/v1/bookmarks", "POST", { type: "text", text: "old one" });
await page.goto(B + "/dashboard/bookmarks");
await page.waitForSelector('a[href^="/dashboard/preview/"]', { timeout: 30000 });
await page.waitForTimeout(2500);
assert.equal(await marks(), "", "原有的書籤不該有未讀記號");
assert.doesNotMatch(await page.title(), /^\(/);

// 長連線：經過網站的轉送層也要即時；閒置時不該自己一直觸發（檢查不會寫資料庫）
await ev(() => { window.__ev = []; const es = new EventSource("/cortex-ext/api/events"); es.onmessage = (e) => window.__ev.push(e.data); });
await page.waitForTimeout(6000);
const idle = await ev(() => window.__ev.splice(0));
console.log("閒置 6 秒收到:", idle.join(","));
assert.ok(idle.includes("ping"), "連上就該收到心跳（沒收到＝被轉送層攢住）");
assert.ok(!idle.includes("change"), "閒置時不該有變動通知");
await ev(() => { document.hasFocus = () => false; }); // 視窗沒有焦點
await api("/api/v1/bookmarks", "POST", { type: "text", text: "new A" });
await api("/api/v1/bookmarks", "POST", { type: "text", text: "new B" });
console.log("找得到頁面的資料層:", await ev(() => { const n = document.querySelector("aside"); let f = n[Object.keys(n).find((k) => k.startsWith("__reactFiber$"))]; for (; f; f = f.return) if (f.memoizedProps?.client?.invalidateQueries) return true; return false; }));
await until("新書籤自動出現並標成未讀（沒有重新整理）", async () => (await marks()) === "new,new", 4000); // 靠長連線，不是定時檢查
assert.match(await page.title(), /^\(2\) /);
await page.waitForTimeout(3000);
assert.equal(await marks(), "new,new", "沒有焦點時不該變已讀");
assert.deepEqual((await api("/cortex-ext/api/read")).data.read, []);
console.log("卡片定位", await ev(() => [...document.querySelectorAll("[data-cx-unread]")].map((c) => `${c.tagName}.${getComputedStyle(c).position} ${Math.round(c.getBoundingClientRect().width)}x${Math.round(c.getBoundingClientRect().height)}`).join(" | ")));
await page.screenshot({ path: "unread-new.png" });

await ev(() => { delete document.hasFocus; }); // 焦點回來
await until("看到後變成已讀（空心）", async () => (await marks()) === "seen,seen", 8000);
await until("標題數字消失", async () => !(await page.title()).startsWith("("), 3000);
await until("已讀存到伺服器", async () => (await api("/cortex-ext/api/read")).data.read.length === 2, 5000);
await page.screenshot({ path: "unread-seen.png" });

await page.goto(B + "/dashboard/bookmarks");
await page.waitForSelector('a[href^="/dashboard/preview/"]');
await page.waitForTimeout(2500);
assert.equal(await marks(), "", "重新載入後不該還有記號");
assert.equal((await api("/cortex-ext/api/read", "POST", { ids: "x" })).status, 400);
console.log("ALL PASS");
await browser.close();

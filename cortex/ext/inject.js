// Cortex 注入的程式。由 Karakeep 的 <head> 載入（阻擋式，所以寬度與精簡模式在第一次繪製前就套好）。
// 原則：不搬動 React 管的節點，只加 class、行內樣式、data 屬性，或把自己的元素掛在 body 底下。
(() => {
  const root = document.documentElement;
  const LS = localStorage;
  const clamp = (n, a, b) => Math.min(b, Math.max(a, n));

  // ── 第一次繪製前還原的設定（每台裝置各自記） ──
  const setWidth = (px) => {
    root.classList.toggle("cx-sb-w", !!px);
    if (px) root.style.setProperty("--cx-sb-w", px + "px");
  };
  setWidth(+LS.getItem("cx-sb-w") || 0);
  root.classList.toggle("cx-compact", LS.getItem("cx-compact") === "1");

  const el = (tag, id, html = "") => Object.assign(document.createElement(tag), { id, innerHTML: html });
  const handle = el("div", "cx-resize");
  const toggle = el("button", "cx-compact-toggle",
    '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><rect x="2" y="2.5" width="12" height="11" rx="2"/><path d="M2 6.5h12"/></svg>');
  toggle.type = "button";
  toggle.title = toggle.ariaLabel = "切換精簡側欄";
  const line = el("div", "cx-drop-line");
  const ghost = el("div", "cx-drag-ghost");

  // ── 資料：清單（Karakeep）、每個清單的書籤數（Karakeep）、順序（自己的資料庫） ──
  let lists = [], stats = new Map(), order = null, icons = {}, iconNames = null, ownedRoot = null, loadedAt = 0, loading = false;
  const api = async (url, init) => {
    const res = await fetch(url, { credentials: "same-origin", ...init });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.message ?? data.error ?? `HTTP ${res.status}`);
    return data;
  };
  const json = (method, data) => ({ method, headers: { "content-type": "application/json" }, body: JSON.stringify(data) });
  async function load() {
    if (loading) return;
    loading = true;
    try {
      const [l, s, o, ic] = await Promise.all([
        api("/api/v1/lists"),
        api("/api/trpc/lists.stats"),
        order ? null : api("/cortex-ext/api/list-order").catch(() => ({ order: [] })),
        order ? null : api("/cortex-ext/api/list-icons").catch(() => ({ icons: {} })),
      ]);
      lists = l.lists.filter((x) => !x.userRole || x.userRole === "owner");
      stats = new Map(s.result.data.json.stats);
      if (o) order = o.order;
      if (ic) icons = ic.icons;
      loadedAt = Date.now();
      apply();
    } catch { /* 沒登入或暫時失敗：維持 Karakeep 原本的樣子 */ } finally { loading = false; }
  }

  const idOf = (a) => a.getAttribute("href").split("/").pop();
  const parentOf = (l) => l.parentId ?? null;
  // 和畫面一致的順序：先照存下來的順序，沒排過的照名稱（Karakeep 原本的排法）
  function sortedIds() {
    const pos = new Map((order ?? []).map((id, i) => [id, i]));
    return lists
      .slice()
      .sort((a, b) => (pos.get(a.id) ?? Infinity) - (pos.get(b.id) ?? Infinity) || a.name.localeCompare(b.name))
      .map((l) => l.id);
  }
  function total(id, kids) {
    return (kids.get(id) ?? []).reduce((n, c) => n + total(c, kids), stats.get(id) ?? 0);
  }

  // ── 每次畫面變動後重新套用（便宜：只看側欄） ──
  function apply() {
    const aside = document.querySelector("aside.w-60");
    const shown = aside && aside.offsetParent !== null;
    const box = shown && aside.getBoundingClientRect();
    const ul = shown ? aside.querySelector("ul.sidebar-scrollbar") : null;
    handle.style.display = shown ? "" : "none";
    toggle.style.display = ul ? "" : "none";
    if (shown) handle.style.left = box.right + "px";
    ownedRoot = ul?.querySelector(":scope > div:not([data-state])") ?? null;
    if (!ul) return;
    toggle.style.left = box.right - 44 + "px";
    // 和版本那一列的文字垂直置中（那一列上方有分隔線與內距，不算進去）
    const foot = aside.lastElementChild, fr = foot.getBoundingClientRect(), pad = parseFloat(getComputedStyle(foot).paddingTop) || 0;
    toggle.style.top = fr.top + pad + (fr.height - pad) / 2 - 14 + "px";
    for (const a of aside.querySelectorAll(":scope > div:first-child > ul > li a")) a.title ||= a.textContent.trim();
    if (!ownedRoot || !order) return;
    // 清單頁的大圖示
    const here = location.pathname.match(/^\/dashboard\/lists\/([^/]+)$/)?.[1];
    setIcon(document.querySelector("main span.size-16.text-4xl"), here && icons[here]);

    const pos = new Map(order.map((id, i) => [id, i]));
    const kids = new Map();
    for (const l of lists) kids.set(parentOf(l), [...(kids.get(parentOf(l)) ?? []), l.id]);
    ownedRoot.classList.add("cx-kids");
    for (const a of ownedRoot.querySelectorAll('a[href^="/dashboard/lists/"]')) {
      const id = idOf(a), li = a.closest("li"), wrap = li.parentElement;
      wrap.style.order = pos.get(id) ?? 100000;
      wrap.parentElement.classList.add("cx-kids");
      // 父清單的數字改成含所有子清單。shortcut: 同一筆書籤同時在父子清單會算兩次，要精確得由伺服器去重。
      const emoji = li.querySelector("span.text-lg");
      setIcon(emoji, icons[id]);
      if (emoji) emoji.title = "右鍵更換圖示";
      const count = li.querySelector("span.font-light");
      if (count && kids.has(id) && stats.size) count.dataset.cxTotal = total(id, kids);
      else if (count) delete count.dataset.cxTotal;
    }
  }

  // ── 清單圖示：Karakeep 只有 emoji，這裡可以另外指定一個 Lucide 圖示（存自己的資料庫） ──
  function setIcon(span, name) {
    if (!span) return;
    if (!name) return delete span.dataset.cxIcon;
    span.dataset.cxIcon = name;
    span.style.setProperty("--cx-icon", `url(/cortex-ext/icons/${name}.svg)`);
  }
  const picker = el("div", "cx-icon-picker", '<input type="search" placeholder="搜尋 Lucide 圖示（英文，例如 film、book）" aria-label="搜尋圖示"><div></div>');
  const closePicker = () => { picker.style.display = "none"; picker.dataset.id = ""; };
  function renderPicker() {
    const q = picker.firstChild.value.trim().toLowerCase();
    const hits = (iconNames ?? []).filter((n) => n.includes(q)).slice(0, 144);
    picker.lastChild.replaceChildren(
      Object.assign(el("button", ""), { type: "button", textContent: "改回 emoji", className: "cx-reset", onclick: () => choose(null) }),
      ...hits.map((n) => {
        const b = Object.assign(el("button", ""), { type: "button", title: n, ariaLabel: n, onclick: () => choose(n) });
        b.style.setProperty("--cx-icon", `url(/cortex-ext/icons/${n}.svg)`);
        return b;
      }),
    );
  }
  async function choose(name) {
    const id = picker.dataset.id, next = { ...icons };
    if (name) next[id] = name; else delete next[id];
    closePicker();
    try { await api("/cortex-ext/api/list-icons", json("PUT", { icons: next })); } catch (e) { return alert("圖示儲存失敗：" + e.message); }
    icons = next;
    apply();
  }
  picker.firstChild.addEventListener("input", renderPicker);
  document.addEventListener("contextmenu", async (e) => {
    const span = e.target instanceof Element && e.target.closest("span.text-lg");
    const a = span && ownedRoot?.contains(span) && span.closest("li")?.querySelector('a[href^="/dashboard/lists/"]');
    if (!a) return;
    e.preventDefault();
    iconNames ??= await api("/cortex-ext/icons.json").catch(() => []);
    picker.dataset.id = idOf(a);
    Object.assign(picker.style, { display: "", left: clamp(e.clientX, 8, innerWidth - 348) + "px", top: clamp(e.clientY, 8, innerHeight - 348) + "px" });
    picker.firstChild.value = "";
    renderPicker();
    picker.firstChild.focus();
  });
  document.addEventListener("pointerdown", (e) => { if (picker.dataset.id && !picker.contains(e.target)) closePicker(); }, true);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && picker.dataset.id) closePicker(); });

  // ── 側欄寬度 ──
  handle.addEventListener("pointerdown", (e) => {
    const aside = document.querySelector("aside.w-60");
    if (!aside) return;
    handle.setPointerCapture(e.pointerId);
    root.classList.add("cx-resizing");
    const left = aside.getBoundingClientRect().left;
    let w = 0;
    const move = (ev) => { w = clamp(Math.round(ev.clientX - left), 180, 520); setWidth(w); apply(); };
    const up = () => {
      handle.removeEventListener("pointermove", move);
      root.classList.remove("cx-resizing");
      if (w) LS.setItem("cx-sb-w", w);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up, { once: true });
    handle.addEventListener("pointercancel", up, { once: true });
  });
  handle.addEventListener("dblclick", () => { LS.removeItem("cx-sb-w"); setWidth(0); apply(); });
  toggle.addEventListener("click", () => { LS.setItem("cx-compact", root.classList.toggle("cx-compact") ? "1" : "0"); apply(); });

  // ── 拖曳清單：改順序（存自己的資料庫）與改階層（改 Karakeep 真正的 parent） ──
  let drag = null;
  const clearMark = () => { line.style.display = "none"; document.querySelector(".cx-drop-inside")?.classList.remove("cx-drop-inside"); };
  function endDrag() { drag = null; clearMark(); ghost.style.display = "none"; root.classList.remove("cx-dragging"); }

  document.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || !ownedRoot || !order || !(e.target instanceof Element) || e.target.closest("button")) return;
    const li = e.target.closest("li");
    const a = li && ownedRoot.contains(li) && li.querySelector('a[href^="/dashboard/lists/"]');
    if (a) drag = { id: idOf(a), href: a.href, wrap: li.parentElement, name: a.textContent.trim(), x: e.clientX, y: e.clientY, on: false, target: null };
  });
  // 連結本身的原生拖曳會吃掉後續的 pointer 事件
  document.addEventListener("dragstart", (e) => { if (drag) e.preventDefault(); }, true);
  document.addEventListener("pointermove", (e) => {
    if (!drag) return;
    if (!drag.on) {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 6) return;
      drag.on = true;
      root.classList.add("cx-dragging");
      getSelection()?.removeAllRanges();
      ghost.textContent = drag.name;
      ghost.style.display = "";
    }
    ghost.style.left = e.clientX + 12 + "px";
    ghost.style.top = e.clientY + 8 + "px";
    clearMark();
    drag.target = null;
    const li = document.elementFromPoint(e.clientX, e.clientY)?.closest("li");
    const a = li && ownedRoot?.contains(li) && !drag.wrap.contains(li) && li.querySelector('a[href^="/dashboard/lists/"]');
    if (!a) return;
    const r = li.getBoundingClientRect(), f = (e.clientY - r.top) / r.height;
    // 上緣＝排到它前面、下緣＝排到它後面、中間＝放進去當子清單
    const zone = f < 0.28 ? "before" : f > 0.72 ? "after" : "inside";
    drag.target = { id: idOf(a), zone };
    if (zone === "inside") return li.classList.add("cx-drop-inside");
    Object.assign(line.style, { display: "", left: r.left + "px", width: r.width + "px", top: (zone === "before" ? r.top : r.bottom) - 1 + "px" });
  });
  document.addEventListener("pointercancel", endDrag);
  document.addEventListener("pointerup", (e) => {
    if (!drag) return;
    const d = drag;
    endDrag();
    if (!d.on) return;
    // 放開後瀏覽器還會送一次 click，別讓它變成點進清單
    const stop = (ev) => { ev.preventDefault(); ev.stopPropagation(); };
    addEventListener("click", stop, { capture: true, once: true });
    setTimeout(() => removeEventListener("click", stop, true), 0);
    // 往上拖出頁面（Mac App 裡上面就是分頁列）：開成新分頁
    if (e.clientY < 0) return void window.open(d.href);
    if (d.target) drop(d.id, d.target.id, d.target.zone);
  });

  async function drop(id, targetId, zone) {
    const by = new Map(lists.map((l) => [l.id, l]));
    const me = by.get(id), target = by.get(targetId);
    if (!me || !target) return;
    const parent = zone === "inside" ? targetId : parentOf(target);
    // 不能搬進自己的子孫底下（收合起來的子孫不在畫面上，所以用資料再查一次）
    for (let p = parent; p; p = parentOf(by.get(p) ?? {})) if (p === id) return;
    const all = sortedIds();
    const sibs = all.filter((x) => x !== id && parentOf(by.get(x)) === parent);
    sibs.splice(zone === "inside" ? sibs.length : sibs.indexOf(targetId) + (zone === "after" ? 1 : 0), 0, id);
    const next = all.filter((x) => !sibs.includes(x)).concat(sibs);
    const moved = parentOf(me) !== parent;
    try {
      if (moved) await api(`/api/v1/lists/${id}`, json("PATCH", { parentId: parent }));
      await api("/cortex-ext/api/list-order", json("PUT", { order: next }));
    } catch (e) {
      return alert("清單搬移失敗：" + e.message);
    }
    order = next;
    me.parentId = parent;
    // shortcut: 階層變了要讓 Karakeep 自己重畫樹，從外面叫不動它，所以整頁重新載入；只改順序不用。
    if (moved) location.reload();
    else apply();
  }

  // ── 啟動 ──
  let timer = 0;
  function changed() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      apply();
      if (ownedRoot && Date.now() - loadedAt > 4000) load();
    }, 80);
  }
  function start() {
    document.body.append(handle, toggle, line, ghost, picker);
    endDrag();
    closePicker();
    new MutationObserver(changed).observe(document.body, { childList: true, subtree: true, characterData: true });
    addEventListener("resize", apply);
    changed();
  }
  if (document.body) start();
  else document.addEventListener("DOMContentLoaded", start);
})();

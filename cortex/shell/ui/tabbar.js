// 分頁列只畫畫面；分頁狀態在 Rust 那邊，變了就呼叫 render()。
const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args);
const el = (tag, props) => Object.assign(document.createElement(tag), props);

// 拖曳排序：按住分頁左右拖，被拖的分頁貼著游標走，中心進到別的分頁就跟它換位置，其他分頁滑過去。
// 不用 HTML5 拖放（Tauri 內建的拖放處理會攔），也不看游標的上下位置——拖出分頁列還是算。
let order = []; // 目前的分頁 id 順序；送出搬移後先自己改，免得重畫回來之前重複送
let drag = null; // { id, grab: 按下時游標離分頁左緣多遠, start, x, moved }
const SLIDE = { duration: 150, easing: "ease-out" };
const tabsEl = document.getElementById("tabs");
const dragged = () => drag && [...tabsEl.children].find((t) => t.dataset.id === drag.id);
const follow = (tab) => { tab.classList.add("dragging"); tab.style.transform = `translateX(${drag.x - drag.grab - tab.offsetLeft}px)`; };

window.render = ({ ids, titles, active }) => {
  const was = new Map([...tabsEl.children].map((t) => [t.dataset.id, t.getBoundingClientRect().left]));
  order = ids;
  // 標題來自遠端頁面，一律 textContent，不拼 HTML。
  tabsEl.replaceChildren(...titles.map((title, index) => {
    const tab = el("div", { className: "tab" });
    tab.dataset.id = ids[index];
    tab.setAttribute("aria-selected", String(index === active));
    tab.onpointerdown = (e) => {
      if (e.button === 0 && !e.target.closest(".x")) drag = { id: ids[index], grab: e.clientX - tab.offsetLeft, start: e.clientX, x: e.clientX, moved: false };
    };
    tab.onauxclick = (e) => { if (e.button === 1) invoke("tab_close", { index }); }; // 中鍵關分頁
    tab.append(
      el("button", { type: "button", className: "name", role: "tab", textContent: title, title, onclick: () => invoke("tab_select", { index }) }),
      el("button", { type: "button", className: "x", textContent: "×", ariaLabel: `關閉 ${title}`, onclick: () => invoke("tab_close", { index }) }),
    );
    return tab;
  }));
  // 位置變了的分頁從原本看到的地方滑到新位置；被拖的那個不滑，繼續貼著游標。
  for (const tab of tabsEl.children) {
    if (drag?.moved && tab.dataset.id === drag.id) { follow(tab); continue; }
    const shift = was.get(tab.dataset.id) - tab.getBoundingClientRect().left;
    if (shift) tab.animate([{ transform: `translateX(${shift}px)` }, { transform: "none" }], SLIDE);
  }
};

addEventListener("pointermove", (e) => {
  const tab = dragged();
  if (!tab) return;
  drag.x = e.clientX;
  if (!drag.moved && Math.abs(drag.x - drag.start) < 4) return; // 手抖不算拖
  drag.moved = true;
  follow(tab);
  const center = drag.x - drag.grab + tab.offsetWidth / 2;
  const to = [...tabsEl.children].findIndex((t) => center >= t.offsetLeft && center < t.offsetLeft + t.offsetWidth);
  const from = order.indexOf(drag.id);
  if (to < 0 || to === from) return;
  invoke("tab_move", { from, to });
  order.splice(to, 0, order.splice(from, 1)[0]);
});
const drop = () => {
  const tab = drag?.moved && dragged();
  drag = null;
  if (!tab) return;
  tab.animate([{ transform: tab.style.transform }, { transform: "none" }], SLIDE); // 放開後滑回自己的格子
  tab.style.transform = "";
  tab.classList.remove("dragging");
};
addEventListener("pointerup", drop);
addEventListener("pointercancel", drop);

document.getElementById("new").onclick = () => invoke("tab_new");
invoke("tabs_state").then(window.render);

// 尋找列：⌘F 由殼呼叫 findOpen()，⌘G／⌘⇧G 呼叫 findStep()。
const find = document.getElementById("find");
window.findOpen = () => { find.hidden = false; find.focus(); find.select(); };
window.findStep = (back) => { if (find.value) invoke("find", { text: find.value, back }); };
find.onkeydown = (e) => {
  if (e.isComposing) return; // 注音／拼音選字中的 Enter 不算
  if (e.key === "Enter") window.findStep(e.shiftKey);
  if (e.key === "Escape") { find.hidden = true; invoke("find_done"); }
};

// 從頁面把連結拖到分頁列：開成新分頁。網址怎麼處理由 Rust 那邊決定（只有 Cortex 的才開在這裡）。
addEventListener("dragover", (e) => {
  if (![...e.dataTransfer.types].some((t) => t === "text/uri-list" || t === "text/plain")) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = "link";
});
addEventListener("drop", (e) => {
  e.preventDefault();
  const text = e.dataTransfer.getData("text/uri-list") || e.dataTransfer.getData("text/plain");
  const url = text.split(/\r?\n/).map((l) => l.trim()).find((l) => /^https?:\/\//.test(l));
  if (url) invoke("tab_open", { url });
});

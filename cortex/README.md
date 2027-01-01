# cortex

這個 fork 是 `cortex.mserv.app` 用的 Karakeep。

## 分支

| 分支 | 內容 |
|---|---|
| `main` | 跟上游 `karakeep-app/karakeep` 的 `main` 一致，不放自己的東西 |
| `cortex` | 某一個上游發行版（tag）加上我們自己的 commit，正式站從這裡建置 |

`cortex` 上的每一個功能是一個 commit，升級時整串重新疊到新的 tag 上。

## 怎麼寫修改

Karakeep 的 plugin（`packages/plugins`）只涵蓋儲存、搜尋、佇列、限流、向量庫，能用它做的就用它。
其他的照這個規則，讓升級時的衝突面最小：

- 自己的程式放在名稱是 `cortex` 的目錄下的新檔案（例如 `apps/web/server/cortex/`）。
- 上游的檔案只插入 import 與一行呼叫，不改寫既有邏輯。
- 設定用自己的環境變數，在自己的檔案裡讀 `process.env`，不動 `packages/shared/config.ts`。

## 目前的修改

### LINE 登入（綁定既有帳號）

流程：密碼登入 → 設定 → 使用者資訊 → 綁定 LINE → 之後登入頁可以用 LINE 登入。
沒綁定過的 LINE 帳號不能登入，也不會建立新使用者。
每次綁定或用 LINE 登入，頭像都會換成 LINE 的頭像（存的是 LINE 的圖片網址）。

| 檔案 | 性質 |
|---|---|
| `apps/web/server/cortex/line.ts` | 新檔：LINE 的 OAuth 設定、放行的端點、綁定規則 |
| `apps/web/components/settings/cortex/LineLink.tsx` | 新檔：設定頁的綁定／解除綁定 |
| `apps/web/server/auth.ts` | 上游檔案，五處插入（import、放行端點、provider、綁定規則、帳號建立後的 hook） |
| `apps/web/app/settings/info/page.tsx` | 上游檔案，三行插入 |

環境變數：`LINE_CHANNEL_ID`、`LINE_CHANNEL_SECRET`（兩個都有才啟用）、`OAUTH_PROVIDER_NAME=LINE`（登入按鈕的文字）。
LINE 後台的回呼網址：`<NEXTAUTH_URL>/api/auth/callback/custom`。

## 升級上游

```sh
cortex/update.sh v0.37.0        # 把 cortex 的 commit 疊到新的 tag 上，有衝突就在這裡解
git push --force-with-lease origin cortex
```

然後在 mserv 上：把 `/srv/cortex/docker-compose.yml` 換成新版的官方檔、改 `.env` 的 `KARAKEEP_VERSION`，再跑 `/srv/cortex/build.sh`。

`main` 要同步的話：`gh repo sync wake/karakeep`。

### 注入層（cortex/ext）——新功能預設放這裡

**規則**：新功能與介面調整一律用「注入 script/css＋自己的資料庫」，不改 Karakeep 的原始碼與資料庫結構。例外只有兩種：(1) 無法從外部改變的後端流程（例如登入）；(2) 從注入面處理會造成運算或影響過大。

- `cortex/ext/inject.js`、`inject.css`：由網站的 `<head>` 載入。只加 class、行內樣式、data 屬性，或把自己的元素掛在 body 底下，不搬動 React 管的節點。
- `cortex/ext/server.mjs`：旁掛服務（Node 內建 http 與 sqlite，沒有套件）。送出上面兩個檔，並保存 Karakeep 沒有的資料到自己的 SQLite（目前只有每個使用者的清單順序）。使用者身分是把 cookie 原樣拿去問 Karakeep。
- 上游只有兩處接點：`apps/web/app/layout.tsx` 的 `<head>`（載入兩個檔）、`apps/web/next.config.mjs` 的 `rewrites`（把 `/cortex-ext/*` 轉給旁掛服務）。
- 目前的功能：按鈕的手指游標、側欄寬度可拖、精簡側欄（上方導覽排成一列圖示）、清單拖曳排序、拖曳改階層（改的是 Karakeep 真正的 parent）、父清單數字含子清單、清單可改用 Lucide 圖示、把清單往上拖出頁面開新分頁。
- **Lucide 圖示檔**不進 repo（6 MB）：在 mserv 執行 `curl -sL https://registry.npmjs.org/lucide-static/-/lucide-static-0.501.0.tgz | tar xz`，把 `package/icons` 放到 `/srv/cortex/ext/lucide/icons`。版本和網站用的 lucide-react 對齊。清單圖示在「編輯清單」的圖示彈出層裡切到 Lucide 分頁更換（新增清單時還沒有 id，沒有這個分頁），選擇存在 `list_icon` 表。
- **部署**：`scp cortex/ext/{server.mjs,inject.js,inject.css} mserv:/srv/cortex/ext/`，改 js/css 立即生效；改 `server.mjs` 要 `docker compose restart cortex-ext`。不用重建映像檔。
- **測試**：`cortex/ext/test/`，在 mserv 起一個不對外的臨時站，用 Playwright 跑 `sidebar.mjs`（把兩個檔放到 mserv 的 `/tmp/cxtest/`，檔名 `t.mjs`、`run.sh`，執行 `sh run.sh`）。
- 沒搬進注入層的：LINE 登入（例外 1）；站名替換與 logo（要在第一次繪製前就正確，從外面改會閃，且圖示是靜態檔）。

### 名稱與 logo

- **logo**：`cortex/brand/mark-*.svg` 是原始檔，`python3 cortex/brand/build.py <名稱>` 產生 favicon 與各尺寸圖示，直接蓋掉上游在 `apps/web/public/`、`apps/web/app/apple-icon.png` 的檔案（產物要 commit）。頁首與登入頁的標誌是元件 `apps/web/components/cortex/CortexLogo.tsx`（深淺色各一組顏色），`KarakeepIcon.tsx` 改成轉出它。
- **站名**：`cortex/brand/rename.sh` 在建映像檔時把畫面上的 Karakeep 換成 Cortex，`docker/Dockerfile` 多兩行呼叫它；原始碼本身不改。

### Mac 桌面程式

`cortex/shell/`：Tauri 2 的分頁殼，載入正式站，說明見該目錄的 README。和網頁程式無關，不進映像檔。

### Chrome 擴充功能的下載點

側欄底部（版本列右側、切換鈕左邊）有一顆 Chrome 圖示，點了下載 `/cortex-ext/cortex-extension.zip`（登入後才給）。
檔案不進 repo，來源是 `wake/cortex-browser` 的建置產物。更新方式：

```bash
cd ~/Workspace/wake/cortex-browser/apps/browser-extension && pnpm build
mkdir -p /tmp/cx && rm -rf /tmp/cx/* && cp -R dist /tmp/cx/cortex-extension
(cd /tmp/cx && zip -qr cortex-extension.zip cortex-extension)
scp /tmp/cx/cortex-extension.zip mserv:/srv/cortex/ext/
```

安裝：解壓縮，在 `chrome://extensions` 開啟開發人員模式，「載入未封裝項目」選解開的資料夾。
Chrome 不允許網站直接安裝商店以外的擴充功能，所以只能做到下載。

### 新進／已讀

- 旁掛服務 `GET|POST /cortex-ext/api/read`：`{base, read:[書籤 id]}`。`base` 是該使用者第一次問的時間，之前的書籤都算已讀；`POST {ids}` 加入已讀（只留最近 5000 筆）。
- 即時通知：`GET /cortex-ext/api/events`（SSE）。旁掛服務每 0.3 秒看 Karakeep 資料庫檔（唯讀掛在 `/karakeep`）的修改時間與大小，有變動就送 `change`（每 0.5 秒最多一次），每 15 秒送 `ping`。頁面收到 `change` 才去查。
- `inject.js` 最後一段：收到通知時（備援：長連線活著每 60 秒，否則每 15 秒）看最新的書籤（最多 200 筆），有新的就請頁面的 React Query client 重抓書籤查詢（從 DOM 的 fiber 找到它；找不到時退回發「視窗回到前景」的事件，那要等資料過期，最慢約一分鐘）。
- 未讀的卡片加 `data-cx-unread="new"`（實心點）；視窗有焦點、卡片過半在畫面上約 1.4 秒就算已讀，變成 `seen`（空心點），換頁後消失。
- 未讀數寫在標題最前面「(3) 頁名 | 站名」。Mac 殼（0.1.8 起）讀這個數字顯示在 Dock，分頁列上不顯示。
- 測試：`cortex/ext/test/unread.mjs`（用法同 `sidebar.mjs`；`EXT=<目錄> sh run.sh` 可以掛還沒上線的檔案）。

### 外部匯入（`cortex/ext/ingest.mjs`）

讓別的工具（目前是 Meta 的 Muse）把 Facebook、Threads「已儲存」的匯出打進來。

- `POST /cortex-ext/api/ingest/<密鑰>`：內容是 JSON，接受匯出檔的原樣（`facebook_saved.json`、`threads_saved.json`），或把兩份放在 `{ "facebook": …, "threads": … }` 底下。回應有 `message` 一句話說明收了幾筆。
- `GET` 同一個網址：看各狀態的筆數與最近的失敗。
- 依網址去重，所以每次都送完整匯出也沒關係，只有新的會排入。
- 排入後每 20 秒存一筆（`INGEST_INTERVAL_MS`），主機負載高過 `INGEST_MAX_LOAD` 時暫停。
- 存成 LINK 書籤：建立時間用匯出的儲存時間（Threads 只有發文時間），加來源標籤 `facebook`／`threads`，匯出的分類變成「Facebook」父清單底下的清單。
- Facebook、Threads、Instagram 的網址要登入才看得到，所以把匯出帶來的內文做成一頁 HTML 當 `precrawledArchiveId`，Karakeep 不會去抓網頁。其他網址照常抓，匯出的文字放備註。
- 設定在 `/srv/cortex/.env`：`INGEST_SECRET`（網址裡的密鑰，至少 24 字元）與 `INGEST_API_KEY`（Karakeep 的 API key，書籤存到它的使用者名下）。兩個都有值才啟用，否則一律回 404。密鑰只能新增書籤，要換就改 `.env` 後 `docker compose up -d cortex-ext`。
- 測試：`EXT=<目錄> sh cortex/ext/test/ingest.sh`（臨時測試站，同 `run.sh`）。

### 自己送進來的頁面一律用閱讀模式（`apps/workers/workers/cortex/readerView.ts`）

書籤帶 `precrawledArchiveId`（擴充功能的區塊擷取、外部匯入的貼文）時，內容是我們自己給的。上游依段落長短判定「像不像文章」，社群貼文每行都短會被判成不像，預覽就預設顯示螢幕截圖。這裡在爬蟲存判定結果前把它改成可閱讀。上游檔案只多一行 import 與一處呼叫（`crawlerWorker.ts`）。

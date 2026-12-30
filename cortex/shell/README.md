# shell：Cortex 的分頁桌面程式

macOS 桌面程式（Rust／Tauri 2），載入 `https://cortex.mserv.app/`，可以開多個分頁。
只載入遠端網址：不打包內容、不存憑證、頁面拿不到任何殼的權限。照 `wake/ledger` 的 `shell/` 改的，踩過的問題記在 mlab 的 `~/.claude/notes/mac-app-pwa.md`。

## 建置與安裝

需要 rustup（含 `aarch64-apple-darwin` 與 `x86_64-apple-darwin` 兩個 target）與 Node。

```bash
cd cortex/shell
cargo test
npx @tauri-apps/cli@2 build --target universal-apple-darwin   # 通用版（Apple Silicon＋Intel）
cd target/universal-apple-darwin/release/bundle/macos
rm -rf /Applications/"Cortex.app" && cp -R "Cortex.app" /Applications/                                      # a26
tar cf - "Cortex.app" | ssh air19 'rm -rf /Applications/"Cortex.app" && tar xf - -C /Applications'          # a19
```

版本號在 `Cargo.toml` 與 `tauri.conf.json` 兩處（要一起改），顯示在選單「Cortex → About」。
沒有付費簽章（自用）；用 `cp`／`tar` 搬的不帶隔離標記，直接能開。

## 用法

| 快捷鍵 | 動作 |
|---|---|
| ⌘T／⌘W／⌘⇧T | 新分頁（Cortex首頁）／關閉分頁／重新開啟剛關的分頁；關掉最後一個會結束程式，下次從它開 |
| ⌘1–⌘8、⌘9 | 跳到第 N 個／最後一個分頁 |
| ⌘⌥→／⌘⌥←、⌘⇧]／⌘⇧[、⌃Tab／⌃⇧Tab | 下一個／上一個分頁 |
| ⌘R／⌘⇧R | 重新載入／不用快取重新載入 |
| ⌘[／⌘]、兩指左右滑、滑鼠側鍵 | 上一頁／下一頁 |
| ⌘=／⌘-／⌘0 | 放大／縮小／實際大小（每個分頁各自記，不存檔） |
| ⌘F、⌘G／⌘⇧G | 在頁面中尋找（分頁列右邊出現輸入框；Enter 下一個、⇧Enter 上一個、Esc 關閉） |
| ⌘P、⌘⌥I | 列印、開發者工具 |
| ⌘＋點或中鍵點連結 | Cortex網址開成背景分頁；其他網址交給系統預設瀏覽器 |
| 中鍵點分頁 | 關閉該分頁 |
| 按住分頁左右拖 | 調整分頁順序（順序會存檔） |

沒做：網址列、書籤、歷史紀錄、下載管理、多視窗。

分頁與各自的網址記在 `~/Library/Application Support/app.mserv.cortex/tabs.json`，啟動時還原。

## 結構

- `src/main.rs`：全部邏輯。一個視窗、上面一條本機的分頁列（`ui/`）、下面每個分頁一個網頁視圖。
  用的是 Tauri 的 `unstable` 多視圖功能，升級 Tauri 時留意。
- `ui/`：分頁列，中性灰階配 logo 的靛紫，明暗跟系統。
- 分頁標題取自頁面標題「頁名 | 站名」的頁名。
- 圖示：原始檔是 Icon Composer 格式的 `icons/AppIcon.icon/`（白底＋一層 SVG，畫在 1024 座標系；不畫底板、圓角、陰影，那些由系統畫）。改完跑 `zsh icons/build-icon.sh`（需要 Xcode 26 以上），產生 `Assets.car`（macOS 26 以後，由 `Info.plist` 的 `CFBundleIconName` 讀）與 `icon.icns`（舊系統）。兩種都要有：只放 icns 的話，新系統會把它縮小塞進灰色底板，在 Dock 上比別的程式小。

// Cortex的分頁殼：一個視窗，上面一條本機的分頁列，下面每個分頁一個載入Cortex的網頁視圖。
// （原生視窗分頁列沒辦法換樣式、也不能跟紅綠燈同一列，所以自己畫。）
use std::sync::Mutex;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::webview::WebviewBuilder;
use tauri::window::WindowBuilder;
use tauri::{AppHandle, LogicalPosition, LogicalSize, Manager, RunEvent, State, Url, Webview, WebviewUrl, WindowEvent};

const HOME: &str = "https://cortex.mserv.app/";
const TITLE: &str = "Cortex";
const BAR: &str = "tabbar";
const BAR_HEIGHT: f64 = 40.0;

/// 注入Cortex頁面。
const REPORT: &str = r#"// ⌘＋點或中鍵點連結：WKWebView 不會自己開新分頁，轉成 window.open 讓殼在 on_new_window 接手。
const inNewTab = (e) => {
  const a = (e.metaKey || e.button === 1) && e.target.closest && e.target.closest('a[href]');
  if (a) { e.preventDefault(); e.stopPropagation(); window.open(a.href); }
};
addEventListener('click', inNewTab, true);
addEventListener('auxclick', inNewTab, true);
// 滑鼠側鍵：上一頁／下一頁（觸控板兩指左右滑由 WKWebView 自己處理，見 open_tab）。
addEventListener('mouseup', (e) => { if (e.button === 3) history.back(); else if (e.button === 4) history.forward(); });"#;

struct Tab { label: String, title: String, zoom: f64, unread: i64 }
#[derive(Default)]
struct Tabs { tabs: Vec<Tab>, active: usize, next: u32, closed: Vec<String> }
type Shared<'a> = State<'a, Mutex<Tabs>>;

/// 狀態檔在磁碟上、可被改寫：只還原Cortex自己的網址，空的就回首頁。
fn restorable(saved: Vec<String>) -> Vec<String> {
    let urls: Vec<String> = saved.into_iter().filter(|u| u.starts_with(HOME)).collect();
    if urls.is_empty() { vec![HOME.into()] } else { urls }
}

/// 網站的注入層把未讀數放在標題最前面：「(3) 頁名 | 站名」。拆成（未讀數, 其餘）。
fn split_unread(doc_title: &str) -> (i64, &str) {
    let parsed = doc_title.strip_prefix('(').and_then(|r| r.split_once(") ")).and_then(|(n, rest)| Some((n.trim_end_matches('+').parse().ok()?, rest)));
    parsed.unwrap_or((0, doc_title))
}

/// 每頁的標題是「頁名 | 站名」，分頁只顯示頁名；還沒載入就顯示程式名。
fn tab_title(doc_title: &str) -> String {
    let name = doc_title.rsplit_once(" | ").map_or(doc_title, |x| x.0).trim();
    if name.is_empty() { TITLE.into() } else { name.into() }
}

fn state_file(app: &AppHandle) -> std::path::PathBuf {
    app.path().app_config_dir().expect("config dir").join("tabs.json")
}

/// 任何變動之後都走這裡：擺好大小、只顯示作用中的分頁、重畫分頁列、存檔。
fn sync(app: &AppHandle) {
    let Some(window) = app.get_window("main") else { return };
    let (labels, titles, active) = {
        let t = app.state::<Mutex<Tabs>>();
        let t = t.lock().unwrap();
        // Dock 上的未讀數：各分頁看的是同一個帳號，取最大的那個
        let unread = t.tabs.iter().map(|x| x.unread).max().unwrap_or(0);
        let _ = window.set_badge_count((unread > 0).then_some(unread));
        (t.tabs.iter().map(|x| x.label.clone()).collect::<Vec<_>>(), t.tabs.iter().map(|x| x.title.clone()).collect::<Vec<_>>(), t.active)
    };
    let Ok(size) = window.inner_size().map(|s| s.to_logical::<f64>(window.scale_factor().unwrap_or(1.0))) else { return };
    if let Some(bar) = app.get_webview(BAR) {
        let _ = bar.set_position(LogicalPosition::new(0.0, 0.0));
        let _ = bar.set_size(LogicalSize::new(size.width, BAR_HEIGHT));
        let _ = bar.eval(format!("window.render && render({})", serde_json::json!({ "ids": labels, "titles": titles, "active": active })));
    }
    let mut urls = Vec::new();
    for (i, label) in labels.iter().enumerate() {
        let Some(view) = app.get_webview(label) else { continue };
        // 非作用中的分頁除了隱藏還要移到視窗外：隱藏的視圖仍是 AppKit 的拖放目標，
        // 疊在同一個位置會把作用中分頁的 dragover／drop 搶走（Cortex的拖曳排序因此放不下去）。
        let x = if i == active { 0.0 } else { -size.width - 100.0 };
        let _ = view.set_position(LogicalPosition::new(x, BAR_HEIGHT));
        let _ = view.set_size(LogicalSize::new(size.width, (size.height - BAR_HEIGHT).max(0.0)));
        let _ = if i == active { view.show() } else { view.hide() };
        if let Ok(url) = view.url() { urls.push(url.to_string()) }
    }
    // 一個分頁都不剩就不寫，保留上次的內容——關掉最後一個分頁等於「下次從這裡開」。
    if urls.is_empty() { return }
    let path = state_file(app);
    let _ = std::fs::create_dir_all(path.parent().unwrap());
    if let Err(e) = std::fs::write(&path, serde_json::json!({ "tabs": urls, "active": active }).to_string()) {
        eprintln!("寫不進 {}: {e}", path.display());
    }
}

fn open_tab(app: &AppHandle, url: &str) -> Result<(), Box<dyn std::error::Error>> {
    let url: Url = url.parse()?;
    let window = app.get_window("main").ok_or("沒有主視窗")?;
    let state = app.state::<Mutex<Tabs>>();
    let label = {
        let mut t = state.lock().unwrap();
        t.next += 1;
        format!("tab-{}", t.next)
    };
    let builder = WebviewBuilder::new(&label, WebviewUrl::External(url.clone()))
        .initialization_script(REPORT)
        // Tauri 內建的檔案拖放處理會把拖放事件吃掉，網頁收不到 dragover／drop（Cortex的拖曳排序會放不下去）。
        .disable_drag_drop_handler()
        .on_new_window({
            // ⌘＋點、中鍵或 target=_blank：Cortex的網址開成背景分頁（跟瀏覽器一樣不切過去）。
            let app = app.clone();
            move |url, _| {
                if !url.as_str().starts_with(HOME) {
                    // Cortex以外的連結交給系統預設瀏覽器；網址來自頁面，只放行 http(s)。
                    if matches!(url.scheme(), "http" | "https") { let _ = std::process::Command::new("open").arg(url.as_str()).spawn(); }
                } else {
                    let handle = app.clone();
                    let _ = app.run_on_main_thread(move || {
                        let current = handle.state::<Mutex<Tabs>>().inner().lock().unwrap().active;
                        if let Err(e) = open_tab(&handle, url.as_str()) { eprintln!("開不了新分頁: {e}") }
                        select(&handle, current);
                    });
                }
                tauri::webview::NewWindowResponse::Deny
            }
        })
        .on_document_title_changed(|view: Webview, doc_title| {
            let app = view.app_handle();
            if let Some(tab) = app.state::<Mutex<Tabs>>().lock().unwrap().tabs.iter_mut().find(|t| t.label == view.label()) {
                let (unread, rest) = split_unread(&doc_title);
                tab.unread = unread;
                tab.title = tab_title(rest);
            }
            sync(app);
        });
    let view = window.add_child(builder, LogicalPosition::new(0.0, BAR_HEIGHT), LogicalSize::new(100.0, 100.0))?;
    // 兩指左右滑（或巧控滑鼠單指滑）＝上一頁／下一頁：WKWebView 預設關著。
    let _ = view.with_webview(|w| unsafe {
        let _: () = objc2::msg_send![w.inner() as *mut objc2::runtime::AnyObject, setAllowsBackForwardNavigationGestures: true];
    });
    {
        let mut t = state.lock().unwrap();
        t.tabs.push(Tab { label, title: tab_title(""), zoom: 1.0, unread: 0 });
        t.active = t.tabs.len() - 1;
    }
    select(app, usize::MAX);
    Ok(())
}

/// 切到第 index 個分頁（超出範圍就維持現狀），並把鍵盤焦點交給它。
fn select(app: &AppHandle, index: usize) {
    {
        let mut t = app.state::<Mutex<Tabs>>().inner().lock().unwrap();
        if index < t.tabs.len() { t.active = index }
    }
    sync(app);
    focus_active(app);
}

/// 視窗不在前景時不動焦點：set_focus 會把整個程式拉到最前面，背景啟動時會搶走使用者的畫面。
fn focus_active(app: &AppHandle) {
    if !app.get_window("main").is_some_and(|w| w.is_focused().unwrap_or(false)) { return }
    if let Some(view) = active_view(app) { let _ = view.set_focus(); }
}

fn step(app: &AppHandle, by: isize) {
    let (active, len) = { let t = app.state::<Mutex<Tabs>>().inner().lock().unwrap(); (t.active as isize, t.tabs.len() as isize) };
    if len > 0 { select(app, (active + by).rem_euclid(len) as usize) }
}

fn close_tab(app: &AppHandle, index: usize) {
    let label = {
        let mut t = app.state::<Mutex<Tabs>>().inner().lock().unwrap();
        if index >= t.tabs.len() { return }
        if t.tabs.len() == 1 { return app.exit(0) } // 最後一個：不存檔直接結束，下次還原它
        if index < t.active || t.active == t.tabs.len() - 1 { t.active = t.active.saturating_sub(1) }
        t.tabs.remove(index).label
    };
    if let Some(view) = app.get_webview(&label) {
        if let Ok(url) = view.url() { app.state::<Mutex<Tabs>>().inner().lock().unwrap().closed.push(url.into()); }
        let _ = view.close();
    }
    select(app, usize::MAX);
}

/// 拖曳分頁排序：把第 from 個搬到第 to 個，作用中的還是原本那一個分頁。
fn move_tab(t: &mut Tabs, from: usize, to: usize) {
    if from >= t.tabs.len() || to >= t.tabs.len() { return }
    let active = t.tabs[t.active].label.clone();
    let tab = t.tabs.remove(from);
    t.tabs.insert(to, tab);
    t.active = t.tabs.iter().position(|x| x.label == active).unwrap_or(0);
}

fn active_view(app: &AppHandle) -> Option<Webview> {
    let label = { let t = app.state::<Mutex<Tabs>>().inner().lock().unwrap(); t.tabs.get(t.active).map(|x| x.label.clone()) };
    label.and_then(|l| app.get_webview(&l))
}

/// 縮放作用中的分頁；factor 給 0 表示回到 100%。
fn zoom(app: &AppHandle, factor: f64) {
    let level = {
        let mut t = app.state::<Mutex<Tabs>>().inner().lock().unwrap();
        let active = t.active;
        let Some(tab) = t.tabs.get_mut(active) else { return };
        tab.zoom = if factor == 0.0 { 1.0 } else { (tab.zoom * factor).clamp(0.5, 3.0) };
        tab.zoom
    };
    if let Some(view) = active_view(app) { let _ = view.set_zoom(level); }
}

/// 不走快取的重新載入：Tauri 只包了一般的 reload，這個要直接叫 WKWebView。
fn hard_reload(view: &Webview) {
    let _ = view.with_webview(|w| unsafe {
        let _: *mut objc2::runtime::AnyObject = objc2::msg_send![w.inner() as *mut objc2::runtime::AnyObject, reloadFromOrigin];
    });
}

// 以下指令只收分頁列的呼叫；Cortex是遠端網址，Tauri 預設就不給 IPC，這裡再擋一次。
fn from_bar(view: &Webview) -> bool { view.label() == BAR }

#[tauri::command]
fn tabs_state(view: Webview, state: Shared) -> serde_json::Value {
    if !from_bar(&view) { return serde_json::Value::Null }
    let t = state.lock().unwrap();
    serde_json::json!({ "ids": t.tabs.iter().map(|x| &x.label).collect::<Vec<_>>(), "titles": t.tabs.iter().map(|x| &x.title).collect::<Vec<_>>(), "active": t.active })
}
#[tauri::command]
fn tab_new(view: Webview, app: AppHandle) { if from_bar(&view) { let _ = open_tab(&app, HOME); } }
/// 把連結拖到分頁列：Cortex的網址開成新分頁並切過去，其他 http(s) 交給系統瀏覽器（和點連結同一套規則）。
#[tauri::command]
fn tab_open(view: Webview, app: AppHandle, url: String) {
    if !from_bar(&view) { return }
    if url.starts_with(HOME) {
        if let Err(e) = open_tab(&app, &url) { eprintln!("開不了新分頁: {e}") }
    } else if url.parse::<Url>().is_ok_and(|u| matches!(u.scheme(), "http" | "https")) {
        let _ = std::process::Command::new("open").arg(&url).spawn();
    }
}
#[tauri::command]
fn tab_select(view: Webview, app: AppHandle, index: usize) { if from_bar(&view) { select(&app, index) } }
#[tauri::command]
fn tab_close(view: Webview, app: AppHandle, index: usize) { if from_bar(&view) { close_tab(&app, index) } }
#[tauri::command]
fn tab_move(view: Webview, app: AppHandle, from: usize, to: usize) {
    if !from_bar(&view) { return }
    move_tab(&mut app.state::<Mutex<Tabs>>().inner().lock().unwrap(), from, to);
    sync(&app);
}
/// 尋找列按 Enter：在作用中的分頁找下一個／上一個（找到底會繞回去）。
#[tauri::command]
fn find(view: Webview, app: AppHandle, text: String, back: bool) {
    if !from_bar(&view) { return }
    if let Some(page) = active_view(&app) { let _ = page.eval(format!("window.find({}, false, {back}, true)", serde_json::json!(text))); }
}
#[tauri::command]
fn find_done(view: Webview, app: AppHandle) { if from_bar(&view) { focus_active(&app) } }

fn main() {
    tauri::Builder::default()
        .manage(Mutex::new(Tabs::default()))
        .invoke_handler(tauri::generate_handler![tabs_state, tab_new, tab_open, tab_select, tab_close, tab_move, find, find_done])
        .menu(|app| {
            let menu = Menu::default(app)?;
            // 內建 File 選單的 ⌘W 是關視窗，換成我們自己的分頁選單。
            for item in menu.items()? {
                if item.as_submenu().is_some_and(|s| s.text().is_ok_and(|t| t == "File")) { menu.remove(&item)?; }
            }
            // (id, 文字, 快捷鍵)；id 空的是分隔線。同一個動作有兩組快捷鍵時 id 後面加「:2」。
            let fill = |menu: &Submenu<_>, items: &[(&str, &str, &str)]| -> tauri::Result<()> {
                for &(id, text, key) in items {
                    if id.is_empty() { menu.append(&PredefinedMenuItem::separator(app)?)? } else { menu.append(&MenuItem::with_id(app, id, text, true, Some(key))?)? }
                }
                Ok(())
            };
            let tabs = Submenu::new(app, "分頁", true)?;
            fill(&tabs, &[
                ("new", "新分頁", "CmdOrCtrl+T"),
                ("close", "關閉分頁", "CmdOrCtrl+W"),
                ("reopen", "重新開啟關閉的分頁", "CmdOrCtrl+Shift+T"),
                ("print", "列印…", "CmdOrCtrl+P"),
                ("", "", ""),
                ("next", "下一個分頁", "CmdOrCtrl+Alt+ArrowRight"),
                ("prev", "上一個分頁", "CmdOrCtrl+Alt+ArrowLeft"),
                ("next:2", "下一個分頁", "CmdOrCtrl+Shift+BracketRight"),
                ("prev:2", "上一個分頁", "CmdOrCtrl+Shift+BracketLeft"),
                ("next:3", "下一個分頁", "Ctrl+Tab"),
                ("prev:3", "上一個分頁", "Ctrl+Shift+Tab"),
                ("", "", ""),
            ])?;
            // ⌘1–⌘8 跳到第 N 個，⌘9 跳到最後一個（瀏覽器的慣例）。
            for n in 1..=9 {
                let text = if n == 9 { "最後一個分頁".to_string() } else { format!("第 {n} 個分頁") };
                tabs.append(&MenuItem::with_id(app, format!("go-{n}"), text, true, Some(format!("CmdOrCtrl+{n}")))?)?;
            }
            menu.insert(&tabs, 1)?;
            // 程式選單（第一個）加上「設定…」，macOS 慣例的 ⌘,
            if let Some(first) = menu.items()?.first().and_then(|i| i.as_submenu().cloned()) {
                first.insert(&MenuItem::with_id(app, "settings", "設定…", true, Some("CmdOrCtrl+Comma"))?, 1)?;
            }
            for item in menu.items()? {
                let Some(sub) = item.as_submenu() else { continue };
                match sub.text()?.as_str() {
                    "Edit" => fill(sub, &[
                        ("", "", ""),
                        ("find", "尋找…", "CmdOrCtrl+F"),
                        ("find-next", "找下一個", "CmdOrCtrl+G"),
                        ("find-prev", "找上一個", "CmdOrCtrl+Shift+G"),
                    ])?,
                    "View" => fill(sub, &[
                        ("", "", ""),
                        ("reload", "重新載入", "CmdOrCtrl+R"),
                        ("hard-reload", "強制重新載入（不用快取）", "CmdOrCtrl+Shift+R"),
                        ("back", "上一頁", "CmdOrCtrl+BracketLeft"),
                        ("forward", "下一頁", "CmdOrCtrl+BracketRight"),
                        ("", "", ""),
                        ("zoom-in", "放大", "CmdOrCtrl+Equal"),
                        ("zoom-out", "縮小", "CmdOrCtrl+Minus"),
                        ("zoom-reset", "實際大小", "CmdOrCtrl+0"),
                        ("", "", ""),
                        ("devtools", "開發者工具", "CmdOrCtrl+Alt+I"),
                    ])?,
                    _ => {}
                }
            }
            Ok(menu)
        })
        .on_menu_event(|app, event| {
            // 先把鎖放掉再動作：select／close_tab 會自己上鎖，Mutex 不能重入。
            let (active, len) = { let t = app.state::<Mutex<Tabs>>().inner().lock().unwrap(); (t.active, t.tabs.len()) };
            let (view, bar) = (active_view(app), app.get_webview(BAR));
            let id = event.id().as_ref().split(':').next().unwrap_or_default();
            match id {
                "new" => if let Err(e) = open_tab(app, HOME) { eprintln!("開不了新分頁: {e}") },
                "close" => close_tab(app, active),
                "reopen" => {
                    let url = app.state::<Mutex<Tabs>>().inner().lock().unwrap().closed.pop();
                    if let Some(url) = url { let _ = open_tab(app, &url); }
                }
                "settings" => {
                    let url = format!("{HOME}settings/info");
                    match (&view, url.parse::<Url>()) {
                        (Some(view), Ok(u)) => { let _ = view.navigate(u); }
                        _ => { let _ = open_tab(app, &url); }
                    }
                }
                "next" => step(app, 1),
                "prev" => step(app, -1),
                "go-9" => select(app, len.saturating_sub(1)),
                "zoom-in" => zoom(app, 1.1),
                "zoom-out" => zoom(app, 1.0 / 1.1),
                "zoom-reset" => zoom(app, 0.0),
                "find" => if let Some(bar) = bar { let _ = bar.set_focus(); let _ = bar.eval("findOpen()"); },
                "find-next" => if let Some(bar) = bar { let _ = bar.eval("findStep(false)"); },
                "find-prev" => if let Some(bar) = bar { let _ = bar.eval("findStep(true)"); },
                _ => {
                    if let Some(n) = id.strip_prefix("go-").and_then(|n| n.parse::<usize>().ok()) { return select(app, n - 1) }
                    let Some(view) = view else { return };
                    let _ = match id {
                        "reload" => view.reload(),
                        "hard-reload" => { hard_reload(&view); Ok(()) }
                        "back" => view.eval("history.back()"),
                        "forward" => view.eval("history.forward()"),
                        "print" => view.print(),
                        "devtools" => { view.open_devtools(); Ok(()) }
                        _ => Ok(()),
                    };
                }
            }
        })
        .setup(|app| {
            let app = app.handle();
            let window = WindowBuilder::from_config(app, &app.config().app.windows[0])?.build()?;
            // 關掉 Tauri 內建的檔案拖放處理，分頁列才收得到從頁面拖過來的連結（HTML5 drop）。
            window.add_child(WebviewBuilder::new(BAR, WebviewUrl::App("index.html".into())).disable_drag_drop_handler(), LogicalPosition::new(0.0, 0.0), LogicalSize::new(1280.0, BAR_HEIGHT))?;
            let saved: serde_json::Value = std::fs::read_to_string(state_file(app)).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default();
            let urls = saved["tabs"].as_array().map(|a| a.iter().filter_map(|u| u.as_str().map(String::from)).collect()).unwrap_or_default();
            for url in restorable(urls) {
                open_tab(app, &url)?;
            }
            select(app, saved["active"].as_u64().unwrap_or(0) as usize);
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("啟動失敗")
        .run(|app, event| {
            match event {
                RunEvent::WindowEvent { event: WindowEvent::Resized(_), .. } => sync(app),
                RunEvent::WindowEvent { event: WindowEvent::Focused(true), .. } => focus_active(app),
                _ => {}
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn restorable_keeps_only_admin_urls_and_falls_back_to_home() {
        let s = |v: &[&str]| v.iter().map(|x| x.to_string()).collect::<Vec<_>>();
        assert_eq!(restorable(s(&["https://cortex.mserv.app/tx", "https://evil.example/"])), s(&["https://cortex.mserv.app/tx"]));
        assert_eq!(restorable(s(&["https://cortex.mserv.app.evil.example/"])), s(&[HOME]));
        assert_eq!(restorable(vec![]), s(&[HOME]));
    }

    #[test]
    fn move_tab_reorders_and_keeps_the_same_tab_active() {
        let mut t = Tabs { tabs: ["a", "b", "c"].iter().map(|l| Tab { label: l.to_string(), title: String::new(), zoom: 1.0, unread: 0 }).collect(), active: 1, ..Default::default() };
        let order = |t: &Tabs| t.tabs.iter().map(|x| x.label.clone()).collect::<String>();
        move_tab(&mut t, 0, 2);
        assert_eq!((order(&t).as_str(), t.active), ("bca", 0));
        move_tab(&mut t, 0, 1);
        assert_eq!((order(&t).as_str(), t.active), ("cba", 1));
        move_tab(&mut t, 0, 9);
        assert_eq!((order(&t).as_str(), t.active), ("cba", 1));
    }

    #[test]
    fn tab_title_drops_the_site_suffix() {
        assert_eq!(tab_title("Lists | Cortex"), "Lists");
        assert_eq!(tab_title("A | B | Cortex"), "A | B");
        assert_eq!(tab_title(""), TITLE);
    }

    #[test]
    fn split_unread_reads_the_count_prefix() {
        assert_eq!(split_unread("(3) Lists | Cortex"), (3, "Lists | Cortex"));
        assert_eq!(split_unread("(99+) Home | Cortex"), (99, "Home | Cortex"));
        assert_eq!(split_unread("Lists | Cortex"), (0, "Lists | Cortex"));
        assert_eq!(split_unread("(draft) notes | Cortex"), (0, "(draft) notes | Cortex"));
    }
}

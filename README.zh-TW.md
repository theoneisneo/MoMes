# <img src="icons/logo_master.svg" width="36" height="36" alt="" align="top"> MoMes — Moment Memes

[English](README.md) · **正體中文**

看影片時按一下快捷鍵，就記下「那一刻」：當下的時間、畫面上的台詞字幕，以及一張乾淨的截圖。之後在 **MoMes Studio** 裡把這些片段做成迷因、筆記或猜歌遊戲。

所有資料都只存在你的電腦，不用帳號、沒有伺服器、沒有追蹤。

適用於 **Microsoft Edge** 與 **Google Chrome** 的瀏覽器擴充功能。

---

## ✨ 功能

- **一鍵記錄**：看片時按 <kbd>Alt</kbd>+<kbd>S</kbd>，MoMes 會安靜地存下當下的時間、畫面上的字幕和原尺寸截圖，不會跳出任何下載視窗。
- **複製到剪貼簿**：<kbd>Alt</kbd>+<kbd>X</kbd> 把當下畫面複製成圖片，直接貼到 Discord、LINE、Slack。
- **燒入字幕**：可以另存一張把字幕畫在圖上的版本，就像迷因圖。
- **MoMes Studio**（<kbd>Alt</kbd>+<kbd>W</kbd>）：依影片或集數分組瀏覽所有片段、修改字幕文字、重新產生圖片，按 **▶ 開啟** 直接跳回那一秒。
- **匯出**：單一影片或全部打包成 ZIP（截圖 + 含跳轉連結的 `bookmarks.md` + `bookmarks.json`），也可以只匯出 Markdown、JSON 或圖片。
- **Spotify 歌詞卡**：記錄一首歌，產生含專輯封面和同步歌詞的 1280×720 卡片，還有「猜歌」模式（分享／簡單／普通／困難／自訂），可以隱藏封面、歌名、歌手或專輯。
- **尊重內容保護**：遇到受 DRM 保護、瀏覽器不允許截圖的影片時，MoMes 只記錄時間、字幕和連結，並標記為 `drm: true`。

## 🌐 支援的網站

| 網站 | MoMes 會讀取什麼 |
| :--- | :--- |
| **YouTube**（一般影片與 Shorts） | 標題、時間和當下的字幕。有開 CC 時直接讀畫面上的字幕；沒開 CC 時，會下載這支影片的字幕檔，找出那一刻的台詞。如果影片沒有字幕，或 YouTube 不提供字幕檔，字幕就留空（截圖還是會存下來）。跳轉連結使用 `youtu.be/<id>?t=…`。 |
| **Netflix** | 劇名、季與集數（每一集自成一組）和畫面上的字幕。 |
| **Disney+** | 含季與集數的標題、時間，以及當下的字幕。不會截圖，因為 Disney+ 的影片有 DRM 保護。**已知問題：**時間是從播放器的進度條讀取的，如果控制列是隱藏的，MoMes 會讓它跳出來幾秒（跟你動一下滑鼠一樣）。之後會再想辦法改善。 |
| **Spotify** | 歌名、歌手、專輯、封面和當下的歌詞。 |
| **其他有 `<video>` 的網站** | Instagram、X、TikTok、Bilibili 等：主要影片的時間和網頁標題。 |

想支援更多網站，可以在 Studio 裡新增規則，不用改程式，見[自訂網站適配器](#-自訂網站適配器)。

## 🚀 安裝

**從商店安裝：** [Microsoft Edge 附加元件](https://microsoftedge.microsoft.com/addons/detail/momes/ngemajhdhginiglahglomicjeefceono)

**從原始碼安裝：**

1. 下載或 clone 這個 repo。
2. 打開 `edge://extensions`（或 `chrome://extensions`）。
3. 開啟 **開發人員模式**。
4. 點 **載入解壓縮** 的項目（Load unpacked），選擇含有 `manifest.json` 的資料夾。
5. 把 MoMes 釘選到工具列。

## ⌨️ 快捷鍵

| 快捷鍵 | 功能 |
|---|---|
| <kbd>Alt</kbd>+<kbd>S</kbd> | 記錄當下 |
| <kbd>Alt</kbd>+<kbd>X</kbd> | 記錄並把截圖複製到剪貼簿 |
| <kbd>Alt</kbd>+<kbd>W</kbd> | 打開 MoMes Studio |

可以在 `edge://extensions/shortcuts`（或 `chrome://extensions/shortcuts`）修改。<kbd>Alt</kbd>+<kbd>E</kbd> 和 <kbd>Alt</kbd>+<kbd>C</kbd> 是瀏覽器自己的快捷鍵，不能當預設值，但可以在那裡自行指定。

## 🔌 自訂網站適配器

在 Studio 點 **🔌** 圖示，可以查看已安裝的網站適配器、匯入自己的規則（`.json`），或全部匯出。

```json
{
  "id": "my_streaming_site",
  "name": "My Stream Site",
  "version": "1.0.0",
  "description": "我常用的影音網站規則",
  "matches": ["example-stream.com"],
  "idRegex": "watch/([a-zA-Z0-9]+)",
  "titleSelector": "h1.movie-title",
  "subtitleSelector": ".player-subtitle-text"
}
```

- `matches`：網站的網域，子網域也會符合。
- `idRegex`：從網址取出影片 ID（第一個括號群組）。
- `titleSelector` / `subtitleSelector`：標題和畫面字幕的 CSS 選擇器。

## 📋 匯出格式

`bookmarks.json` 包含 `schemaVersion`（格式版本）和 `bookmarks`（片段清單），每個欄位的說明見 [FORMAT.md](FORMAT.md)（英文）。MoMes 1.0.0 匯出的舊檔案沒有版本號，一樣可以匯入。`drm: true` 表示影片受保護，只存了時間、字幕和連結。

## 🔐 權限說明

MoMes 只要求必要的權限，**在你按下快捷鍵或按鈕之前，不會讀取任何網頁**。

| 權限 | 用途 |
|---|---|
| `activeTab` + `scripting` | 只在你按快捷鍵或點 MoMes 按鈕時，在目前的分頁執行記錄程式。MoMes 不要求任何網站的存取權。 |
| `storage` / `unlimitedStorage` | 把片段和截圖存在你的瀏覽器（截圖檔案較大）。 |
| `downloads` | 匯出時存到「下載」資料夾。 |
| `clipboardWrite` | 按 <kbd>Alt</kbd>+<kbd>X</kbd> 時複製截圖。 |

## 🛡️ 隱私

MoMes 不收集、不傳送任何資料，所有片段、字幕和截圖都只存在你的瀏覽器。詳見 [PRIVACY.md](PRIVACY.md)。

## 🍵 支持

MoMes 免費、開源。如果你喜歡，歡迎[請我喝杯抹茶拿鐵，或幫我買雙球鞋](https://theoneisneo.github.io/support/)。

## 📜 授權

- 程式碼以 **GNU General Public License v3.0** 授權，全文見 [LICENSE](LICENSE)。你可以自由使用、修改和散布（包括收費），但散布修改過的版本時，必須以 GPL-3.0 公開完整原始碼，並保留原本的著作權聲明。
- **「MoMes」名稱和 `icons/` 裡的圖示不在 GPL 授權範圍內。** Fork 或衍生版本請使用不同的名稱和圖示，以免使用者混淆。
- 第三方元件：[JSZip](https://stuk.github.io/jszip/)（`jszip.min.js`，MIT 或 GPLv3 雙授權，授權聲明保留在檔案開頭）。

YouTube、Netflix、Disney+、Spotify 為其各自擁有者的商標；MoMes 與上述公司無任何關聯，亦未獲其背書。

Copyright (C) 2026 theoneisneo

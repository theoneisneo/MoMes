# <img src="icons/logo_master.svg" width="36" height="36" alt="" align="top"> MoMes — Moment Memes

**English** · [正體中文](README.zh-TW.md)

Save the exact moment of any video you're watching — the timestamp, the subtitle line and a clean screenshot — with one shortcut. Then turn those moments into memes, notes or a quiz in **MoMes Studio**.

Everything stays on your computer. No account, no server, no tracking.

A browser extension for **Microsoft Edge** and **Google Chrome**.

---

## ✨ Features

- **One-key capture** — press <kbd>Alt</kbd>+<kbd>S</kbd> while watching. MoMes saves the current time, the subtitle on screen and a full-resolution screenshot, quietly, with no download prompts.
- **Copy to clipboard** — <kbd>Alt</kbd>+<kbd>X</kbd> copies the current frame as an image, ready to paste into Discord, LINE or Slack.
- **Subtitle burn-in** — optionally save a second copy of the screenshot with the subtitle drawn on it, meme-style.
- **MoMes Studio** (<kbd>Alt</kbd>+<kbd>W</kbd>) — browse your moments grouped by video or episode, fix subtitle text, re-render images, and jump straight back to any moment with **▶ Open**.
- **Export** — download one video or everything as a ZIP (images + `bookmarks.md` with jump links + `bookmarks.json`), or as Markdown / JSON / images on their own.
- **Spotify lyric cards** — capture a song and get a 1280×720 card with cover art and synced lyrics, plus "guess the song" modes (Share / Easy / Normal / Hard / Custom) that hide the cover, title, artist or album.
- **Respects content protection** — on DRM-protected video, where the browser blocks screenshots, MoMes saves only the timestamp, subtitle and link, and marks the moment with `drm: true`.

## 🌐 Supported sites

| Site | What MoMes reads |
| :--- | :--- |
| **YouTube** (watch & Shorts) | Title, time and the current subtitle. With CC on, MoMes reads the line on screen. With CC off, it downloads the video's subtitle track and picks the line for that moment; if the video has no subtitles, or YouTube won't hand out the track, the subtitle is left empty (the screenshot is still saved). Jump links use `youtu.be/<id>?t=…`. |
| **Netflix** | Show title, season and episode (each episode becomes its own group) and the on-screen subtitle. |
| **Disney+** | Title with season and episode, the time, and the current subtitle. No screenshot: Disney+ videos are DRM-protected. **Known issue:** the time is read from the player's progress bar, so if the controls are hidden, MoMes brings them up for a few seconds (like moving the mouse). A less visible way is planned. |
| **Spotify** | Track, artist, album, cover art and the current lyric lines. |
| **Any other site with a `<video>`** | Instagram, X, TikTok, Bilibili and others: the main video's time and the page title. |

You can add rules for more sites in Studio without touching any code — see [Custom site adapters](#-custom-site-adapters).

## 🚀 Install

**From the store:** [Microsoft Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/momes/ngemajhdhginiglahglomicjeefceono)

**From source:**

1. Download or clone this repository.
2. Open `edge://extensions` (or `chrome://extensions`).
3. Turn on **Developer mode**.
4. Click **Load unpacked** and choose the folder that contains `manifest.json`.
5. Pin MoMes to the toolbar.

## ⌨️ Shortcuts

| Shortcut | Action |
|---|---|
| <kbd>Alt</kbd>+<kbd>S</kbd> | Capture the current moment |
| <kbd>Alt</kbd>+<kbd>X</kbd> | Capture and copy the screenshot to the clipboard |
| <kbd>Alt</kbd>+<kbd>W</kbd> | Open MoMes Studio |

Change them at `edge://extensions/shortcuts` (or `chrome://extensions/shortcuts`). <kbd>Alt</kbd>+<kbd>E</kbd> and <kbd>Alt</kbd>+<kbd>C</kbd> belong to the browser and can't be defaults, but you can assign them there yourself.

## 🔌 Custom site adapters

In Studio, click the **🔌** icon to see the installed site adapters, import your own rules as a `.json` file, or export them all.

```json
{
  "id": "my_streaming_site",
  "name": "My Stream Site",
  "version": "1.0.0",
  "description": "Rules for my favourite video site",
  "matches": ["example-stream.com"],
  "idRegex": "watch/([a-zA-Z0-9]+)",
  "titleSelector": "h1.movie-title",
  "subtitleSelector": ".player-subtitle-text"
}
```

- `matches` — the site's domain; subdomains match too.
- `idRegex` — pulls a video ID out of the page URL (first capture group).
- `titleSelector` / `subtitleSelector` — CSS selectors for the title and the on-screen subtitle.

## 📋 Export format

`bookmarks.json` holds a list of moments:

```json
{
  "schemaVersion": 1,
  "bookmarks": [
    {
      "id": "1793337600000",
      "site": "youtube.com",
      "adapterId": "youtube",
      "videoId": "dQw4w9WgXcQ",
      "url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      "jumpUrl": "https://youtu.be/dQw4w9WgXcQ?t=43",
      "title": "Video title",
      "seconds": 43,
      "exactSeconds": 43.52,
      "timeFormatted": "00:43",
      "subtitle": "The line on screen at that moment",
      "drm": false,
      "createdAt": "2026-12-16T10:20:00.000Z"
    }
  ]
}
```

Exports from MoMes 1.0.0 are a plain list without `schemaVersion`; they can still be imported.

Want to read or make this file with your own tool? See [FORMAT.md](FORMAT.md) for every field and the import rules.

`drm: true` means the video was protected, so only the timestamp, subtitle and link were saved.

## 🔐 Permissions

MoMes asks only for what it needs, and **does not read any page until you press its shortcut or click its button**.

| Permission | Why |
|---|---|
| `activeTab` + `scripting` | Runs the capture script in the current tab only when you press a shortcut or click the MoMes button. MoMes asks for no access to any website. |
| `storage` / `unlimitedStorage` | Keeps your moments and screenshots in your browser (screenshots are large). |
| `downloads` | Saves your exports to the Downloads folder. |
| `clipboardWrite` | Copies the screenshot when you press <kbd>Alt</kbd>+<kbd>X</kbd>. |

## 🛡️ Privacy

MoMes collects nothing and sends nothing. Your moments, subtitles and screenshots stay in your own browser. See [PRIVACY.md](PRIVACY.md).

## 🍵 Support

MoMes is free and open source. If you like it, you can [buy me a matcha latte — or some kicks](https://theoneisneo.github.io/support/).

## 📜 License

- The code is licensed under the **GNU General Public License v3.0** — see [LICENSE](LICENSE). You may use, change and share it, including for money, but if you distribute a modified version you must release its full source under GPL-3.0 and keep the original copyright notice.
- **The "MoMes" name and the icons in `icons/` are not covered by the GPL.** Please use a different name and icon for forks and derived versions, so people can tell them apart.
- Third-party code: [JSZip](https://stuk.github.io/jszip/) (`jszip.min.js`, dual-licensed MIT or GPLv3; its notice is kept at the top of the file).

YouTube, Netflix, Disney+ and Spotify are trademarks of their respective owners. MoMes is not affiliated with or endorsed by them.

Copyright (C) 2026 theoneisneo

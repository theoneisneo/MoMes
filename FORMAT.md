# `bookmarks.json` format

This describes the file MoMes exports and imports, for anyone who wants to read it, make it or convert it.
Current version: **`schemaVersion: 1`**.

A bookmark says *which moment of which video*. Pictures are kept apart, so the file stays small.

## The file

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
      "createdAt": "2026-12-16T10:20:00.000Z",
      "folder": "MoMes/Video_title_dQw4w9WgXcQ"
    }
  ]
}
```

- Encoding is UTF-8.
- The list has no promised order. Sort it yourself, for example by `exactSeconds`.
- MoMes 1.0.0 exported only the list, without the object around it. Accept both if you can.
- In an export ZIP, each video has its own `bookmarks.json` next to its pictures.

## Main fields

MoMes writes all of these for a video. When **reading**, treat every field as possibly missing: files can come from older versions or other tools.

| Field | Type | Meaning |
|---|---|---|
| `id` | string | Unique name of the bookmark. Letters, digits, `_` and `-`, at most 64. MoMes uses the time of capture in milliseconds, but don't read a date from it; use `createdAt`. |
| `site` | string | Host name without `www.` |
| `adapterId` | string | Which MoMes site adapter made it: `youtube`, `netflix`, `disneyplus`, `spotify`, `generic`, or the id of a custom adapter |
| `videoId` | string | The site's own id for the video. Empty when MoMes found none. Only unique within one site. |
| `url` | string | Page address when the bookmark was made |
| `jumpUrl` | string | Best link back. **Only YouTube and Netflix links include the time**; other sites open the video without jumping. |
| `title` | string | Title, with the episode in the same text when the site shows it. The user can edit it. |
| `seconds` | number | Position in the video, rounded down to a whole second |
| `exactSeconds` | number | Position with up to two decimals. Prefer this one and fall back to `seconds`. |
| `timeFormatted` | string | The position for display: `MM:SS`, or `HH:MM:SS` from one hour. Don't calculate with it. |
| `subtitle` | string | The line on screen, as captured. Empty when there was none. |
| `drm` | boolean | `true`: the picture was protected, so only the time, line and link were saved. It becomes `false` once a picture is imported, so it means "the picture is missing", not "this site uses DRM". |
| `createdAt` | string | When the bookmark was made, ISO 8601 in UTC |
| `folder` | string | The group shown in Studio. MoMes fills it in on import when it is missing. |

## Optional fields

**Edits made in Studio**

| Field | Type | Meaning |
|---|---|---|
| `customSubtitle` | string | The user's version of the line. When present, show it instead of `subtitle`, even if it is empty. |
| `subtitleOffsetX`, `subtitleOffsetY` | number | Where the user moved the line on the picture |
| `selectedCandidateIdx` | number | Which of several candidate pictures was chosen, from 0 |
| `files` | object | Internal picture names. They don't match the names in an export ZIP, so don't use them. |

**Ads** (captured while a site was showing one)

`isAd` (`true`), `adGroup`, `adAdvertiser`, `adLandingUrl`, `adShownOnTitle`, `adShownOnVideoId`. For an ad, `videoId` is empty and `seconds` is the position in the ad.

**Music** (`adapterId` is `spotify`)

| Field | Type | Meaning |
|---|---|---|
| `platform` | string | `spotify` |
| `trackTitle`, `artist`, `album` | string | About the track |
| `albumCover` | string | Cover picture address |
| `currentLyric` | string | Same as `subtitle` |
| `prevLyrics`, `nextLyrics` | list of strings | Lines around it |
| `selectedLyrics`, `hideCover`, `hideTitle`, `hideArtist`, `hideAlbum`, `spotifyMode` | | How the lyric card looks |

`videoId` is the track id, or `audio_track` when MoMes couldn't find it.

## Pictures

Exports never put pictures in the JSON. For **import**, a bookmark can carry them:

| Field | Type | Meaning |
|---|---|---|
| `cleanDataUrl` | string | The main picture as a data URL (`data:image/png;base64,…`) |
| `candidateDataUrls` | list of strings | Several pictures of the same moment, to choose from in Studio |

MoMes moves them into its own storage and removes them from the bookmark.

Loose picture files can be imported too, with the JSON or later. MoMes looks for the bookmark by file name, using `screenshot_path` (the main picture) or, together with the JSON, `candidate_screenshots` (a list). Folders in these two fields are dropped, so local paths never reach an export. Otherwise it goes by the time in the name, such as `01-44.png` or `01-44-55.png`. A picture that fits several bookmarks is skipped, and a time match never replaces an existing picture.

## How import works

- A bookmark with a known `id` updates the existing one. Fields in the file replace the stored ones, and fields the file doesn't have are kept.
- A bookmark without a valid `id` gets a new one. If the same `url` already has a bookmark less than 2 seconds away, that one is updated instead.
- Fields MoMes doesn't know are kept, and exported again.

The smallest useful bookmark:

```json
{
  "id": "my-tool-0001",
  "site": "youtube.com",
  "videoId": "dQw4w9WgXcQ",
  "url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  "jumpUrl": "https://youtu.be/dQw4w9WgXcQ?t=43",
  "title": "Video title",
  "seconds": 43,
  "timeFormatted": "00:43",
  "subtitle": ""
}
```

## Making your own tool

- **Keep the `id`** when you change a bookmark, or import will add a second copy.
- **Keep fields you don't know.** They may belong to a newer MoMes or another tool.
- **Name your own fields `x_<tool>_<name>`**, for example `x_anki_deck`. MoMes will never use names that start with `x_`.
- **Check `schemaVersion`.** It goes up only when a change would break existing readers. New optional fields can appear without a new version. If the number is higher than you know, stop and tell the user.
- **Handle it as private data.** The file is a viewing history. Don't upload it without asking.
- **Don't trust the content.** Titles and lines come from web pages: escape them before showing them as HTML, and only open `http:` and `https:` links.

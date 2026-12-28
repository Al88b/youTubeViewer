# youTubeViewer

A lightweight Linux YouTube client built with Electron.

Search and video info come from **InnerTube**, the internal API that youtube.com
itself uses, so there's **no API key, no Google Cloud project and no quota**.
Playback uses YouTube's privacy-enhanced embed player (`youtube-nocookie.com`).

## Run

```bash
npm install
npm start
```

## Playlists

- Switch the dropdown next to the search box to **Playlists** to search for them, or
  paste a playlist link (or a `watch?v=…&list=…` link) into the search box.
- Videos play one after another, skipping any that can't be embedded. Use
  **Previous** / **Next** under the player, or click any video in the list.
- Only public and unlisted playlists work. There's no sign-in, so private ones
  (including Watch Later and Liked videos) can't be opened.

## How it works

| File | Role |
| --- | --- |
| `innertube.js` | Tiny InnerTube client (`/youtubei/v1/search`, `/browse` and `/next`). Runs in the main process so there are no CORS problems. |
| `main.js` | Creates the window, wires up IPC, and serves the UI from a localhost-only HTTP server, because YouTube's embed player won't play inside a `file://` page (error 152/153). |
| `preload.js` | Exposes `window.youtube.search / searchMore / playlist / playlistMore / videoDetails` to the page via `contextBridge`. |
| `renderer.js` | UI: search, infinite-scroll results, playlist queue, player and "now playing" details. |

## Notes

- InnerTube is unofficial and undocumented. If YouTube changes it and search stops
  working, the most likely fix is updating `FALLBACK_CLIENT_VERSION` in `innertube.js`
  (the app normally picks up the live version automatically at startup).
- Using InnerTube directly isn't covered by YouTube's official API terms; this is a
  personal-use client.

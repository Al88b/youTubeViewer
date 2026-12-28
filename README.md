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

## How it works

| File | Role |
| --- | --- |
| `innertube.js` | Tiny InnerTube client (`/youtubei/v1/search` and `/next`). Runs in the main process so there are no CORS problems. |
| `main.js` | Creates the window, wires up IPC, and serves the UI from a localhost-only HTTP server, because YouTube's embed player won't play inside a `file://` page (error 152/153). |
| `preload.js` | Exposes `window.youtube.search / searchMore / videoDetails` to the page via `contextBridge`. |
| `renderer.js` | UI: search, infinite-scroll results, player and "now playing" details. |

## Notes

- InnerTube is unofficial and undocumented. If YouTube changes it and search stops
  working, the most likely fix is updating `FALLBACK_CLIENT_VERSION` in `innertube.js`
  (the app normally picks up the live version automatically at startup).
- Using InnerTube directly isn't covered by YouTube's official API terms; this is a
  personal-use client.

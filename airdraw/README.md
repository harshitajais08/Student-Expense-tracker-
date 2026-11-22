# AirDraw — browser edition

Draw on your screen with your **index finger** using only a webcam. Hand tracking runs locally in the browser with MediaPipe Tasks Vision — no Python, no backend, no video uploaded anywhere.

Inspired by the AirDraw computer-vision project (OpenCV + MediaPipe): one finger draws, two fingers select tools, a fist pauses.

## Run it

From the folder above this one, **double-click `start-airdraw.command`**. It starts a tiny local server and opens the app.

Or manually:

```bash
cd airdraw
python3 -m http.server 8765
# open http://127.0.0.1:8765
```

A local server is required because browsers only allow camera access on `localhost` or HTTPS. Opening `index.html` directly with `file://` will not work.

## Gestures

| Gesture | What happens |
| --- | --- |
| ☝️ Index finger up only | Draw — a glowing dot follows your fingertip and leaves a trail |
| ✌️ Index + middle up | Selection mode — move the cyan cursor over a tool and **hover ~0.5 s** or **pinch thumb + index** to click it |
| ✊ Anything else (fist, open palm) | Pause drawing |

## Tools

5 colors, eraser, brush size, undo / redo, clear, and **Save PNG**. Brush size, color and gestures can also be controlled with the mouse/touch.

Keyboard: `1`–`5` colors · `E` eraser · `⌘/Ctrl+Z` undo · `⇧⌘/Ctrl+Z` redo · `S` save · `Space` pause tracking.

## Camera permission

Click the status pill in the top-right (or **Camera access settings** in Settings) to open the camera setup panel. It shows the current browser permission state — **Allowed / Blocked / Ask me** — with steps to fix it, plus a **Try camera again** button.

If you see “Camera blocked”, the browser has denied permission. Chrome will not re-ask automatically; you must click the lock/camera icon in the address bar, set Camera to **Allow**, reload, and try again. On macOS also check **System Settings → Privacy & Security → Camera** and enable your browser. Close Zoom/Teams/Photo Booth if the camera is busy.

If the camera is unavailable, the app automatically keeps **mouse drawing** enabled so you can still use the canvas.

> The in-app browser preview inside OpenCode denies camera permission. Use `start-airdraw.command`, which opens the app in your normal browser, to grant access.

## Notes

- First launch downloads the MediaPipe model (~8 MB) and WASM files from Google/CDN. After that it is cached by the browser.
- Works best in Chrome or Edge with good lighting and your hand 40–80 cm from the camera. The app requests a 60 fps camera feed and uses `requestVideoFrameCallback` to react to frames immediately.
- **Tracking speed** in Settings (1–6) controls latency. Default is **5 — Instant**; **6 — Turbo** is fastest, **1–3** are gentler. Every level is filtered, and a stillness gate locks the cursor to a fixed anchor when your fingertip stops — so it does not vibrate at rest, while still releasing instantly when you move.
- If the cursor occasionally freezes or the stroke breaks, the app now bridges dropouts for ~220 ms and debounces gestures so one missed frame cannot pause drawing. Lowering detection confidence also helps catch weak tracking.
- **Tracking engine** lets you switch between GPU (fastest) and CPU (often steadier on machines with flaky graphics drivers). Changing it restarts the camera automatically.
- The canvas is stored in memory only; refresh clears it. Use **Save PNG** to keep your drawing.

## Files

```
airdraw/
  index.html    UI structure
  styles.css    Styling
  app.js        Hand tracking, gesture recognition, drawing engine
  serve.js      Minimal Node static server (fallback)
```

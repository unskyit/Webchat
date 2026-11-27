# Webchat v16 — Direct P2P Chat, Voice Call, Annotated Screen Share & Windows Floating Companion

Zero-server, privacy-first peer-to-peer chat, high-speed file transfer, audio-only voice calling, and annotated screen sharing hosted statically on GitHub Pages.

## What's New in v16
- **Top-Anchored Mobile Screen Sharing & Pinch-to-Zoom**: VisualViewport locking keeps shared desktop screens anchored cleanly at the top even when the mobile keyboard opens. Pinch with two fingers (1x–5x), drag to pan, double-tap to zoom/reset, or tap Expand.
- **YouTube-Live-Style On-Screen Chat**: Toggle translucent live chat overlays on the **Left**, **Right**, or **Off** while viewing a shared screen (with quick-reply input in fullscreen).
- **Live Screen Annotations**: Viewers can draw with a Pen or fading Laser Pointer directly on the shared screen (normalized letterbox-accurate coordinates) — synced in real time to the sharer's web app and Windows desktop overlay.
- **Audio-Only Voice Calling**: Clean WhatsApp-style voice calls (Accept / Reject / Mute / End Call) accessible from the header phone icon or `+` menu. Strictly audio-only (no camera) and screen sharing remains strictly video-only (no audio).
- **Bidirectional Quick Connect**: Either device can tap Quick Connect in any order with automatic glare resolution, stale-offer recovery, and canonical `pairKey` synchronization.
- **Windows Floating Chat Companion (Tauri 2)**: Lightweight frosted-glass always-on-top Windows overlay (`windows-companion/`) with live two-way room chat sync, mouse-aware intelligent transparency & idle click-through, system tray restore, and transparent click-through desktop annotations. Toggling **Enable Windows Floating Chat** off hides the overlay without disconnecting your room, screen share, or voice call.

## Deploy to GitHub Pages
1. Extract this ZIP and upload all root files directly to your GitHub repository root (no build step required).
2. Enable **GitHub Pages** (`Settings → Pages → Deploy from branch → main / root`).

## Build the Windows Floating Chat Companion (`.exe` / `.msi`)
- **Via GitHub Actions (No local Rust setup needed)**:
  1. Push this repo (including `windows-companion/` and `.github/workflows/build-windows-companion.yml`) to GitHub.
  2. Open **Actions → Build Windows Floating Chat Companion (Tauri 2) → Run workflow**.
  3. Download the compiled `Webchat-Windows-Floating-Companion` `.exe` / `.msi` from the workflow artifacts.
- **Locally on Windows**:
  ```powershell
  cd windows-companion
  cargo install tauri-cli --version "^2"
  cargo tauri build
  ```
- **Privacy Guarantees**: Loopback-only (`127.0.0.1:47821`) authenticated with an ephemeral per-session room token. Zero screenshots, zero desktop recording, zero keyboard monitoring, zero mic/camera access, and zero local disk message history by default.

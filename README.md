# Webchat — High-Speed Serverless P2P Chat & File Transfer

Zero-build, static GitHub Pages web app for direct peer-to-peer chat, fast WebRTC file transfer, collaborative drawing, and screen sharing.

## What's Upgraded
- **High-Speed Dual-Channel File Transfer**: Dedicated `file` WebRTC DataChannel (keeping chat/cancel/drawing instant), dynamic 64–128 KB SCTP chunks, 2 MB disk read-ahead pipelining, event-driven `bufferedamountlow` flow control (4 MB high-water / 1 MB low-water), 1 MB batched File System Access disk writes, and throttled progress UI with live speed + ETA.
- **Hidden Bugs Fixed**: Eliminated XSS in messages/filenames/PINs, fixed dropped chunks when desktop Save Folder is active, fixed leaked Cloud OTP polling interval, persisted QR Splitter setting, added transient ICE disconnect grace period, added delivered receipts, fixed 0-byte `NaN%`, added High-DPI canvas scaling, and switched Service Worker to network-first so GitHub Pages updates appear immediately.
- **Modern Desktop & Mobile UI**: Plus Jakarta Sans + JetBrains Mono typography, elevated desktop app frame, zero-scroll `100dvh` mobile layout, OLED dark mode, strict 1:1 QR aspect ratio lock, drag-and-drop + clipboard paste file sending, image lightbox, random PIN generator + invite link copy, Auto-Download toggle, and chat transcript export.

## Deploy to GitHub Pages
Upload all files in this folder directly to the root of your GitHub repository and enable **Settings → Pages → Deploy from branch**. No build step required.

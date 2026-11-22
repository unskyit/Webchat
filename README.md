# Webchat — Direct P2P Chat, Quick Transfer & Local History

Zero-build, static GitHub Pages PWA for direct peer-to-peer chat, high-speed file transfer, collaborative drawing, screen sharing, local chat history, and serverless Quick Connect.

## What's New in v15
- **Windows File Explorer & Android Share Integration (Quick Transfer)**:
  - Native PWA `file_handlers` (`window.launchQueue`, `single-client`) lets you right-click any file in Windows File Explorer → **Open with → Webchat** to launch Webchat with the file pre-loaded in a Quick Transfer staging tray (or send immediately if already connected).
  - Optional **Windows Right-Click Menu Setup** inside Settings generates a 1-click `.reg` file (user-level `HKCU`, no admin required) to add a top-level **"Quick Transfer with Webchat"** entry plus a matching remove `.reg` file.
  - Native Android **Web Share Target** (`share_target` + Service Worker `POST` inbox) lets you share images, files, text, or links directly from Android's Share sheet into Webchat.
- **WhatsApp-Style Recent Chats & Local History**:
  - Dedicated **Recent** tab on the home screen showing past participants with colored avatars, custom renameable names, last message preview, and smart timestamps.
  - **Select & Clear**: Delete individual selected chats, clear a single participant's messages, or clear all local history stored on your device (IndexedDB).
  - **Distinct Archive View**: Past conversations open in a clean read-only archive view with date divider pills, full timestamps, tap-to-copy text, image/drawing thumbnail previews, `.txt` export, and a 1-tap **Quick Connect** footer button.
- **Serverless Quick Connect**:
  - During your first encrypted WebRTC session (Cloud OTP or Offline QR), both devices exchange a private 256-bit `pairKey` stored only locally.
  - Later, both users simply open **Recent** and tap **⚡ Quick Connect** on each other's name—no PIN typing and no custom server. Both devices derive the same unguessable private rendezvous room ID (`SHA-256`) and auto-negotiate Host/Joiner roles with deterministic glare resolution.
- **Redesigned Drawing Toolbar**:
  - Floating, zero-horizontal-scroll toolbar with crisp inline SVG icons, quick-tap color swatches + custom picker, brush sizes, **Undo & Redo**, clear, save PNG, native share, send to chat, and collapse toggle.

## Deploy to GitHub Pages
Upload all files in this folder directly to the root of your GitHub repository and enable **Settings → Pages → Deploy from branch**. No build step required.

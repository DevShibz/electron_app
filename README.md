# Movie Share

Windows (Electron) app to send movies from your PC to your phone over Wi-Fi — and send files back.

## How it works
The app runs a small web server on your PC. Your phone scans the QR code and opens a page in its browser
(no app install needed) where it can **Play** (streams, seekable) or **Save** each shared movie, and **upload** files back to the PC
(saved to `Downloads\MovieShare`). The URL contains a random token, so only people with the QR/link can access it.

## Run
```
npm install
npm start
```
## Build Windows installer / portable .exe
Run on Windows:
```
npm run dist
```
Output is in `dist/`.



## Notes
- PC and phone must be on the same Wi-Fi/network.
- If Windows Firewall prompts, click **Allow** (private networks).
- Phones can't play every format (e.g. `.mkv`/`.avi` may not play in-browser) — use **Save** and open in VLC/MX Player.

## Player choice, subtitles, install
- Tapping **Play** on the phone asks which player to use (browser, VLC, Infuse/MX Player, system player, or copy link). Tick "Always use my choice" to skip the prompt; the Library tab shows a **Change** link to reset it.
- Subtitles (`.srt`, `.vtt`, `.ass`) sitting next to a movie with the same name (e.g. `Movie.srt`, `Movie.en.srt`) are detected automatically (a **CC** badge shows) and loaded in the browser player and passed to VLC. In the browser player, **CC＋** loads a subtitle file from the phone.
- **Install as an app:** tap **📲 Install** (or Safari → Share → Add to Home Screen). The link keeps the same address while your PC's IP stays the same; use your router's DHCP reservation to pin it. Full offline-capable PWA install needs HTTPS, which a plain LAN address doesn't have, so browsers add it as a home-screen app instead.

## HTTPS (so the phone can install the app)
The app also serves `https://<pc-ip>:8443/...` using a private certificate authority it creates on first run (stored in the app's data folder; the CA key never leaves the PC). One-time setup per phone: tap **📲 Install** on the phone page → download the certificate → install/trust it (steps are shown) → open the secure link → Install. Choose the **Secure (HTTPS)** address in the desktop app's dropdown to get a QR code for it.

## Android TV app (APK)
`src/assets/MovieShare-TV.apk` is a small TV app: **folders as the root → open a folder → pick a movie → Play**, which opens the movie in **VLC** (default; switch to "Ask every time" in Settings).
- **Install on the TV (easiest):** install the free **Downloader** app on the TV, open it, and type the address shown in the PC app's **📺 Android TV app** panel (`http://<pc-ip>:8080/tv.apk`). Allow "install unknown apps" when asked.
- **First run:** the TV app asks for the 6-digit code shown in the same PC panel, finds your PC on the network by itself, and remembers it.
- Install **VLC for Android** on the TV (Play Store) — subtitles next to a movie are passed to VLC automatically.
- Rebuild the APK (no Android Studio needed; JDK 17+): `tv-app/build.sh`

## Start with Windows (background)
Build the installer on Windows with `npm run dist` and run `dist\Movie Share Setup *.exe`. The installed app:
- starts automatically when you sign in to Windows, minimised to the **system tray** (no window), so phones/TV can connect right away;
- keeps running when you close the window (tray icon → **Open Movie Share** / **Start with Windows** on/off / **Quit**);
- only allows one copy at a time.
`npm start` (development) doesn't register auto-start. The first time, Windows Firewall asks for permission — click **Allow** (private networks).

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

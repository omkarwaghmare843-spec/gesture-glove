# Gesture Glove

Arduino Nano (or Uno) + 5 flex sensors + HC-05 → 9 finger gestures → web app that shows the configured text in big letters and speaks it.

- `src/` – React (Vite) web app. **Home** = connect + big text; **Configure** = per-gesture text, voice, calibration, live sensor bars, "Test" buttons (work without hardware).
- `firmware/gesture_glove/gesture_glove.ino` – Arduino sketch (wiring in header comment).

## Run
```
npm install
npm run dev      # http://localhost:5173  (Web Serial works on localhost)
```

## Bluetooth note
The HC-05 is Bluetooth **Classic** (SPP); Web Bluetooth cannot talk to it. The app uses the **Web Serial API over Bluetooth RFCOMM**
(Chrome/Edge 117+, desktop and Android). Pair the HC-05 in the OS first (PIN 1234/0000), then press *Connect HC-05*.
On Windows press *Connect COM port* and pick **Standard Serial over Bluetooth link** (the HC-05). **USB-SERIAL CH340** is the Nano's
USB cable; it carries the same data, so it also works for testing without Bluetooth.
iOS/Safari doesn't support either API. A BLE UART module (HM-10/HC-08) can be used via the *Connect BLE module* button.

## Gestures (1 = bent; Thumb, Index, Middle, Ring, Pinky)
1 Fist 11111 · 2 Open 00000 · 3 Point 10111 · 4 Peace 10011 · 5 Thumbs-up 01111 · 6 Pinky 11110 · 7 Rock 10110 · 8 Three 10001 · 9 Four 10000

Run **Calibrate** (Configure page) after first wearing the glove: open and close your hand slowly for 10 s (each finger shows ✓ OK once it moved enough; fingers can be done one at a time). Values persist in EEPROM.

## Deploy
```
git init && git add -A && git commit -m "Gesture glove app"
git remote add origin <your-github-repo-url> && git push -u origin main
```
Then import the repo in Vercel (framework auto-detected as Vite), or `npx vercel --prod`. HTTPS is required for Bluetooth APIs; Vercel provides it.

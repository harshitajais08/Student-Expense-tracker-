# Expense Tracker

Track spending by **day, week, month, and year**, set a daily budget, and see how much extra you spent. Includes a backend with accounts, persistence, and a payment-ingest endpoint for phone SMS/notification forwarders.

## Features

- **Accounts**: sign up / log in with email + password (hashed with scrypt, session tokens hashed on the server)
- **Expenses**: amount, category, date, note, and source (`manual`, `upi`, `phonepe`, `paytm`, `bhim`, `sms`, `api`)
- **Period totals**: Today, This Week, This Month, This Year
- **Daily budget** with extra-spent / remaining indicators
- **Category breakdown** and expense list
- **Light/Dark mode**
- **Payment auto-sync bridge**: link PhonePe / Paytm / BHIM / Google Pay / bank by mobile number and forward UPI/bank payment SMS from an Android forwarder
- **Works on Android, iPhone/iPad, Mac, Windows, and Linux** in a modern browser
- **Installable PWA** with app icons, offline shell, and home-screen support

## Run in development

```bash
npm install
npm run dev
```

This starts:

- Web app: `http://127.0.0.1:5173`
- API: `http://127.0.0.1:4000`
- Vite proxies `/api` to the backend

## Production

```bash
npm run build
npm start
```

The Express server serves the built frontend and API together at `http://127.0.0.1:4000`.

## Use on your phone (Android / iPhone)

Your phone cannot open `localhost` or `127.0.0.1` — those mean “this phone”. Use your computer’s Wi‑Fi address instead.

1. Keep the phone and computer on the **same Wi‑Fi network**.
2. Turn off VPNs on both devices.
3. Start the app so it listens on your network:

```bash
# development (web + API)
npm run dev:lan

# or production (build first, then one server)
npm run build
npm run start:lan
```

4. Find your computer’s Wi‑Fi IP:

```bash
# macOS
ipconfig getifaddr en0

# Windows
ipconfig
```

5. Open this on the phone (example):

```text
http://192.168.0.100:5180   (development)
http://192.168.0.100:4000   (production)
```

The terminal prints the exact **Network** / **On your phone** URL when it starts. If the page still does not load, check that the router is not using “AP isolation” / “guest network”, and allow Node.js in your computer’s firewall.

### Install it like an app

- **Android (Chrome)**: menu → **Install app**
- **iPhone/iPad (Safari)**: Share → **Add to Home Screen**
- **Mac (Safari)**: File → **Add to Dock**
- **Chrome/Edge (desktop)**: install icon in the address bar

> This works in current Chrome, Safari, Edge, and Firefox. Very old browser versions are not supported because React 19 and Vite require a modern browser.

## Open on your phone without Wi‑Fi (public link)

A public tunnel lets your phone open the app over mobile data. Your computer must stay awake and the app must stay running.

```bash
npm run build
npm run start:public
```

This starts the production app and a Cloudflare quick tunnel, then prints a public URL like:

```text
https://luxury-challenges-cio-propecia.trycloudflare.com
```

Open that HTTPS link on your phone — it works on mobile data, with the phone on any network. On macOS you can also double-click `start-public.command`. The first run downloads the small `cloudflared` helper into `.tools/`. The free tunnel URL changes when you restart it.

> The tunnel is **public while it runs**. Keep the link private and press `Ctrl+C` when you are done. For a permanent link, deploy the app to a hosting provider with HTTPS.

## Phone / UPI auto-sync

Direct bank/UPI provider APIs (PhonePe, Paytm, BHIM) require regulated integrations and user consent. This app provides a practical bridge:

1. Log in and open **Payment auto-sync → Link a payment method**.
2. Choose PhonePe / Paytm / BHIM / Google Pay / Bank, enter the mobile number linked to your bank, and create the key (shown once).
3. Install an Android SMS/notification forwarder app.
4. Forward payment messages to `POST /api/ingest/payment` with header `x-api-key: YOUR_KEY`.
5. Send JSON such as:

```json
{ "text": "Rs.120 debited from A/c to SWIGGY" }
```

The server extracts the amount and merchant and adds the expense automatically. You can also send structured data:

```json
{ "amount": 120, "note": "Swiggy", "source": "upi", "date": "2026-12-07" }
```

> Never share your ingest key publicly. Keys are hashed on the server and can be deleted at any time.

## Project layout

```text
server/               Express API, auth, JSON persistence
shared/types.ts       Shared expense/user types
src/App.tsx           App UI and tracking logic
src/api.ts            API client
src/index.css         Styling and themes
public/               Favicon, PWA manifest, service worker
public/logos/         Payment app logos used for identification
data/app.json         Local server data (ignored by git)
```

> Brand names and logos such as PhonePe, Paytm, BHIM, and Google Pay are trademarks of their respective owners. They are used here only to identify the payment method you choose.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Start API + web dev server on this computer only |
| `npm run dev:lan` | Start API + web dev server for phones on the same Wi‑Fi (port 5180) |
| `npm run build` | Typecheck and build into `dist/` |
| `npm start` | Serve production app + API on port 4000 |
| `npm run start:lan` | Serve production app + API to phones on the same Wi‑Fi |
| `npm run typecheck` | TypeScript check |

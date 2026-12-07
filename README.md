# Expense Tracker

Track spending by **day, week, month, and year**, set a daily budget, and see how much extra you spent. Includes a backend with accounts, persistence, and a payment-ingest endpoint for phone SMS/notification forwarders.

## Features

- **Accounts**: sign up / log in with email + password (hashed with scrypt, session tokens hashed on the server)
- **Expenses**: amount, category, date, note, and source (`manual`, `upi`, `phonepe`, `paytm`, `bhim`, `sms`, `api`)
- **Period totals**: Today, This Week, This Month, This Year
- **Daily budget** with extra-spent / remaining indicators
- **Category breakdown** and expense list
- **Light/Dark mode**
- **Payment auto-sync bridge**: create an ingest key and forward UPI/bank payment SMS from an Android forwarder
- **PWA support** (manifest + service worker)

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

## Phone / UPI auto-sync

Direct bank/UPI provider APIs (PhonePe, Paytm, BHIM) require regulated integrations and user consent. This app provides a practical bridge:

1. Log in and open **Payment auto-sync → Phone forwarder**.
2. Create a key (shown once).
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
data/app.json         Local server data (ignored by git)
```

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Start API + web dev server |
| `npm run build` | Typecheck and build into `dist/` |
| `npm start` | Serve production app + API on port 4000 |
| `npm run typecheck` | TypeScript check |

# Student Expense Tracker

A simple student-focused expense tracker to monitor spending by **day, week, month, and year**. Set a daily budget, see extra spending, and track where your money goes.

## Features

- **Add expenses** with amount, category, date, and optional note
- **Period totals** for Today, This Week, This Month, and This Year
- **Daily budget** with “extra spent today” / remaining budget indicator
- **Category breakdown** and expense list for the selected period
- **Light/Dark mode** toggle (saved in browser)
- **Local sign up / log in** so each email has separate local data on the device
- **PWA support** (manifest + service worker) for installable app-like use

## Run locally

```bash
npm install
npm run dev
```

Then open the local URL shown by Vite (usually `http://127.0.0.1:5173`).

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Start development server |
| `npm run build` | Typecheck and build into `dist/` |
| `npm run preview` | Preview production build |
| `npm run typecheck` | TypeScript check |

## Important notes

- **Data storage:** Expenses, budget, theme, and local accounts are stored in `localStorage` on the current browser/device.
- **Auto-sync limitation:** Automatic tracking from bank accounts, PhonePe, Paytm, BHIM, or scanner apps is **not connected** in this local app. Real auto-sync requires a secure backend and official bank/UPI provider integrations with user consent/compliance.

## Project layout

```text
index.html              Vite entry
public/                 Favicon, manifest, service worker
src/App.tsx             App UI, auth, expense tracking logic
src/index.css           Styling
src/types.ts            Shared types
src/main.tsx            React entry
```

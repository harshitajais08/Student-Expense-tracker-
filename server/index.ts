import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import type { Expense } from '../shared/types';
import { createIngestKey, createToken, hashPassword, hashToken, isEmail, verifyPassword } from './auth';
import {
  findUserByEmail,
  findUserByIngestKey,
  findUserByToken,
  sortExpenses,
  updateDb,
  type UserRecord
} from './store';

const here = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(here, '..', 'dist');
const PORT = Number(process.env.PORT ?? 4000);
const HOST = process.env.HOST ?? '127.0.0.1';

function lanAddresses(): string[] {
  const addresses: string[] = [];
  for (const list of Object.values(networkInterfaces())) {
    for (const net of list ?? []) {
      if (net.family === 'IPv4' && !net.internal) addresses.push(net.address);
    }
  }
  return addresses;
}
const MAX_NOTE = 300;
const MAX_TEXT = 2000;

class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const app = express();
app.use(express.json({ limit: '256kb' }));

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function cleanText(value: unknown, max = MAX_NOTE): string {
  if (typeof value !== 'string') return '';
  return value.trim().replace(/\s+/g, ' ').slice(0, max);
}

function dateKey(value: unknown): string {
  const text = cleanText(value, 40);
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  return new Date().toISOString().slice(0, 10);
}

function publicUser(user: UserRecord) {
  return { email: user.email, createdAt: user.createdAt };
}

async function requireUser(req: Request): Promise<UserRecord> {
  const header = req.header('authorization') ?? '';
  const token = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : '';
  if (!token) throw new HttpError(401, 'Please log in.');
  const user = await findUserByToken(hashToken(token));
  if (!user) throw new HttpError(401, 'Session expired. Please log in again.');
  return user;
}

function parseAmount(value: unknown): number {
  const amount = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(amount) || amount <= 0 || amount > 100_000_000) {
    throw new HttpError(400, 'Enter a valid amount.');
  }
  return Math.round(amount * 100) / 100;
}

function parseSmsText(text: string): { amount: number; note: string } | null {
  // Handles common UPI/bank messages like:
  // "Rs.120 debited ... to SWIGGY", "INR 45.50 paid to Metro", "₹99 spent at Canteen"
  const amountMatch =
    text.match(/(?:rs\.?|inr|₹)\s*([0-9]+(?:[.,][0-9]{1,2})?)/i) ??
    text.match(/([0-9]+(?:[.,][0-9]{1,2})?)\s*(?:rs\.?|inr|₹)/i);
  if (!amountMatch) return null;
  const amount = Number(amountMatch[1].replace(',', '.'));
  if (!Number.isFinite(amount) || amount <= 0) return null;

  const toMatch =
    text.match(/\bto\s+([A-Za-z0-9@._\- ]{2,40})/i) ??
    text.match(/\bat\s+([A-Za-z0-9@._\- ]{2,40})/i);
  const note = toMatch ? cleanText(toMatch[1]) : cleanText(text, 80);
  return { amount, note };
}

/* ---------------------------------- Auth ---------------------------------- */

app.post('/api/auth/signup', async (req, res) => {
  const body: unknown = req.body;
  if (!isRecord(body)) throw new HttpError(400, 'Invalid request.');
  const email = cleanText(body.email, 160).toLowerCase();
  const password = typeof body.password === 'string' ? body.password : '';

  if (!isEmail(email)) throw new HttpError(400, 'Enter a valid email address.');
  if (password.length < 6) throw new HttpError(400, 'Password must be at least 6 characters.');

  const existing = await findUserByEmail(email);
  if (existing) throw new HttpError(409, 'This email is already registered.');

  const { hash, salt } = await hashPassword(password);
  const token = createToken();
  const user: UserRecord = {
    id: randomUUID(),
    email,
    passwordHash: hash,
    passwordSalt: salt,
    createdAt: new Date().toISOString(),
    dailyBudget: 0,
    expenses: [],
    tokens: [{ tokenHash: hashToken(token), createdAt: new Date().toISOString() }],
    ingestKeys: [],
    linkedMethods: []
  };

  await updateDb((db) => {
    if (db.users.some((u) => u.email === email)) {
      throw new HttpError(409, 'This email is already registered.');
    }
    db.users.push(user);
  });

  res.status(201).json({ token, user: publicUser(user) });
});

app.post('/api/auth/login', async (req, res) => {
  const body: unknown = req.body;
  if (!isRecord(body)) throw new HttpError(400, 'Invalid request.');
  const email = cleanText(body.email, 160).toLowerCase();
  const password = typeof body.password === 'string' ? body.password : '';

  const user = await findUserByEmail(email);
  if (!user) throw new HttpError(401, 'Invalid email or password.');
  const ok = await verifyPassword(password, user.passwordHash, user.passwordSalt);
  if (!ok) throw new HttpError(401, 'Invalid email or password.');

  const token = createToken();
  await updateDb((db) => {
    const target = db.users.find((u) => u.id === user.id);
    if (!target) throw new HttpError(401, 'Invalid email or password.');
    target.tokens.push({ tokenHash: hashToken(token), createdAt: new Date().toISOString() });
  });

  res.json({ token, user: publicUser(user) });
});

app.post('/api/auth/logout', async (req, res) => {
  const header = req.header('authorization') ?? '';
  const token = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : '';
  if (!token) {
    res.json({ ok: true });
    return;
  }
  const tokenHash = hashToken(token);
  await updateDb((db) => {
    for (const user of db.users) {
      user.tokens = user.tokens.filter((t) => t.tokenHash !== tokenHash);
    }
  });
  res.json({ ok: true });
});

app.get('/api/me', async (req, res) => {
  const user = await requireUser(req);
  res.json({ user: publicUser(user) });
});

/* -------------------------------- Expenses -------------------------------- */

app.get('/api/expenses', async (req, res) => {
  const user = await requireUser(req);
  res.json({ expenses: sortExpenses(user.expenses), dailyBudget: user.dailyBudget });
});

app.post('/api/expenses', async (req, res) => {
  const user = await requireUser(req);
  const body: unknown = req.body;
  if (!isRecord(body)) throw new HttpError(400, 'Invalid request.');

  const expense: Expense = {
    id: randomUUID(),
    amount: parseAmount(body.amount),
    category: cleanText(body.category, 40) || 'Other',
    note: cleanText(body.note),
    date: dateKey(body.date),
    createdAt: new Date().toISOString(),
    source: cleanText(body.source, 30) || 'manual'
  };

  await updateDb((db) => {
    const target = db.users.find((u) => u.id === user.id);
    if (!target) throw new HttpError(401, 'Please log in.');
    target.expenses.unshift(expense);
  });

  res.status(201).json({ expense });
});

app.delete('/api/expenses/:id', async (req, res) => {
  const user = await requireUser(req);
  const { id } = req.params;

  await updateDb((db) => {
    const target = db.users.find((u) => u.id === user.id);
    if (!target) throw new HttpError(401, 'Please log in.');
    const before = target.expenses.length;
    target.expenses = target.expenses.filter((e) => e.id !== id);
    if (target.expenses.length === before) throw new HttpError(404, 'Expense not found.');
  });

  res.json({ ok: true });
});

/* --------------------------------- Budget --------------------------------- */

app.get('/api/budget', async (req, res) => {
  const user = await requireUser(req);
  res.json({ dailyBudget: user.dailyBudget });
});

app.put('/api/budget', async (req, res) => {
  const user = await requireUser(req);
  const body: unknown = req.body;
  if (!isRecord(body)) throw new HttpError(400, 'Invalid request.');
  const value = typeof body.dailyBudget === 'number' ? body.dailyBudget : Number(body.dailyBudget);
  if (!Number.isFinite(value) || value < 0) throw new HttpError(400, 'Enter a valid budget.');

  await updateDb((db) => {
    const target = db.users.find((u) => u.id === user.id);
    if (!target) throw new HttpError(401, 'Please log in.');
    target.dailyBudget = Math.round(value * 100) / 100;
  });

  res.json({ dailyBudget: Math.round(value * 100) / 100 });
});

/* ------------------------------- Ingest keys ------------------------------- */

app.get('/api/ingest-keys', async (req, res) => {
  const user = await requireUser(req);
  res.json({
    keys: user.ingestKeys.map((k) => ({
      id: k.id,
      label: k.label,
      createdAt: k.createdAt,
      lastUsedAt: k.lastUsedAt
    }))
  });
});

app.post('/api/ingest-keys', async (req, res) => {
  const user = await requireUser(req);
  const body: unknown = req.body;
  const label = isRecord(body) ? cleanText(body.label, 60) || 'Phone forwarder' : 'Phone forwarder';
  const rawKey = createIngestKey();
  const record = {
    id: randomUUID(),
    keyHash: hashToken(rawKey),
    label,
    createdAt: new Date().toISOString()
  };

  await updateDb((db) => {
    const target = db.users.find((u) => u.id === user.id);
    if (!target) throw new HttpError(401, 'Please log in.');
    target.ingestKeys.push(record);
  });

  // The raw key is shown only once.
  res.status(201).json({ key: rawKey, record: { id: record.id, label: record.label, createdAt: record.createdAt } });
});

app.delete('/api/ingest-keys/:id', async (req, res) => {
  const user = await requireUser(req);
  const { id } = req.params;
  await updateDb((db) => {
    const target = db.users.find((u) => u.id === user.id);
    if (!target) throw new HttpError(401, 'Please log in.');
    target.ingestKeys = target.ingestKeys.filter((k) => k.id !== id);
  });
  res.json({ ok: true });
});

/* ---------------------------- Linked methods ----------------------------- */

app.get('/api/linked-methods', async (req, res) => {
  const user = await requireUser(req);
  res.json({ methods: user.linkedMethods });
});

app.post('/api/linked-methods', async (req, res) => {
  const user = await requireUser(req);
  const body: unknown = req.body;
  if (!isRecord(body)) throw new HttpError(400, 'Invalid request.');

  const provider = cleanText(body.provider, 40);
  if (!provider) throw new HttpError(400, 'Choose a payment app.');

  const phone = cleanText(body.phone, 30).replace(/\D/g, '');
  if (phone.length < 10 || phone.length > 15) {
    throw new HttpError(400, 'Enter the mobile number linked to your bank.');
  }

  const upiId = cleanText(body.upiId, 120);
  if (upiId && !/^[a-zA-Z0-9._-]{2,}@[a-zA-Z]{2,}$/.test(upiId)) {
    throw new HttpError(400, 'Enter a valid UPI ID, like name@bank.');
  }

  const bank = cleanText(body.bank, 80);
  const createdAt = new Date().toISOString();
  const methodId = randomUUID();
  const keyId = randomUUID();
  const rawKey = createIngestKey();

  const method = {
    id: methodId,
    provider,
    phone,
    upiId: upiId || undefined,
    bank: bank || undefined,
    createdAt,
    ingestKeyId: keyId
  };

  await updateDb((db) => {
    const target = db.users.find((u) => u.id === user.id);
    if (!target) throw new HttpError(401, 'Please log in.');
    target.linkedMethods.unshift(method);
    target.ingestKeys.push({
      id: keyId,
      keyHash: hashToken(rawKey),
      label: `${provider} · ${phone.slice(-4)}`,
      createdAt
    });
  });

  // The forwarding key is shown once so the user can connect SMS forwarding.
  res.status(201).json({ method, key: rawKey });
});

app.delete('/api/linked-methods/:id', async (req, res) => {
  const user = await requireUser(req);
  const { id } = req.params;

  await updateDb((db) => {
    const target = db.users.find((u) => u.id === user.id);
    if (!target) throw new HttpError(401, 'Please log in.');
    const method = target.linkedMethods.find((m) => m.id === id);
    if (!method) throw new HttpError(404, 'Linked method not found.');

    target.linkedMethods = target.linkedMethods.filter((m) => m.id !== id);
    if (method.ingestKeyId) {
      target.ingestKeys = target.ingestKeys.filter((k) => k.id !== method.ingestKeyId);
    }
  });

  res.json({ ok: true });
});

/* ----------------------------- Payment ingest ----------------------------- */

async function ingestPayment(req: Request): Promise<{ expense: Expense; user: UserRecord }> {
  const headerKey = req.header('x-api-key') ?? '';
  const authHeader = req.header('authorization') ?? '';
  const bearer = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
  const rawKey = headerKey || bearer;

  let user: UserRecord | null = null;
  if (rawKey) {
    user = await findUserByIngestKey(hashToken(rawKey));
  }
  // Allow the logged-in UI to simulate/test ingestion with a session token too.
  if (!user) {
    try {
      user = await requireUser(req);
    } catch {
      user = null;
    }
  }
  if (!user) throw new HttpError(401, 'Invalid API key.');

  const body: unknown = req.body;
  if (!isRecord(body)) throw new HttpError(400, 'Invalid request.');

  let amount: number | null = null;
  let note = '';
  const text = cleanText(body.text, MAX_TEXT);
  if (text) {
    const parsed = parseSmsText(text);
    if (parsed) {
      amount = parsed.amount;
      note = parsed.note;
    }
  }
  if (body.amount !== undefined) amount = parseAmount(body.amount);
  if (note === '') note = cleanText(body.note) || cleanText(body.merchant) || text.slice(0, 120);
  if (!amount) throw new HttpError(400, 'Could not find an amount in the payment.');

  const expense: Expense = {
    id: randomUUID(),
    amount,
    category: cleanText(body.category, 40) || 'Other',
    note,
    date: dateKey(body.date),
    createdAt: new Date().toISOString(),
    source: cleanText(body.source, 30) || 'upi',
    reference: cleanText(body.reference, 120) || undefined
  };

  await updateDb((db) => {
    const target = db.users.find((u) => u.id === user!.id);
    if (!target) throw new HttpError(401, 'Invalid API key.');
    const nowIso = new Date().toISOString();
    let usedIngestKey = false;
    for (const key of target.ingestKeys) {
      if (rawKey && key.keyHash === hashToken(rawKey)) {
        usedIngestKey = true;
        key.lastUsedAt = nowIso;
        for (const method of target.linkedMethods) {
          if (method.ingestKeyId === key.id) method.lastSyncedAt = nowIso;
        }
      }
    }
    // A test payment sent from the logged-in app keeps linked methods fresh.
    if (!usedIngestKey) {
      for (const method of target.linkedMethods) method.lastSyncedAt = nowIso;
    }
    target.expenses.unshift(expense);
  });

  return { expense, user };
}

app.post('/api/ingest/payment', async (req, res) => {
  const { expense } = await ingestPayment(req);
  res.status(201).json({ ok: true, expense });
});

app.get('/api/ingest/payment', async (_req, res) => {
  res.json({
    ok: true,
    message: 'POST payment data here with header x-api-key. Amount fields or SMS text are supported.'
  });
});

/* --------------------------------- Static --------------------------------- */

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Not found.' });
});

if (existsSync(path.join(DIST_DIR, 'index.html'))) {
  app.use(express.static(DIST_DIR));
  app.use((req: Request, res: Response, next: NextFunction) => {
    if ((req.method !== 'GET' && req.method !== 'HEAD') || !req.accepts('html')) {
      next();
      return;
    }
    res.sendFile(path.join(DIST_DIR, 'index.html'), (error) => {
      if (error) next(error);
    });
  });
}

app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
  const status =
    error instanceof HttpError
      ? error.status
      : isRecord(error) && typeof error.status === 'number' && error.status >= 400 && error.status < 500
        ? error.status
        : 500;
  if (status >= 500) console.error('[api]', error);
  res.status(status).json({ error: error instanceof Error ? error.message : 'Something went wrong.' });
});

app.listen(PORT, HOST, () => {
  console.log(`[api] Expense Tracker backend running at http://127.0.0.1:${PORT}`);
  if (HOST === '0.0.0.0') {
    for (const address of lanAddresses()) {
      console.log(`[api] On your phone (same Wi-Fi): http://${address}:${PORT}`);
    }
  }
});

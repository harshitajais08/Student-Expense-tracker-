import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import type { HistoryEntry } from '../shared/types';
import { readState, updateState } from './store';

const here = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(here, '..', 'dist');
const PORT = Number(process.env.PORT ?? 4000);
const MAX_TEXT_LENGTH = 500;

class HttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const app = express();
app.use(express.json({ limit: '200kb' }));

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function cleanText(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.trim().replace(/\s+/g, ' ').slice(0, MAX_TEXT_LENGTH);
}

function isoOrNow(value: unknown): string {
  if (typeof value === 'string' && !Number.isNaN(Date.parse(value))) {
    return new Date(value).toISOString();
  }
  return new Date().toISOString();
}

function insertIndex(value: unknown, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(Math.trunc(value), max));
}

function parseHistoryEntry(value: unknown): HistoryEntry {
  if (!isRecord(value)) throw new HttpError(400, 'Invalid history entry.');
  const id = typeof value.id === 'string' ? value.id : '';
  const text = cleanText(value.text);
  if (!id || !text) throw new HttpError(400, 'Invalid history entry.');
  return {
    id,
    text,
    createdAt: isoOrNow(value.createdAt),
    completedAt: isoOrNow(value.completedAt)
  };
}

/* ---------------------------------- API ---------------------------------- */

app.get('/api/state', async (_req, res) => {
  res.json(await readState());
});

app.post('/api/tasks', async (req, res) => {
  const body: unknown = req.body;
  if (!isRecord(body)) throw new HttpError(400, 'Invalid request body.');

  const text = cleanText(body.text);
  if (!text) throw new HttpError(400, 'Task text is required.');

  const id = typeof body.id === 'string' && body.id ? body.id : randomUUID();
  const createdAt = isoOrNow(body.createdAt);

  const state = await updateState(current => {
    const exists =
      current.tasks.some(task => task.id === id) ||
      current.history.some(entry => entry.id === id);
    if (exists) throw new HttpError(409, 'That task already exists.');

    const at = insertIndex(body.index, current.tasks.length);
    current.tasks.splice(at, 0, { id, text, createdAt });
  });

  res.status(201).json(state);
});

app.patch('/api/tasks/:id/complete', async (req, res) => {
  const { id } = req.params;

  const state = await updateState(current => {
    const index = current.tasks.findIndex(task => task.id === id);
    if (index === -1) throw new HttpError(404, 'Task not found.');

    const [task] = current.tasks.splice(index, 1);
    current.history.unshift({ ...task, completedAt: new Date().toISOString() });
  });

  res.json(state);
});

app.patch('/api/tasks/:id/restore', async (req, res) => {
  const { id } = req.params;

  const state = await updateState(current => {
    const index = current.history.findIndex(entry => entry.id === id);
    if (index === -1) throw new HttpError(404, 'Completed task not found.');

    const [entry] = current.history.splice(index, 1);
    current.tasks.unshift({ id: entry.id, text: entry.text, createdAt: entry.createdAt });
  });

  res.json(state);
});

app.delete('/api/tasks/:id', async (req, res) => {
  const { id } = req.params;

  const state = await updateState(current => {
    const index = current.tasks.findIndex(task => task.id === id);
    if (index === -1) throw new HttpError(404, 'Task not found.');
    current.tasks.splice(index, 1);
  });

  res.json(state);
});

app.delete('/api/history/:id', async (req, res) => {
  const { id } = req.params;

  const state = await updateState(current => {
    const index = current.history.findIndex(entry => entry.id === id);
    if (index === -1) throw new HttpError(404, 'History entry not found.');
    current.history.splice(index, 1);
  });

  res.json(state);
});

app.delete('/api/history', async (_req, res) => {
  const state = await updateState(current => {
    current.history = [];
  });
  res.json(state);
});

// Used to undo a single history deletion.
app.post('/api/history', async (req, res) => {
  const body: unknown = req.body;
  if (!isRecord(body)) throw new HttpError(400, 'Invalid request body.');

  const entry = parseHistoryEntry(body.entry);

  const state = await updateState(current => {
    const exists =
      current.history.some(item => item.id === entry.id) ||
      current.tasks.some(task => task.id === entry.id);
    if (exists) throw new HttpError(409, 'That history entry already exists.');

    const at = insertIndex(body.index, current.history.length);
    current.history.splice(at, 0, entry);
  });

  res.status(201).json(state);
});

// Used to undo "clear history".
app.post('/api/history/bulk', async (req, res) => {
  const body: unknown = req.body;
  if (!isRecord(body) || !Array.isArray(body.entries)) {
    throw new HttpError(400, 'Expected an entries array.');
  }

  const entries = body.entries.map(parseHistoryEntry);

  const state = await updateState(current => {
    const taken = new Set([
      ...current.history.map(entry => entry.id),
      ...current.tasks.map(task => task.id)
    ]);
    const restored = entries.filter(entry => !taken.has(entry.id));
    current.history = [...restored, ...current.history];
  });

  res.json(state);
});

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Not found.' });
});

/* ------------------------------- Production ------------------------------ */

if (existsSync(path.join(DIST_DIR, 'index.html'))) {
  app.use(express.static(DIST_DIR));
  app.use((req: Request, res: Response, next: NextFunction) => {
    if ((req.method !== 'GET' && req.method !== 'HEAD') || !req.accepts('html')) {
      next();
      return;
    }
    res.sendFile(path.join(DIST_DIR, 'index.html'), error => {
      if (error) next(error);
    });
  });
}

/* --------------------------------- Errors -------------------------------- */

app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
  const status =
    error instanceof HttpError
      ? error.status
      : isRecord(error) && typeof error.status === 'number' && error.status >= 400 && error.status < 500
        ? error.status
        : 500;

  if (status >= 500) console.error('[api]', error);

  res.status(status).json({
    error:
      error instanceof HttpError
        ? error.message
        : status < 500
          ? 'Invalid request.'
          : 'Something went wrong on the server.'
  });
});

const serverUrl = `http://127.0.0.1:${PORT}`;

app.listen(PORT, '127.0.0.1', () => {
  console.log(`[api] listening on ${serverUrl}`);
  if (existsSync(path.join(DIST_DIR, 'index.html'))) {
    console.log(`[app] ${serverUrl}`);
  }
});

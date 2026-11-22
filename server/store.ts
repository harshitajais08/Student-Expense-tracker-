import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AppState, HistoryEntry, Task } from '../shared/types';

const here = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(here, '..', 'data');
const DATA_FILE = path.join(DATA_DIR, 'tasks.json');

function emptyState(): AppState {
  return { tasks: [], history: [] };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isIsoDate(value: unknown): value is string {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value));
}

function isTask(value: unknown): value is Task {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.text === 'string' &&
    isIsoDate(value.createdAt)
  );
}

function isHistoryEntry(value: unknown): value is HistoryEntry {
  return isTask(value) && isIsoDate((value as { completedAt?: unknown }).completedAt);
}

function normalize(value: unknown): AppState {
  if (!isRecord(value)) return emptyState();
  return {
    tasks: Array.isArray(value.tasks) ? value.tasks.filter(isTask) : [],
    history: Array.isArray(value.history) ? value.history.filter(isHistoryEntry) : []
  };
}

/** Read tasks from disk. A missing file means a fresh list. */
export async function readState(): Promise<AppState> {
  try {
    const raw = await fs.readFile(DATA_FILE, 'utf8');
    return normalize(JSON.parse(raw));
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return emptyState();

    if (error instanceof SyntaxError) {
      // Never silently discard a damaged file: keep a copy and start fresh.
      const backup = `${DATA_FILE}.corrupt-${Date.now()}`;
      await fs.rename(DATA_FILE, backup).catch(() => undefined);
      console.warn(`[tasks] Could not parse ${DATA_FILE}. Moved it to ${backup}.`);
      return emptyState();
    }

    throw error;
  }
}

async function writeState(state: AppState): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const tempFile = `${DATA_FILE}.tmp`;
  await fs.writeFile(tempFile, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
  await fs.rename(tempFile, DATA_FILE);
}

// Serialize writes so two quick actions can never overwrite each other.
let chain: Promise<unknown> = Promise.resolve();

export function updateState(mutate: (state: AppState) => void): Promise<AppState> {
  const run = async (): Promise<AppState> => {
    const state = await readState();
    mutate(state);
    await writeState(state);
    return state;
  };

  const result = chain.then(run, run);
  chain = result.catch(() => undefined);
  return result;
}

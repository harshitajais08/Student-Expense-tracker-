import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Expense, LinkedMethod } from '../shared/types';

const here = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(here, '..', 'data');
const DATA_FILE = path.join(DATA_DIR, 'app.json');

export interface TokenRecord {
  tokenHash: string;
  createdAt: string;
}

export interface IngestKeyRecord {
  id: string;
  keyHash: string;
  label: string;
  createdAt: string;
  lastUsedAt?: string;
}

export interface UserRecord {
  id: string;
  email: string;
  passwordHash: string;
  passwordSalt: string;
  createdAt: string;
  dailyBudget: number;
  expenses: Expense[];
  tokens: TokenRecord[];
  ingestKeys: IngestKeyRecord[];
  linkedMethods: LinkedMethod[];
}

interface Database {
  users: UserRecord[];
}

function emptyDb(): Database {
  return { users: [] };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function normalizeExpense(value: unknown): Expense | null {
  if (!isRecord(value)) return null;
  const amount = typeof value.amount === 'number' ? value.amount : Number.NaN;
  if (!Number.isFinite(amount) || amount <= 0) return null;
  if (typeof value.date !== 'string') return null;
  return {
    id: asString(value.id),
    amount: Math.round(amount * 100) / 100,
    category: asString(value.category) || 'Other',
    note: asString(value.note),
    date: value.date,
    createdAt: asString(value.createdAt) || new Date().toISOString(),
    source: asString(value.source) || 'manual',
    reference: typeof value.reference === 'string' ? value.reference : undefined
  };
}

function normalizeUser(value: unknown): UserRecord | null {
  if (!isRecord(value)) return null;
  const email = asString(value.email).toLowerCase();
  if (!email) return null;
  return {
    id: asString(value.id),
    email,
    passwordHash: asString(value.passwordHash),
    passwordSalt: asString(value.passwordSalt),
    createdAt: asString(value.createdAt) || new Date().toISOString(),
    dailyBudget: typeof value.dailyBudget === 'number' && value.dailyBudget >= 0 ? value.dailyBudget : 0,
    expenses: Array.isArray(value.expenses)
      ? (value.expenses.map(normalizeExpense).filter(Boolean) as Expense[])
      : [],
    tokens: Array.isArray(value.tokens)
      ? value.tokens.filter(
          (t): t is TokenRecord =>
            isRecord(t) && typeof t.tokenHash === 'string' && typeof t.createdAt === 'string'
        )
      : [],
    ingestKeys: Array.isArray(value.ingestKeys)
      ? value.ingestKeys.filter(
          (k): k is IngestKeyRecord =>
            isRecord(k) &&
            typeof k.id === 'string' &&
            typeof k.keyHash === 'string' &&
            typeof k.label === 'string' &&
            typeof k.createdAt === 'string'
        )
      : [],
    linkedMethods: Array.isArray(value.linkedMethods)
      ? value.linkedMethods
          .filter(
            (m): m is LinkedMethod =>
              isRecord(m) &&
              typeof m.id === 'string' &&
              typeof m.provider === 'string' &&
              typeof m.phone === 'string' &&
              typeof m.createdAt === 'string'
          )
          .map((m) => ({ ...m }))
      : []
  };
}

async function readDb(): Promise<Database> {
  try {
    const raw = await fs.readFile(DATA_FILE, 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || !Array.isArray(parsed.users)) return emptyDb();
    return { users: parsed.users.map(normalizeUser).filter(Boolean) as UserRecord[] };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return emptyDb();
    if (error instanceof SyntaxError) {
      const backup = `${DATA_FILE}.corrupt-${Date.now()}`;
      await fs.rename(DATA_FILE, backup).catch(() => undefined);
      console.warn(`[store] Could not parse ${DATA_FILE}. Moved it to ${backup}.`);
      return emptyDb();
    }
    throw error;
  }
}

async function writeDb(db: Database): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const temp = `${DATA_FILE}.tmp`;
  await fs.writeFile(temp, `${JSON.stringify(db, null, 2)}\n`, 'utf8');
  await fs.rename(temp, DATA_FILE);
}

let chain: Promise<unknown> = Promise.resolve();

export function updateDb<T>(mutate: (db: Database) => T): Promise<T> {
  const run = async (): Promise<T> => {
    const db = await readDb();
    const result = mutate(db);
    await writeDb(db);
    return result;
  };
  const result = chain.then(run, run);
  chain = result.catch(() => undefined);
  return result;
}

export async function findUserByEmail(email: string): Promise<UserRecord | null> {
  const db = await readDb();
  return db.users.find((u) => u.email === email.toLowerCase()) ?? null;
}

export async function findUserByToken(tokenHash: string): Promise<UserRecord | null> {
  const db = await readDb();
  return (
    db.users.find((u) => u.tokens.some((t) => t.tokenHash === tokenHash)) ?? null
  );
}

export async function findUserByIngestKey(keyHash: string): Promise<UserRecord | null> {
  const db = await readDb();
  return (
    db.users.find((u) => u.ingestKeys.some((k) => k.keyHash === keyHash)) ?? null
  );
}

export function sortExpenses(expenses: Expense[]): Expense[] {
  return [...expenses].sort((a, b) =>
    a.date === b.date ? b.createdAt.localeCompare(a.createdAt) : b.date.localeCompare(a.date)
  );
}

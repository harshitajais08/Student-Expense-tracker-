import type { Expense } from './types';

const TOKEN_KEY = 'expense-tracker:token';

export function getToken(): string | null {
  try {
    return window.localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setToken(token: string | null) {
  try {
    if (token) window.localStorage.setItem(TOKEN_KEY, token);
    else window.localStorage.removeItem(TOKEN_KEY);
  } catch {
    // ignore storage errors
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getToken();
  const headers = new Headers(options.headers || {});
  headers.set('content-type', 'application/json');
  if (token) headers.set('authorization', `Bearer ${token}`);

  const response = await fetch(path, { ...options, headers });
  const data = (await response.json().catch(() => ({}))) as { error?: string } & T;
  if (!response.ok) {
    throw new Error(data.error || 'Something went wrong.');
  }
  return data;
}

export interface PublicUser {
  email: string;
  createdAt: string;
}

export async function signup(email: string, password: string) {
  return request<{ token: string; user: PublicUser }>('/api/auth/signup', {
    method: 'POST',
    body: JSON.stringify({ email, password })
  });
}

export async function login(email: string, password: string) {
  return request<{ token: string; user: PublicUser }>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password })
  });
}

export async function logout() {
  await request<{ ok: true }>('/api/auth/logout', { method: 'POST' }).catch(() => undefined);
  setToken(null);
}

export async function me() {
  return request<{ user: PublicUser }>('/api/me');
}

export async function fetchExpenses() {
  return request<{ expenses: Expense[]; dailyBudget: number }>('/api/expenses');
}

export async function addExpense(input: {
  amount: number;
  category: string;
  note: string;
  date: string;
  source?: string;
}) {
  return request<{ expense: Expense }>('/api/expenses', {
    method: 'POST',
    body: JSON.stringify(input)
  });
}

export async function deleteExpense(id: string) {
  return request<{ ok: true }>(`/api/expenses/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function saveBudget(dailyBudget: number) {
  return request<{ dailyBudget: number }>('/api/budget', {
    method: 'PUT',
    body: JSON.stringify({ dailyBudget })
  });
}

export interface IngestKey {
  id: string;
  label: string;
  createdAt: string;
  lastUsedAt?: string;
}

export async function fetchIngestKeys() {
  return request<{ keys: IngestKey[] }>('/api/ingest-keys');
}

export async function createIngestKey(label: string) {
  return request<{ key: string; record: IngestKey }>('/api/ingest-keys', {
    method: 'POST',
    body: JSON.stringify({ label })
  });
}

export async function deleteIngestKey(id: string) {
  return request<{ ok: true }>(`/api/ingest-keys/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export interface LinkedMethod {
  id: string;
  provider: string;
  phone: string;
  upiId?: string;
  bank?: string;
  createdAt: string;
  lastSyncedAt?: string;
  ingestKeyId?: string;
}

export async function fetchLinkedMethods() {
  return request<{ methods: LinkedMethod[] }>('/api/linked-methods');
}

export async function linkMethod(input: {
  provider: string;
  phone: string;
  upiId?: string;
  bank?: string;
}) {
  return request<{ method: LinkedMethod; key: string }>('/api/linked-methods', {
    method: 'POST',
    body: JSON.stringify(input)
  });
}

export async function unlinkMethod(id: string) {
  return request<{ ok: true }>(`/api/linked-methods/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function simulatePayment(input: {
  amount: number;
  note: string;
  source?: string;
  category?: string;
}) {
  return request<{ ok: true; expense: Expense }>('/api/ingest/payment', {
    method: 'POST',
    body: JSON.stringify(input)
  });
}

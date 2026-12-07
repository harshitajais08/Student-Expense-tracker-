export interface Expense {
  id: string;
  amount: number;
  category: string;
  note: string;
  date: string; // YYYY-MM-DD
  createdAt: string;
  source: string; // manual | upi | phonepe | paytm | bhim | sms | api
  reference?: string;
}

export interface UserProfile {
  email: string;
  createdAt: string;
}

export interface IngestKey {
  id: string;
  label: string;
  createdAt: string;
  lastUsedAt?: string;
}

export const CATEGORIES = [
  'Food',
  'Transport',
  'Books',
  'Stationery',
  'Fun',
  'Subscriptions',
  'Shopping',
  'Other'
] as const;

export type Category = (typeof CATEGORIES)[number];

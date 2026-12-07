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

export interface LinkedMethod {
  id: string;
  provider: string; // PhonePe | Paytm | BHIM | Google Pay | Bank
  phone: string;
  upiId?: string;
  bank?: string;
  createdAt: string;
  lastSyncedAt?: string;
  ingestKeyId?: string;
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

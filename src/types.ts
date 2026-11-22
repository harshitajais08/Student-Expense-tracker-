export interface Expense {
  id: string;
  amount: number;
  category: string;
  note: string;
  date: string; // YYYY-MM-DD
  createdAt: string;
}

export type Period = 'day' | 'week' | 'month' | 'year';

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

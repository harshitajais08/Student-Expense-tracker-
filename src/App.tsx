import { useEffect, useMemo, useState } from 'react';
import { CATEGORIES, type Category, type Expense, type Period } from './types';

const THEME_KEY = 'student-expense-tracker:theme';
const USERS_KEY = 'student-expense-tracker:users';
const CURRENT_USER_KEY = 'student-expense-tracker:current-user';

type Theme = 'light' | 'dark';

interface UserRecord {
  email: string;
  password: string;
  createdAt: string;
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function userExpensesKey(email: string): string {
  return `student-expense-tracker:expenses:${normalizeEmail(email)}`;
}

function userBudgetKey(email: string): string {
  return `student-expense-tracker:budget:${normalizeEmail(email)}`;
}

function loadTheme(): Theme {
  try {
    const stored = window.localStorage.getItem(THEME_KEY);
    if (stored === 'light' || stored === 'dark') return stored;
  } catch {
    // ignore
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function loadUsers(): UserRecord[] {
  try {
    const raw = window.localStorage.getItem(USERS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((u): u is UserRecord => {
      if (!u || typeof u !== 'object') return false;
      const r = u as Record<string, unknown>;
      return typeof r.email === 'string' && typeof r.password === 'string' && typeof r.createdAt === 'string';
    });
  } catch {
    return [];
  }
}

function saveUsers(users: UserRecord[]) {
  window.localStorage.setItem(USERS_KEY, JSON.stringify(users));
}

function loadCurrentUser(): string | null {
  try {
    const email = window.localStorage.getItem(CURRENT_USER_KEY);
    return email ? normalizeEmail(email) : null;
  } catch {
    return null;
  }
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function toDateKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function todayKey(): string {
  return toDateKey(new Date());
}

function parseDateKey(key: string): Date {
  const [year, month, day] = key.split('-').map(Number);
  return new Date(year, (month || 1) - 1, day || 1);
}

function startOfWeek(date: Date): Date {
  const copy = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const day = copy.getDay();
  const diff = day === 0 ? -6 : 1 - day; // Monday start
  copy.setDate(copy.getDate() + diff);
  copy.setHours(0, 0, 0, 0);
  return copy;
}

function isInPeriod(expenseDate: string, period: Period, now: Date): boolean {
  const date = parseDateKey(expenseDate);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());

  if (period === 'day') {
    return toDateKey(date) === toDateKey(today);
  }

  if (period === 'week') {
    const weekStart = startOfWeek(today);
    const weekEnd = new Date(weekStart);
    weekEnd.setDate(weekStart.getDate() + 7);
    return date >= weekStart && date < weekEnd;
  }

  if (period === 'month') {
    return date.getFullYear() === today.getFullYear() && date.getMonth() === today.getMonth();
  }

  return date.getFullYear() === today.getFullYear();
}

function formatCurrency(amount: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 2
  }).format(amount);
}

function formatDate(key: string): string {
  const date = parseDateKey(key);
  return date.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric'
  });
}

function loadExpenses(email: string | null): Expense[] {
  if (!email) return [];
  try {
    const raw = window.localStorage.getItem(userExpensesKey(email));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is Expense => {
        if (!item || typeof item !== 'object') return false;
        const record = item as Record<string, unknown>;
        return (
          typeof record.id === 'string' &&
          typeof record.amount === 'number' &&
          Number.isFinite(record.amount) &&
          typeof record.category === 'string' &&
          typeof record.note === 'string' &&
          typeof record.date === 'string' &&
          typeof record.createdAt === 'string'
        );
      })
      .sort((a, b) => (a.date === b.date ? b.createdAt.localeCompare(a.createdAt) : b.date.localeCompare(a.date)));
  } catch {
    return [];
  }
}

function loadBudget(email: string | null): number {
  if (!email) return 0;
  try {
    const raw = window.localStorage.getItem(userBudgetKey(email));
    if (!raw) return 0;
    const value = Number(raw);
    return Number.isFinite(value) && value >= 0 ? value : 0;
  } catch {
    return 0;
  }
}

function createId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

const PERIOD_LABELS: Record<Period, string> = {
  day: 'Today',
  week: 'This Week',
  month: 'This Month',
  year: 'This Year'
};

export default function App() {
  const [currentUser, setCurrentUser] = useState<string | null>(loadCurrentUser);
  const [expenses, setExpenses] = useState<Expense[]>(() => loadExpenses(loadCurrentUser()));
  const [dailyBudget, setDailyBudget] = useState<number>(() => loadBudget(loadCurrentUser()));
  const [budgetInput, setBudgetInput] = useState<string>(() => {
    const budget = loadBudget(loadCurrentUser());
    return budget > 0 ? String(budget) : '';
  });
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState<Category>('Food');
  const [note, setNote] = useState('');
  const [date, setDate] = useState(todayKey);
  const [selectedPeriod, setSelectedPeriod] = useState<Period>('day');
  const [error, setError] = useState('');
  const [theme, setTheme] = useState<Theme>(loadTheme);
  const [authMode, setAuthMode] = useState<'login' | 'signup'>('login');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authError, setAuthError] = useState('');

  useEffect(() => {
    if (!currentUser) return;
    window.localStorage.setItem(userExpensesKey(currentUser), JSON.stringify(expenses));
  }, [expenses, currentUser]);

  useEffect(() => {
    if (!currentUser) return;
    window.localStorage.setItem(userBudgetKey(currentUser), String(dailyBudget));
  }, [dailyBudget, currentUser]);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    document.documentElement.style.colorScheme = theme;
    window.localStorage.setItem(THEME_KEY, theme);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#0f1724' : '#f5f7fb');
  }, [theme]);

  const now = new Date();

  const totals = useMemo(() => {
    const result: Record<Period, number> = { day: 0, week: 0, month: 0, year: 0 };
    for (const expense of expenses) {
      (Object.keys(result) as Period[]).forEach((period) => {
        if (isInPeriod(expense.date, period, now)) {
          result[period] += expense.amount;
        }
      });
    }
    return result;
  }, [expenses, now]);

  const todayTotal = totals.day;
  const extraToday = Math.max(0, todayTotal - dailyBudget);
  const remainingToday = Math.max(0, dailyBudget - todayTotal);
  const budgetUsedPercent = dailyBudget > 0 ? Math.min((todayTotal / dailyBudget) * 100, 999) : 0;

  const filteredExpenses = useMemo(() => {
    return expenses.filter((expense) => isInPeriod(expense.date, selectedPeriod, now));
  }, [expenses, selectedPeriod, now]);

  const selectedTotal = totals[selectedPeriod];
  const selectedExtra =
    dailyBudget > 0
      ? Math.max(
          0,
          selectedTotal -
            dailyBudget *
              (selectedPeriod === 'day'
                ? 1
                : selectedPeriod === 'week'
                  ? 7
                  : selectedPeriod === 'month'
                    ? new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate()
                    : (new Date(now.getFullYear(), 11, 31).getTime() - new Date(now.getFullYear(), 0, 0).getTime()) /
                      86400000)
        )
      : 0;

  const categoryTotals = useMemo(() => {
    const map = new Map<string, number>();
    for (const expense of filteredExpenses) {
      map.set(expense.category, (map.get(expense.category) || 0) + expense.amount);
    }
    return Array.from(map.entries())
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value);
  }, [filteredExpenses]);

  function handleAddExpense(e: React.FormEvent) {
    e.preventDefault();
    setError('');

    const parsedAmount = Number(amount);
    if (!amount || !Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setError('Enter a valid amount greater than 0.');
      return;
    }
    if (!date) {
      setError('Please select a date.');
      return;
    }

    const expense: Expense = {
      id: createId(),
      amount: Math.round(parsedAmount * 100) / 100,
      category,
      note: note.trim(),
      date,
      createdAt: new Date().toISOString()
    };

    setExpenses((prev) => [expense, ...prev].sort((a, b) => (a.date === b.date ? b.createdAt.localeCompare(a.createdAt) : b.date.localeCompare(a.date))));
    setAmount('');
    setNote('');
    setCategory('Food');
    setDate(todayKey());
  }

  function handleDelete(id: string) {
    setExpenses((prev) => prev.filter((expense) => expense.id !== id));
  }

  function handleBudgetSave(e: React.FormEvent) {
    e.preventDefault();
    const value = Number(budgetInput);
    if (!budgetInput || !Number.isFinite(value) || value < 0) {
      setError('Enter a valid daily budget (0 or more).');
      return;
    }
    setDailyBudget(Math.round(value * 100) / 100);
    setError('');
  }

  function handleAuthSubmit(e: React.FormEvent) {
    e.preventDefault();
    setAuthError('');
    const email = normalizeEmail(authEmail);
    const password = authPassword.trim();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setAuthError('Enter a valid email address.');
      return;
    }
    if (password.length < 6) {
      setAuthError('Password must be at least 6 characters.');
      return;
    }

    const users = loadUsers();
    if (authMode === 'signup') {
      if (users.some((u) => normalizeEmail(u.email) === email)) {
        setAuthError('This email is already registered. Please log in.');
        setAuthMode('login');
        return;
      }
      const nextUsers = [...users, { email, password, createdAt: new Date().toISOString() }];
      saveUsers(nextUsers);
      window.localStorage.setItem(CURRENT_USER_KEY, email);
      setCurrentUser(email);
      setExpenses([]);
      setDailyBudget(0);
      setBudgetInput('');
      setAuthPassword('');
      setError('');
      return;
    }

    const existing = users.find((u) => normalizeEmail(u.email) === email);
    if (!existing || existing.password !== password) {
      setAuthError('Invalid email or password.');
      return;
    }
    window.localStorage.setItem(CURRENT_USER_KEY, email);
    setCurrentUser(email);
    setExpenses(loadExpenses(email));
    const b = loadBudget(email);
    setDailyBudget(b);
    setBudgetInput(b > 0 ? String(b) : '');
    setAuthPassword('');
    setError('');
  }

  function handleLogout() {
    window.localStorage.removeItem(CURRENT_USER_KEY);
    setCurrentUser(null);
    setExpenses([]);
    setDailyBudget(0);
    setBudgetInput('');
    setAmount('');
    setNote('');
    setCategory('Food');
    setDate(todayKey());
    setSelectedPeriod('day');
    setError('');
    setAuthError('');
    setAuthPassword('');
  }

  if (!currentUser) {
    return (
      <div className="app-shell">
        <div className="bg-orb bg-orb-a" />
        <div className="bg-orb bg-orb-b" />
        <main className="container auth-container">
          <div className="auth-layout">
            <section className="auth-hero">
              <div className="hero-top-row">
                <p className="eyebrow">Student Money Tracker</p>
                <button
                  type="button"
                  className="theme-toggle"
                  onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
                  aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
                  title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
                >
                  <span className="theme-toggle-icon" aria-hidden="true">{theme === 'dark' ? '☀️' : '🌙'}</span>
                  <span>{theme === 'dark' ? 'Light mode' : 'Dark mode'}</span>
                </button>
              </div>
              <h1>Track your spending, stay in control.</h1>
              <p className="hero-sub">
                Sign in to manage your daily, weekly, monthly, and yearly expenses. Your data is saved on
                this device for your account.
              </p>
              <div className="auth-points">
                <div className="auth-point"><span>✓</span> Track day/week/month/year totals</div>
                <div className="auth-point"><span>✓</span> Set daily budget and see extra spending</div>
                <div className="auth-point"><span>✓</span> Simple student-friendly dashboard</div>
              </div>
            </section>

            <section className="panel auth-card">
              <div className="panel-header">
                <p className="panel-eyebrow">{authMode === 'login' ? 'Welcome back' : 'Create account'}</p>
                <h2>{authMode === 'login' ? 'Log in' : 'Sign up'}</h2>
              </div>

              <div className="auth-tabs">
                <button type="button" className={`pill ${authMode === 'login' ? 'active' : ''}`} onClick={() => { setAuthMode('login'); setAuthError(''); }}>Log in</button>
                <button type="button" className={`pill ${authMode === 'signup' ? 'active' : ''}`} onClick={() => { setAuthMode('signup'); setAuthError(''); }}>Sign up</button>
              </div>

              {authError && <div className="alert" role="alert">{authError}</div>}

              <form className="form auth-form" onSubmit={handleAuthSubmit}>
                <label className="field field-full">
                  <span>Email</span>
                  <input
                    type="email"
                    value={authEmail}
                    onChange={(e) => setAuthEmail(e.target.value)}
                    placeholder="you@example.com"
                    autoComplete="email"
                    required
                  />
                </label>
                <label className="field field-full">
                  <span>Password</span>
                  <input
                    type="password"
                    value={authPassword}
                    onChange={(e) => setAuthPassword(e.target.value)}
                    placeholder="At least 6 characters"
                    autoComplete={authMode === 'login' ? 'current-password' : 'new-password'}
                    required
                    minLength={6}
                  />
                </label>
                <button type="submit" className="primary-btn">{authMode === 'login' ? 'Log in' : 'Create account'}</button>
              </form>

              <p className="help-text auth-help">
                {authMode === 'login'
                  ? "New here? Create an account with your email to start tracking."
                  : "Already have an account? Switch to Log in."}
              </p>
              <p className="help-text auth-help muted-note">
                Note: This demo stores account data locally on this device/browser. For real multi-device sync and bank connections, a secure backend is required.
              </p>
            </section>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <div className="bg-orb bg-orb-a" />
      <div className="bg-orb bg-orb-b" />
      <main className="container">
        <header className="hero">
          <div>
            <div className="hero-top-row">
              <p className="eyebrow">Student Money Tracker</p>
              <div className="hero-actions">
                <button
                  type="button"
                  className="theme-toggle"
                  onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
                  aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
                  title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
                >
                  <span className="theme-toggle-icon" aria-hidden="true">{theme === 'dark' ? '☀️' : '🌙'}</span>
                  <span>{theme === 'dark' ? 'Light mode' : 'Dark mode'}</span>
                </button>
                <div className="user-chip" title={currentUser ?? ''}>
                  <span className="user-email">{currentUser}</span>
                  <button type="button" className="logout-btn" onClick={handleLogout}>Log out</button>
                </div>
              </div>
            </div>
            <h1>Know where your money goes.</h1>
            <p className="hero-sub">
              Track daily, weekly, monthly, and yearly spending. Set a daily budget and instantly see
              when you spend extra.
            </p>
          </div>
          <div className="today-card">
            <div className="today-card-top">
              <span>Today&apos;s spending</span>
              <span className={`status-pill ${dailyBudget > 0 && extraToday > 0 ? 'over' : 'ok'}`}>
                {dailyBudget <= 0 ? 'No budget set' : extraToday > 0 ? 'Over budget' : 'On track'}
              </span>
            </div>
            <div className="today-amount">{formatCurrency(todayTotal)}</div>
            <div className="today-meta">
              <div>
                <span className="meta-label">Daily budget</span>
                <strong>{dailyBudget > 0 ? formatCurrency(dailyBudget) : 'Not set'}</strong>
              </div>
              <div>
                <span className="meta-label">{extraToday > 0 ? 'Extra spent today' : 'Remaining today'}</span>
                <strong className={extraToday > 0 ? 'danger-text' : 'ok-text'}>
                  {dailyBudget > 0 ? formatCurrency(extraToday > 0 ? extraToday : remainingToday) : '—'}
                </strong>
              </div>
            </div>
            {dailyBudget > 0 && (
              <div className="budget-bar" aria-label="Budget usage">
                <div
                  className={`budget-bar-fill ${extraToday > 0 ? 'over' : ''}`}
                  style={{ width: `${Math.min(budgetUsedPercent, 100)}%` }}
                />
              </div>
            )}
          </div>
        </header>

        {error && <div className="alert" role="alert">{error}</div>}

        <section className="stats-grid" aria-label="Spending totals">
          {(Object.keys(PERIOD_LABELS) as Period[]).map((period) => (
            <button
              key={period}
              type="button"
              className={`stat-card ${selectedPeriod === period ? 'active' : ''}`}
              onClick={() => setSelectedPeriod(period)}
            >
              <span className="stat-label">{PERIOD_LABELS[period]}</span>
              <strong className="stat-value">{formatCurrency(totals[period])}</strong>
              <span className="stat-sub">
                {(() => {
                  if (dailyBudget <= 0) return 'Tap to view details';
                  const daysInPeriod =
                    period === 'day'
                      ? 1
                      : period === 'week'
                        ? 7
                        : period === 'month'
                          ? new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate()
                          : now.getFullYear() % 4 === 0 && (now.getFullYear() % 100 !== 0 || now.getFullYear() % 400 === 0)
                            ? 366
                            : 365;
                  const extra = Math.max(0, totals[period] - dailyBudget * daysInPeriod);
                  return extra > 0 ? `${formatCurrency(extra)} extra` : 'Within budget';
                })()}
              </span>
            </button>
          ))}
        </section>

        <div className="main-grid">
          <section className="panel">
            <div className="panel-header">
              <div>
                <p className="panel-eyebrow">Add expense</p>
                <h2>Log a spend</h2>
              </div>
            </div>
            <form className="form" onSubmit={handleAddExpense}>
              <label className="field">
                <span>Amount</span>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  inputMode="decimal"
                  placeholder="e.g. 120"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  required
                />
              </label>
              <label className="field">
                <span>Category</span>
                <select value={category} onChange={(e) => setCategory(e.target.value as Category)}>
                  {CATEGORIES.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Date</span>
                <input type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
              </label>
              <label className="field field-full">
                <span>Note (optional)</span>
                <input
                  type="text"
                  placeholder="e.g. canteen lunch, bus pass, notes"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  maxLength={80}
                />
              </label>
              <button type="submit" className="primary-btn">Add expense</button>
            </form>

            <div className="divider" />

            <div className="panel-header">
              <div>
                <p className="panel-eyebrow">Budget</p>
                <h2>Daily limit</h2>
              </div>
            </div>
            <form className="budget-form" onSubmit={handleBudgetSave}>
              <label className="field">
                <span>Daily budget (₹)</span>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  inputMode="decimal"
                  placeholder="e.g. 300"
                  value={budgetInput}
                  onChange={(e) => setBudgetInput(e.target.value)}
                />
              </label>
              <button type="submit" className="secondary-btn">Save budget</button>
            </form>
            <p className="help-text">
              Set a daily budget to see how much extra you spent today. Period cards show totals for the
              selected range.
            </p>

            <div className="sync-note">
              <h3>Bank / UPI auto-sync</h3>
              <p>
                Automatic tracking from bank accounts, PhonePe, Paytm, BHIM, or scanner apps isn&apos;t
                connected in this local app. Real auto-sync needs a secure backend and official
                bank/UPI provider integrations (with user consent and compliance).
              </p>
              <ul>
                <li>For now, add expenses manually after you pay.</li>
                <li>For real auto-sync, this app would need a backend + Account Aggregator/bank API integration.</li>
              </ul>
            </div>
          </section>

          <section className="panel">
            <div className="panel-header row">
              <div>
                <p className="panel-eyebrow">Tracking</p>
                <h2>{PERIOD_LABELS[selectedPeriod]} overview</h2>
              </div>
              <div className="period-pills">
                {(Object.keys(PERIOD_LABELS) as Period[]).map((period) => (
                  <button
                    key={period}
                    type="button"
                    className={`pill ${selectedPeriod === period ? 'active' : ''}`}
                    onClick={() => setSelectedPeriod(period)}
                  >
                    {PERIOD_LABELS[period]}
                  </button>
                ))}
              </div>
            </div>

            <div className="overview-grid">
              <div className="overview-card">
                <span className="meta-label">Total spent</span>
                <strong>{formatCurrency(selectedTotal)}</strong>
              </div>
              <div className="overview-card">
                <span className="meta-label">Expenses</span>
                <strong>{filteredExpenses.length}</strong>
              </div>
              <div className="overview-card">
                <span className="meta-label">Extra over budget</span>
                <strong className={selectedExtra > 0 ? 'danger-text' : ''}>
                  {dailyBudget > 0 ? formatCurrency(selectedExtra) : 'Set budget'}
                </strong>
              </div>
            </div>

            {categoryTotals.length > 0 && (
              <div className="category-list">
                <h3>Where it went</h3>
                {categoryTotals.map((item) => {
                  const percent = selectedTotal > 0 ? (item.value / selectedTotal) * 100 : 0;
                  return (
                    <div key={item.name} className="category-row">
                      <div className="category-row-top">
                        <span>{item.name}</span>
                        <span>{formatCurrency(item.value)}</span>
                      </div>
                      <div className="category-bar">
                        <div className="category-bar-fill" style={{ width: `${percent}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="expense-list-wrap">
              <h3>Expenses</h3>
              {filteredExpenses.length === 0 ? (
                <div className="empty-state">
                  <p>No expenses for {PERIOD_LABELS[selectedPeriod].toLowerCase()}.</p>
                  <p className="empty-sub">Add an expense to start tracking.</p>
                </div>
              ) : (
                <ul className="expense-list">
                  {filteredExpenses.map((expense) => (
                    <li key={expense.id} className="expense-item">
                      <div className="expense-main">
                        <div className="expense-top">
                          <span className="expense-category">{expense.category}</span>
                          <span className="expense-amount">{formatCurrency(expense.amount)}</span>
                        </div>
                        <div className="expense-bottom">
                          <span>{formatDate(expense.date)}</span>
                          {expense.note && <span className="expense-note">{expense.note}</span>}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="delete-btn"
                        onClick={() => handleDelete(expense.id)}
                        aria-label={`Delete ${expense.category} expense`}
                        title="Delete"
                      >
                        ×
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}

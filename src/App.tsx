import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  addExpense,
  createIngestKey,
  deleteExpense,
  deleteIngestKey,
  fetchExpenses,
  fetchIngestKeys,
  fetchLinkedMethods,
  getToken,
  linkMethod,
  login,
  logout,
  me,
  saveBudget,
  setToken,
  signup,
  simulatePayment,
  unlinkMethod,
  type IngestKey,
  type LinkedMethod,
  type PublicUser
} from './api';
import { CATEGORIES, type Category, type Expense, type Period } from './types';

const THEME_KEY = 'expense-tracker:theme';
const INGEST_ENDPOINT = '/api/ingest/payment';

type Theme = 'light' | 'dark';

function loadTheme(): Theme {
  try {
    const stored = window.localStorage.getItem(THEME_KEY);
    if (stored === 'light' || stored === 'dark') return stored;
  } catch {
    // ignore
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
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

  if (period === 'day') return toDateKey(date) === toDateKey(today);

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
  return parseDateKey(key).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric'
  });
}

function daysInPeriod(period: Period, now: Date): number {
  if (period === 'day') return 1;
  if (period === 'week') return 7;
  if (period === 'month') return new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const start = new Date(now.getFullYear(), 0, 1);
  const end = new Date(now.getFullYear() + 1, 0, 1);
  return Math.round((end.getTime() - start.getTime()) / 86400000);
}

const PERIOD_LABELS: Record<Period, string> = {
  day: 'Today',
  week: 'This Week',
  month: 'This Month',
  year: 'This Year'
};

const PAYMENT_PROVIDERS = ['PhonePe', 'Paytm', 'BHIM', 'Google Pay', 'Bank'] as const;

const PROVIDER_LOGOS: Record<string, string> = {
  PhonePe: '/logos/phonepe.svg',
  Paytm: '/logos/paytm.svg',
  BHIM: '/logos/bhim.svg',
  'Google Pay': '/logos/google-pay.svg',
  Bank: '/logos/bank.svg'
};

function providerLogo(provider: string): string {
  return PROVIDER_LOGOS[provider] ?? PROVIDER_LOGOS.Bank;
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

function detectIOS(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  return (
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

function detectStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const iosStandalone = (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
  return window.matchMedia?.('(display-mode: standalone)').matches === true || iosStandalone;
}

export default function App() {
  const [theme, setTheme] = useState<Theme>(loadTheme);
  const [booted, setBooted] = useState(false);
  const [user, setUser] = useState<PublicUser | null>(null);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [dailyBudget, setDailyBudget] = useState(0);
  const [budgetInput, setBudgetInput] = useState('');
  const [loading, setLoading] = useState(false);

  const [authMode, setAuthMode] = useState<'login' | 'signup'>('login');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authError, setAuthError] = useState('');

  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState<Category>('Food');
  const [note, setNote] = useState('');
  const [date, setDate] = useState(todayKey);
  const [selectedPeriod, setSelectedPeriod] = useState<Period>('day');
  const [error, setError] = useState('');

  const [ingestKeys, setIngestKeys] = useState<IngestKey[]>([]);
  const [newIngestKey, setNewIngestKey] = useState('');
  const [keyLabel, setKeyLabel] = useState('My phone');
  const [copied, setCopied] = useState(false);
  const [testAmount, setTestAmount] = useState('120');
  const [testNote, setTestNote] = useState('Swiggy lunch');
  const [testStatus, setTestStatus] = useState('');

  const [linkedMethods, setLinkedMethods] = useState<LinkedMethod[]>([]);
  const [linkProvider, setLinkProvider] = useState<string>('PhonePe');
  const [linkPhone, setLinkPhone] = useState('');
  const [linkUpiId, setLinkUpiId] = useState('');
  const [linkBank, setLinkBank] = useState('');
  const [linkBusy, setLinkBusy] = useState(false);
  const [linkKey, setLinkKey] = useState('');
  const [linkCopied, setLinkCopied] = useState(false);

  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [standaloneApp, setStandaloneApp] = useState(detectStandalone);
  const [iosDevice] = useState(detectIOS);

  useEffect(() => {
    const onBeforeInstall = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setInstallPrompt(null);
      setStandaloneApp(true);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    document.documentElement.style.colorScheme = theme;
    window.localStorage.setItem(THEME_KEY, theme);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#0f1724' : '#f5f7fb');
  }, [theme]);

  const refresh = useCallback(async () => {
    const data = await fetchExpenses();
    setExpenses(data.expenses);
    setDailyBudget(data.dailyBudget);
    setBudgetInput(data.dailyBudget > 0 ? String(data.dailyBudget) : '');
    const [keys, methods] = await Promise.all([fetchIngestKeys(), fetchLinkedMethods()]);
    setIngestKeys(keys.keys);
    setLinkedMethods(methods.methods);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const boot = async () => {
      if (!getToken()) {
        setBooted(true);
        return;
      }
      try {
        const result = await me();
        if (cancelled) return;
        setUser(result.user);
        await refresh();
      } catch {
        setToken(null);
      } finally {
        if (!cancelled) setBooted(true);
      }
    };
    boot();
    return () => {
      cancelled = true;
    };
  }, [refresh]);

  const now = new Date();

  const totals = useMemo(() => {
    const result: Record<Period, number> = { day: 0, week: 0, month: 0, year: 0 };
    for (const expense of expenses) {
      (Object.keys(result) as Period[]).forEach((period) => {
        if (isInPeriod(expense.date, period, now)) result[period] += expense.amount;
      });
    }
    return result;
  }, [expenses, now]);

  const todayTotal = totals.day;
  const extraToday = Math.max(0, todayTotal - dailyBudget);
  const remainingToday = Math.max(0, dailyBudget - todayTotal);
  const budgetUsedPercent = dailyBudget > 0 ? Math.min((todayTotal / dailyBudget) * 100, 999) : 0;

  const filteredExpenses = useMemo(
    () => expenses.filter((expense) => isInPeriod(expense.date, selectedPeriod, now)),
    [expenses, selectedPeriod, now]
  );

  const selectedTotal = totals[selectedPeriod];
  const selectedExtra =
    dailyBudget > 0
      ? Math.max(0, selectedTotal - dailyBudget * daysInPeriod(selectedPeriod, now))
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

  async function handleAuthSubmit(event: FormEvent) {
    event.preventDefault();
    setAuthError('');
    setLoading(true);
    try {
      const result =
        authMode === 'signup'
          ? await signup(authEmail, authPassword)
          : await login(authEmail, authPassword);
      setToken(result.token);
      setUser(result.user);
      setAuthPassword('');
      await refresh();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      setLoading(false);
    }
  }

  async function handleLogout() {
    await logout();
    setUser(null);
    setExpenses([]);
    setDailyBudget(0);
    setBudgetInput('');
    setIngestKeys([]);
    setNewIngestKey('');
    setLinkedMethods([]);
    setLinkKey('');
    setLinkPhone('');
    setLinkUpiId('');
    setLinkBank('');
    setError('');
    setAuthError('');
    setAuthPassword('');
  }

  async function handleAddExpense(event: FormEvent) {
    event.preventDefault();
    setError('');
    const parsed = Number(amount);
    if (!amount || !Number.isFinite(parsed) || parsed <= 0) {
      setError('Enter a valid amount greater than 0.');
      return;
    }
    setLoading(true);
    try {
      await addExpense({ amount: parsed, category, note: note.trim(), date });
      await refresh();
      setAmount('');
      setNote('');
      setCategory('Food');
      setDate(todayKey());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add expense.');
    } finally {
      setLoading(false);
    }
  }

  async function handleDelete(id: string) {
    try {
      await deleteExpense(id);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete expense.');
    }
  }

  async function handleBudgetSave(event: FormEvent) {
    event.preventDefault();
    const value = Number(budgetInput);
    if (!budgetInput || !Number.isFinite(value) || value < 0) {
      setError('Enter a valid daily budget (0 or more).');
      return;
    }
    try {
      await saveBudget(value);
      setDailyBudget(value);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save budget.');
    }
  }

  async function handleCreateKey(event: FormEvent) {
    event.preventDefault();
    setError('');
    try {
      const result = await createIngestKey(keyLabel);
      setNewIngestKey(result.key);
      setIngestKeys((prev) => [result.record, ...prev]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create key.');
    }
  }

  async function handleDeleteKey(id: string) {
    try {
      await deleteIngestKey(id);
      setIngestKeys((prev) => prev.filter((key) => key.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete key.');
    }
  }

  async function copyKey() {
    if (!newIngestKey) return;
    try {
      await navigator.clipboard.writeText(newIngestKey);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      setError('Could not copy automatically. Select and copy the key manually.');
    }
  }

  async function handleTestPayment(event: FormEvent) {
    event.preventDefault();
    setTestStatus('');
    const parsed = Number(testAmount);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setTestStatus('Enter a valid test amount.');
      return;
    }
    try {
      await simulatePayment({ amount: parsed, note: testNote, source: 'upi' });
      await refresh();
      setTestStatus('Payment added to your expenses.');
    } catch (err) {
      setTestStatus(err instanceof Error ? err.message : 'Could not add test payment.');
    }
  }

  async function handleLinkMethod(event: FormEvent) {
    event.preventDefault();
    setError('');
    setLinkKey('');
    setLinkCopied(false);
    const digits = linkPhone.replace(/\D/g, '');
    if (digits.length < 10) {
      setError('Enter the mobile number linked to your bank.');
      return;
    }
    setLinkBusy(true);
    try {
      const result = await linkMethod({
        provider: linkProvider,
        phone: digits,
        upiId: linkUpiId.trim() || undefined,
        bank: linkBank.trim() || undefined
      });
      setLinkedMethods((prev) => [result.method, ...prev]);
      setLinkKey(result.key);
      const keys = await fetchIngestKeys();
      setIngestKeys(keys.keys);
      setLinkPhone('');
      setLinkUpiId('');
      setLinkBank('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not link this payment method.');
    } finally {
      setLinkBusy(false);
    }
  }

  async function handleUnlinkMethod(id: string) {
    setError('');
    try {
      await unlinkMethod(id);
      setLinkedMethods((prev) => prev.filter((method) => method.id !== id));
      const keys = await fetchIngestKeys();
      setIngestKeys(keys.keys);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not unlink this method.');
    }
  }

  async function copyLinkKey() {
    if (!linkKey) return;
    try {
      await navigator.clipboard.writeText(linkKey);
      setLinkCopied(true);
      setTimeout(() => setLinkCopied(false), 1600);
    } catch {
      setError('Could not copy automatically. Select and copy the key manually.');
    }
  }

  async function handleInstall() {
    if (!installPrompt) return;
    await installPrompt.prompt();
    const choice = await installPrompt.userChoice;
    if (choice.outcome === 'accepted') setInstallPrompt(null);
  }

  if (!booted) {
    return (
      <div className="app-shell">
        <main className="container auth-container">
          <div className="boot-screen">
            <div className="boot-spinner" />
            <p>Loading Expense Tracker…</p>
          </div>
        </main>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="app-shell">
        <div className="bg-orb bg-orb-a" />
        <div className="bg-orb bg-orb-b" />
        <main className="container auth-container">
          <div className="auth-layout">
            <section className="auth-hero">
              <div className="hero-top-row">
                <p className="eyebrow">Expense Tracker</p>
                <div className="hero-actions">
                  {installPrompt && !standaloneApp && (
                    <button type="button" className="install-btn" onClick={handleInstall}>
                      Install app
                    </button>
                  )}
                  <button
                    type="button"
                    className="theme-toggle"
                    onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
                    aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
                  >
                    <span className="theme-toggle-icon" aria-hidden="true">{theme === 'dark' ? '☀️' : '🌙'}</span>
                    <span>{theme === 'dark' ? 'Light mode' : 'Dark mode'}</span>
                  </button>
                </div>
              </div>
              <h1>Track your spending, stay in control.</h1>
              <p className="hero-sub">
                Sign in to see daily, weekly, monthly, and yearly totals, set a budget, and receive
                payments from a phone forwarder.
              </p>
              <div className="auth-points">
                <div className="auth-point"><span>✓</span> Day/week/month/year totals</div>
                <div className="auth-point"><span>✓</span> Daily budget and extra-spend alerts</div>
                <div className="auth-point"><span>✓</span> Android SMS forwarder support</div>
                <div className="auth-point"><span>✓</span> Works on Android, iPhone, Mac &amp; laptop</div>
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
                <button type="submit" className="primary-btn" disabled={loading}>
                  {loading ? 'Please wait…' : authMode === 'login' ? 'Log in' : 'Create account'}
                </button>
              </form>

              <p className="muted-note auth-device-note">
                Use it on Android, iPhone/iPad, Mac, Windows, and Linux in a modern browser. Add it
                to your home screen for an app-like experience.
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
              <p className="eyebrow">Expense Tracker</p>
              <div className="hero-actions">
                {installPrompt && !standaloneApp && (
                  <button type="button" className="install-btn" onClick={handleInstall}>
                    Install app
                  </button>
                )}
                <button
                  type="button"
                  className="theme-toggle"
                  onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
                  aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
                >
                  <span className="theme-toggle-icon" aria-hidden="true">{theme === 'dark' ? '☀️' : '🌙'}</span>
                  <span>{theme === 'dark' ? 'Light mode' : 'Dark mode'}</span>
                </button>
                <div className="user-chip" title={user.email}>
                  <span className="user-email">{user.email}</span>
                  <button type="button" className="logout-btn" onClick={handleLogout}>Log out</button>
                </div>
              </div>
            </div>
            <h1>Know where your money goes.</h1>
            <p className="hero-sub">
              Track daily, weekly, monthly, and yearly spending. Set a daily budget, see extra
              spending, and push UPI payments in from your phone.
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
                  const extra = Math.max(0, totals[period] - dailyBudget * daysInPeriod(period, now));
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
                    <option key={item} value={item}>{item}</option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Date</span>
                <input type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
              </label>
              <label className="field">
                <span>Note (optional)</span>
                <input
                  type="text"
                  placeholder="e.g. canteen lunch"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  maxLength={80}
                />
              </label>
              <button type="submit" className="primary-btn" disabled={loading}>Add expense</button>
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

            <div className="divider" />

            <div className="panel-header">
              <div>
                <p className="panel-eyebrow">Payment auto-sync</p>
                <h2>Link a payment method</h2>
              </div>
            </div>
            <p className="help-text">
              Choose the app you pay with and enter the mobile number linked to your bank account.
              We&apos;ll create a private key so payments from that app can flow in automatically.
            </p>

            <form className="link-form" onSubmit={handleLinkMethod}>
              <div className="provider-grid" role="radiogroup" aria-label="Choose payment app">
                {PAYMENT_PROVIDERS.map((provider) => (
                  <button
                    key={provider}
                    type="button"
                    role="radio"
                    aria-checked={linkProvider === provider}
                    className={`provider-chip ${linkProvider === provider ? 'active' : ''}`}
                    onClick={() => setLinkProvider(provider)}
                  >
                    <span className="provider-logo-wrap">
                      <img
                        src={providerLogo(provider)}
                        alt=""
                        className="provider-logo"
                        loading="lazy"
                      />
                    </span>
                    <span className="provider-name">{provider}</span>
                  </button>
                ))}
              </div>

              <label className="field field-full">
                <span>Mobile number linked to your bank</span>
                <div className="phone-input">
                  <span className="phone-prefix">+91</span>
                  <input
                    type="tel"
                    inputMode="numeric"
                    autoComplete="tel-national"
                    placeholder="98765 43210"
                    value={linkPhone}
                    onChange={(e) => setLinkPhone(e.target.value)}
                    maxLength={15}
                    required
                  />
                </div>
              </label>

              <div className="link-grid">
                <label className="field">
                  <span>UPI ID (optional)</span>
                  <input
                    type="text"
                    placeholder="name@bank"
                    value={linkUpiId}
                    onChange={(e) => setLinkUpiId(e.target.value)}
                    maxLength={120}
                  />
                </label>
                <label className="field">
                  <span>Bank (optional)</span>
                  <input
                    type="text"
                    placeholder="e.g. SBI, HDFC"
                    value={linkBank}
                    onChange={(e) => setLinkBank(e.target.value)}
                    maxLength={80}
                  />
                </label>
              </div>

              <button type="submit" className="primary-btn" disabled={linkBusy}>
                {linkBusy ? 'Linking…' : `Link ${linkProvider}`}
              </button>
            </form>

            {linkKey && (
              <div className="linked-success">
                <p className="linked-success-title">
                  <span aria-hidden="true">✅</span> Payment method linked
                </p>
                <p className="help-text">
                  Your private forwarding key is shown once. Copy it now and keep it secret.
                </p>
                <code className="key-value">{linkKey}</code>
                <button type="button" className="secondary-btn" onClick={copyLinkKey}>
                  {linkCopied ? 'Copied!' : 'Copy key'}
                </button>
              </div>
            )}

            {linkedMethods.length > 0 && (
              <div className="linked-list">
                <h3>Linked methods</h3>
                <ul>
                  {linkedMethods.map((method) => (
                    <li key={method.id} className="linked-item">
                      <span className="linked-logo">
                        <img src={providerLogo(method.provider)} alt="" />
                      </span>
                      <div className="linked-info">
                        <strong>{method.provider}</strong>
                        <span className="key-meta">
                          +91 {method.phone}
                          {method.upiId ? ` · ${method.upiId}` : ''}
                          {method.bank ? ` · ${method.bank}` : ''}
                        </span>
                        <span className="sync-status">
                          {method.lastSyncedAt
                            ? `Last payment ${formatDate(method.lastSyncedAt.slice(0, 10))}`
                            : 'Waiting for first payment'}
                        </span>
                      </div>
                      <button
                        type="button"
                        className="unlink-btn"
                        onClick={() => handleUnlinkMethod(method.id)}
                      >
                        Unlink
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <form className="test-form" onSubmit={handleTestPayment}>
              <p className="meta-label">Test an incoming payment</p>
              <div className="test-row">
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={testAmount}
                  onChange={(e) => setTestAmount(e.target.value)}
                  aria-label="Test amount"
                  placeholder="Amount"
                />
                <input
                  type="text"
                  value={testNote}
                  onChange={(e) => setTestNote(e.target.value)}
                  aria-label="Test note"
                  placeholder="Merchant"
                />
                <button type="submit" className="secondary-btn">Send test</button>
              </div>
              {testStatus && <p className="help-text">{testStatus}</p>}
            </form>

            <details className="forwarder-help">
              <summary>Advanced: set up automatic SMS forwarding</summary>
              <ol>
                <li>Install an Android SMS forwarder app (for example “SMS Forwarder”).</li>
                <li>Use the key from the linked method above.</li>
                <li>Forward payment SMS to your app URL + <code className="inline-code">{INGEST_ENDPOINT}</code>.</li>
                <li>Add header <code className="inline-code">x-api-key: YOUR_KEY</code> and send the message text in JSON as <code className="inline-code">{`{"text": "Rs.120 debited ... to SWIGGY"}`}</code>.</li>
                <li>Payments appear here automatically. Direct bank/UPI API access needs a regulated backend integration.</li>
              </ol>

              <div className="advanced-keys">
                <p className="meta-label">Or create a standalone key</p>
                <form className="key-form" onSubmit={handleCreateKey}>
                  <label className="field">
                    <span>Key label</span>
                    <input
                      type="text"
                      value={keyLabel}
                      onChange={(e) => setKeyLabel(e.target.value)}
                      maxLength={60}
                      placeholder="My phone"
                    />
                  </label>
                  <button type="submit" className="secondary-btn">Create key</button>
                </form>

                {newIngestKey && (
                  <div className="new-key-box">
                    <p className="meta-label">New key (shown once)</p>
                    <code className="key-value">{newIngestKey}</code>
                    <button type="button" className="secondary-btn" onClick={copyKey}>
                      {copied ? 'Copied!' : 'Copy key'}
                    </button>
                  </div>
                )}

                {ingestKeys.length > 0 && (
                  <ul className="key-list">
                    {ingestKeys.map((key) => (
                      <li key={key.id} className="key-item">
                        <div>
                          <strong>{key.label}</strong>
                          <span className="key-meta">
                            {key.lastUsedAt ? `Last used ${formatDate(key.lastUsedAt.slice(0, 10))}` : 'Not used yet'}
                          </span>
                        </div>
                        <button type="button" className="delete-btn" onClick={() => handleDeleteKey(key.id)} aria-label="Delete key">×</button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </details>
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
                          {expense.source !== 'manual' && <span className="auto-badge">auto · {expense.source}</span>}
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

        <footer className="device-footer">
          <div className="device-footer-text">
            <strong>Use it on Android, iPhone, Mac &amp; laptop</strong>
            <span>Open in any modern browser on Android, iOS/iPadOS, macOS, Windows, or Linux.</span>
          </div>
          <div className="device-footer-actions">
            {installPrompt && !standaloneApp ? (
              <button type="button" className="secondary-btn" onClick={handleInstall}>
                Install app
              </button>
            ) : (
              <span className="device-hint">
                {standaloneApp
                  ? 'Installed as an app'
                  : iosDevice
                    ? 'On iPhone: Share → Add to Home Screen'
                    : 'Browser menu → Install app'}
              </span>
            )}
          </div>
        </footer>
      </main>
    </div>
  );
}

import { activeOccurrenceLinks } from '@/domain/recurring';
import { categoryIconKey } from '@/components/categoryIcons';
import { categoryTones, type Tone } from '@/components/categoryTone';
import { trackedPlans, trackedState, viewSettings } from '@/domain/tracking';
import { useLiveQuery } from 'dexie-react-hooks';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { defaultSettings, getDb } from '@/data/db';
import { formatMoney, type FormatOptions } from '@/domain/money';
import { todayIn, type ISODate, type PeriodPrefs } from '@/domain/dates';
import { ledgerSummary, type Totals } from '@/domain/ledger';
import type { Account, Category, LedgerState, Holding, PlanState, RecurringRule, SavedFilter, Settings } from '@/domain/types';

export interface Ledger {
  /** Unfiltered journal for restore warnings and integrity checks. */
  fullState: LedgerState;
  state: LedgerState;
  /** Budgets and savings goals (read against the journal; they never change it). */
  plans: PlanState;
  savedFilters: SavedFilter[];
  /** Bills, subscriptions and other repeating entries (they only propose entries). */
  recurring: RecurringRule[];
  /** Every rule, whatever currency is being viewed (for phone reminders). */
  fullRecurring: RecurringRule[];
  holdings: Holding[];
  settings: Settings;
  fmt: Fmt;
  today: ISODate;
  prefs: PeriodPrefs;
  base: string;
  accountsById: Map<string, Account>;
  categoriesById: Map<string, Category>;
  /** Each category's colour: unique within spending and within income, exactly as chosen in the editor. */
  categoryTones: Map<string, Tone>;
  toneOf: (categoryId: string | null | undefined) => Tone;
  /** Cleared balances (posted only). */
  balances: Map<string, number | null>;
  /** Including pending entries. */
  available: Map<string, number | null>;
  totals: Map<string, Totals>;
  sampleActive: boolean;
}

const LedgerCtx = createContext<Ledger | null>(null);

export function useLedger(): Ledger {
  const v = useContext(LedgerCtx);
  if (!v) throw new Error('useLedger outside LedgerProvider');
  return v;
}

/** Re-evaluate "today" when the app comes back to the foreground or a minute passes. */
function useClock(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const id = window.setInterval(tick, 60_000);
    document.addEventListener('visibilitychange', tick);
    window.addEventListener('pageshow', tick);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', tick);
      window.removeEventListener('pageshow', tick);
    };
  }, []);
  return now;
}

/** The device's storage couldn't be opened (blocked, missing or broken). Shown by the app's error screen. */
export class StorageOpenError extends Error {
  constructor(cause: unknown) {
    const why = cause instanceof Error ? `${cause.name}: ${cause.message}` : String(cause);
    super(`Couldn’t open this device’s storage (${why})`);
    this.name = 'StorageOpenError';
  }
}

export function LedgerProvider({ children, fallback }: { children: ReactNode; fallback: ReactNode }) {
  // A live query never answers when the database can't open, so open it explicitly:
  // a failure then reaches the error screen instead of leaving the app waiting.
  const [openFailed, setOpenFailed] = useState<StorageOpenError | null>(null);
  useEffect(() => {
    let live = true;
    getDb().open().catch((e: unknown) => { if (live) setOpenFailed(new StorageOpenError(e)); });
    return () => { live = false; };
  }, []);
  // Settings and saved searches change independently of the financial snapshot.
  const settings = useLiveQuery(async () => {
    const { key: _key, ...row } = { ...defaultSettings(), ...await getDb().settings.get('app') };
    return viewSettings(row);
  }, []);
  const savedFilters = useLiveQuery(() => getDb().savedFilters.toCollection().sortBy('sortOrder'), []);
  // Keep journal rows and their postings in one consistent read. Editing a plan,
  // holding or recurring rule should never reload the transaction history.
  const journal = useLiveQuery(() => {
    const db = getDb();
    return db.transaction('r', [db.accounts, db.entries, db.postings, db.categories, db.statements], async () => {
      const [accounts, entries, postings, categories, statements] = await Promise.all([
        db.accounts.toArray(), db.entries.toArray(), db.postings.toArray(), db.categories.toArray(), db.statements.toArray(),
      ]);
      return { accounts, entries, postings, categories, statements };
    });
  }, []);
  const planData = useLiveQuery(async () => {
    const db = getDb();
    const [budgets, goals, contributions] = await Promise.all([
      db.budgets.toArray(), db.goals.toArray(), db.goalContributions.toArray(),
    ]);
    return { budgets, goals, contributions };
  }, []);
  const rules = useLiveQuery(() => getDb().recurring.toArray(), []);
  const allHoldings = useLiveQuery(() => getDb().holdings.toArray(), []);
  const fullRecurring = useMemo(() => journal && rules && activeOccurrenceLinks(rules, journal.entries), [journal, rules]);
  const fmt = useMemo(() => settings && createFormatters(settings), [settings]);
  const now = useClock();
  // The clock ticks every minute, but balances and totals only need recomputing when the date changes.
  const today = settings ? todayIn(settings.timeZone, new Date(now)) : null;

  const tracking = settings?.tracking;
  const state = useMemo(() => {
    if (!journal) return null;
    const tracked = tracking ? trackedState(journal, tracking) : journal;
    // Every screen shows the same icon; what is saved doesn't change.
    return { ...tracked, categories: tracked.categories.map((c) => ({ ...c, iconKey: categoryIconKey(c) })) };
  }, [journal, tracking]);
  const summary = useMemo(() => state && today ? ledgerSummary(state, today) : null, [state, today]);

  const ids = useMemo(() => new Set(state?.accounts.map(a => a.id)), [state]);
  const recurring = useMemo(() => !tracking ? fullRecurring : fullRecurring?.filter(
    r => ids.has(r.accountId) && (!r.toAccountId || ids.has(r.toAccountId)),
  ), [fullRecurring, tracking, ids]);
  const value = useMemo<Ledger | null>(() => {
    if (!journal || !planData || !allHoldings || !fullRecurring || !recurring || !fmt ||
        !settings || !today || !savedFilters || !state || !summary) return null;
    const plans = tracking ? trackedPlans(planData, tracking) : planData;
    const holdings = !tracking ? allHoldings : allHoldings.filter(h => ids.has(h.accountId));
    const tones = categoryTones(state.categories);
    return {
      state,
      fullState: journal,
      plans,
      savedFilters,
      recurring,
      fullRecurring,
      holdings,
      settings,
      fmt,
      today,
      prefs: { weekStartsOn: settings.weekStartsOn, monthStartDay: settings.monthStartDay },
      base: settings.baseCurrency,
      accountsById: new Map(state.accounts.map((a) => [a.id, a])),
      categoriesById: new Map(state.categories.map((c) => [c.id, c])),
      categoryTones: tones,
      toneOf: (id) => (id && tones.get(id)) || 'grey',
      // Balances run through today: an entry dated later counts from its own date.
      ...summary,
      sampleActive: state.accounts.some((a) => a.isSample),
    };
  }, [journal, planData, allHoldings, fullRecurring, recurring, fmt, ids, settings, today, savedFilters, state, summary, tracking]);

  if (openFailed) throw openFailed;
  if (!value) return <>{fallback}</>;
  return <LedgerCtx.Provider value={value}>{children}</LedgerCtx.Provider>;
}

export interface Fmt {
  money: (minor: number, currency?: string, opts?: FormatOptions) => string;
  date: (iso: ISODate, style?: 'short' | 'medium' | 'long' | 'month' | 'monthShort' | 'weekday' | 'dayLong' | 'day' | 'monthName' | 'weekdayName' | 'weekdayShort') => string;
  pct: (x: number | null, digits?: number) => string;
  time: (isoTimestamp: string) => string;
  /** A sentence from the calculations, with its dates written the way the rest of the app writes them. */
  text: (sentence: string) => string;
}

/** Locale-aware formatting bound to the user's settings. */
export function MaskAmounts({ children }: { children: ReactNode }) {
  const ledger = useLedger();
  const value = useMemo(() => ({ ...ledger, fmt: { ...ledger.fmt, money: () => '••••' } }), [ledger]);
  return <LedgerCtx.Provider value={value}>{children}</LedgerCtx.Provider>;
}

export function useFmt(): Fmt {
  return useLedger().fmt;
}

// Share Intl instances across rows and screens for this ledger snapshot only.
function createFormatters(settings: Settings): Fmt {
  const dates = new Map<string, Intl.DateTimeFormat>();
  const percentages = new Map<number, Intl.NumberFormat>();
  let timestamp: Intl.DateTimeFormat | undefined;
  const loc = settings.locale;
  const dateOf = (iso: ISODate) => {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(Date.UTC(y as number, (m as number) - 1, d as number, 12));
  };
  const styles: Record<string, Intl.DateTimeFormatOptions> = {
    short: { month: 'short', day: 'numeric' },
    medium: { month: 'short', day: 'numeric', year: 'numeric' },
    long: { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' },
    month: { month: 'long', year: 'numeric' },
    monthShort: { month: 'short' },
    weekday: { weekday: 'short', month: 'short', day: 'numeric' },
    dayLong: { weekday: 'long', month: 'long', day: 'numeric' },
    day: { day: 'numeric' },
    monthName: { month: 'long' },
    weekdayName: { weekday: 'long' },
    weekdayShort: { weekday: 'short' },
  };
  const fmt: Fmt = {
    money: (minor, currency = settings.baseCurrency, opts) => formatMoney(minor, currency, loc, opts),
    date: (iso, style = 'medium') => {
      let format = dates.get(style);
      if (!format) {
        format = new Intl.DateTimeFormat(loc, { ...styles[style], timeZone: 'UTC' });
        dates.set(style, format);
      }
      return format.format(dateOf(iso));
    },
    pct: (x, digits = 0) => {
      if (x === null || !Number.isFinite(x)) return 'N/A';
      let format = percentages.get(digits);
      if (!format) {
        format = new Intl.NumberFormat(loc, { style: 'percent', maximumFractionDigits: digits });
        percentages.set(digits, format);
      }
      return format.format(x);
    },
    time: (ts) => {
      const d = new Date(ts);
      if (Number.isNaN(d.getTime())) return '';
      try {
        timestamp ??= new Intl.DateTimeFormat(loc, { dateStyle: 'medium', timeStyle: 'short', timeZone: settings.timeZone });
        return timestamp.format(d);
      } catch {
        return d.toLocaleString(loc);
      }
    },
    text: (sentence) => sentence.replace(/\b\d{4}-\d{2}-\d{2}\b/g, (iso) => fmt.date(iso)),
  };
  return fmt;
}

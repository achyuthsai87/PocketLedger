import { todayIn } from './domain/dates';
import { savingsAlerts } from './domain/savingsAlerts';
import { morningAlert } from './domain/morningAlert';
import { readCushions, readPaySchedule } from './domain/payday';
import { safeToSpend } from './domain/safeToSpend';
import { trackedPlans, trackedState, viewSettings } from './domain/tracking';
import type { LedgerState, PlanState, RecurringRule, Settings } from './domain/types';

function result<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

// Read one consistent snapshot without creating or upgrading the app database.
async function openLedger() {
  const open = indexedDB.open('pocketledger');
  open.onupgradeneeded = () => open.transaction?.abort();
  return result(open);
}

// Recheck the ledger at delivery, including changes made offline after scheduling.
export async function currentSavingsAlert(scheduled: Date) {
  const db = await openLedger();
  try {
    const tx = db.transaction(['goals', 'goalContributions', 'settings'], 'readonly');
    const [goals, contributions, stored] = await Promise.all([
      result(tx.objectStore('goals').getAll()), result(tx.objectStore('goalContributions').getAll()),
      result(tx.objectStore('settings').get('app')),
    ]);
    if (!stored?.onboarded) return '';
    const { tracking, timeZone, locale } = viewSettings(stored);
    const day = todayIn(timeZone, scheduled);
    if (day !== todayIn(timeZone)) return '';
    const plans = { goals, contributions, budgets: [] };
    return savingsAlerts(tracking ? trackedPlans(plans, tracking) : plans, day, locale)
      .map(item => item.title).join('\n');
  } finally { db.close(); }
}

export async function currentMorningAlert() {
  const db = await openLedger();
  try {
    const tx = db.transaction(['accounts', 'entries', 'postings', 'categories', 'statements',
      'budgets', 'goals', 'goalContributions', 'recurring', 'settings'], 'readonly');
    const all = (name: string) => result(tx.objectStore(name).getAll());
    const [accounts, entries, postings, categories, statements, budgets, goals, contributions, rules, stored] =
      await Promise.all([all('accounts'), all('entries'), all('postings'), all('categories'), all('statements'),
        all('budgets'), all('goals'), all('goalContributions'), all('recurring'), result(tx.objectStore('settings').get('app'))]);
    if (!stored?.onboarded) return;
    const settings = viewSettings(stored as Settings);
    const { tracking, baseCurrency: currency, weekStartsOn, monthStartDay } = settings;
    const full: LedgerState = { accounts, entries, postings, categories, statements };
    const state = tracking ? trackedState(full, tracking) : full;
    const plans: PlanState = { budgets, goals, contributions };
    const ids = new Set(state.accounts.map(a => a.id));
    const recurring = (rules as RecurringRule[]).filter(r => !tracking || (ids.has(r.accountId) && (!r.toAccountId || ids.has(r.toAccountId))));
    return morningAlert(safeToSpend({
      state, recurring, ...(tracking ? trackedPlans(plans, tracking) : plans),
      currency, today: todayIn(settings.timeZone), prefs: { weekStartsOn, monthStartDay },
      leadDays: settings.reminderLeadDays, payday: readPaySchedule(settings.payday),
      cushionMinor: readCushions(settings.cushions)[currency] ?? 0,
    }), settings.locale);
  } finally { db.close(); }
}
export { alerts, parseAlert } from './domain/alertProtocol';

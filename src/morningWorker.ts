import { todayIn } from './domain/dates';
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
export async function currentMorningAlert() {
  const open = indexedDB.open('pocketledger');
  open.onupgradeneeded = () => open.transaction?.abort();
  const db = await result(open);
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

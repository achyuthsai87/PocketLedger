import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft, Cloud, CreditCard, Download, Landmark, Sheet, ShoppingBag, Smartphone, UserRound, Utensils, Wallet } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

import './tour.css';

const KEY = 'pl-tour';
/** The tour runs once per device, before setup. Setup offers it again. */
export function tourSeen() {
  try { return localStorage.getItem(KEY) === 'done'; } catch { return true; }
}
function markSeen() {
  try { localStorage.setItem(KEY, 'done'); } catch { /* storage blocked: it shows again next launch */ }
}

const COUNT = 10;
const NAME_SCREEN = 1;

// The examples are fictional. Every amount is in dollars to match the copy.
const box = (title: string, children: ReactNode, tag = 'Example') => (
  <div className="box">
    <div className="spread"><b>{title}</b><span className="dim">{tag}</span></div>
    {children}
  </div>
);
const row = (Icon: LucideIcon, colour: string, title: string, detail: string, value: string) => (
  <div className="row">
    <div className="icon" style={{ background: colour }}><Icon aria-hidden /></div>
    <div>{title}<span className="dim">{detail}</span></div>
    <strong>{value}</strong>
  </div>
);
const line = (label: string, value: ReactNode) => <div className="spread item"><span>{label}</span><b>{value}</b></div>;
const meter = (width: number, past = false) => <div className={`meter${past ? ' past' : ''}`}><i style={{ width: `${width}%` }} /></div>;

type Slide = { art: ReactNode; title: string; body: string; more: string };
const slides = (spendTitle: string): (Slide | null)[] => [
  {
    art: (
      <div className="tour-hero">
        <div className="wallet">
          <div><Landmark aria-hidden /></div>
          <div><CreditCard aria-hidden /></div>
          <div>
            <svg width="64" viewBox="0 0 512 512" aria-hidden><path fill="#fff" fillRule="evenodd" d="M141.5 125H165V101.5H243V125.014A117.874 90.238 0 1 1 243 305.49V329.5H189.5V395.5H141.5ZM189.5 149.5H242.5V172.937A69.94 42.315 0 0 1 242.5 257.567V281.5H189.5Z" /><circle cx="350.25" cy="380.25" r="35.23" fill="#00b894" /></svg>
          </div>
        </div>
      </div>
    ),
    title: 'Welcome to PocketLedger',
    body: 'PocketLedger brings your cash, cards and upcoming bills together so you can decide what to spend and what to keep for later.',
    more: 'Your records stay on this device unless you choose to share or back them up. You can get started without linking a bank account.',
  },
  null,
  {
    art: box('Checking account', <>
      <div className="big">$1,800</div>
      {row(CreditCard, '#5856d6', 'Card payment', 'June 22', '−$500')}
      {row(Landmark, '#007aff', 'Rent share', 'June 25', '−$420')}
      {row(Smartphone, '#8e8e93', 'Phone bill', 'June 26', '−$45')}
    </>),
    title: 'Why PocketLedger?',
    body: 'You have $1,800 in checking. Can you afford a $900 laptop? Your balance suggests you can, but three payments are due before your next paycheck.',
    more: 'PocketLedger shows those dates next to your balance, so you can see what money already has a job.',
  },
  {
    art: box('Safe to spend', <>
      <div className="big">$835</div>
      <div className="dim" style={{ marginBottom: 14 }}>About $70 a day until June 30</div>
      {line('Checking before payments', '$1,800')}
      {line('Card, rent and phone', '−$965')}
    </>, 'Example · June 18'),
    title: spendTitle,
    body: 'The $500 card payment, $420 rent share and $45 phone bill use $965 of your $1,800. That leaves $835 for 12 days. The daily amount is a guide, so spending more today leaves less for tomorrow.',
    more: 'Pending payments, money set aside for goals and essential budget needs come out too. Savings stay separate.',
  },
  {
    art: box('Purchase preview', <>
      {line('Safe to spend', '$835')}
      {row(ShoppingBag, '#34c759', 'Laptop', 'Pay from checking', '−$900')}
      {line('Left until payday', <span className="bad">−$65</span>)}
      {line('$700 laptop instead', <span className="warn">$135 · about $11 a day</span>)}
    </>),
    title: 'Can the laptop wait?',
    body: 'Buying the $900 laptop today would leave you $65 short before payday. A $700 model fits, but leaves only $135 for the next 12 days, about $11 a day.',
    more: 'If $11 a day won’t cover everyday costs, wait until payday. Previewing a purchase in Plan leaves your balances untouched.',
  },
  {
    art: box('Coffee this week', <>
      {row(Wallet, '#34c759', 'Paid in cash', 'Monday and Tuesday', '$10')}
      {row(CreditCard, '#5856d6', 'Paid by card', 'Wednesday to Friday', '$15')}
      {line('Five coffees', '$25')}
      {line('Over four weeks', '$100')}
    </>),
    title: 'Why track by hand?',
    body: 'A $5 coffee is easy to overlook. Record each one, including the two you paid for in cash, and you can see the full $25 you spent this week.',
    more: 'At this pace, that’s $100 over four weeks. Worth every dollar, or better spent on another goal? Your call.',
  },
  {
    art: box('Paying the card', <>
      {line('', 'Before → After')}
      {line('Checking', '$1,800 → $1,300')}
      {line('Card debt', '$500 → $0')}
      {line('Net worth', '$1,300 → $1,300')}
      {line('New spending', <span className="tag">$0</span>)}
    </>),
    title: 'Why double-entry bookkeeping?',
    body: 'When you buy something on credit, PocketLedger records the expense and the increase in card debt. When you pay the bill, it reduces both checking and the debt.',
    more: 'You enter the $500 payment once. PocketLedger records both sides, so purchases count as spending only once and your net worth stays the same.',
  },
  {
    art: box('Card statement', <>
      {row(CreditCard, '#5856d6', 'Statement balance', 'Due June 22', '$500')}
      {line('Pay in full', <span className="tag">$500 · usually no interest</span>)}
      {line('Estimated minimum', '$35')}
      {line('If you pay only $35', <span className="warn">$465 + interest</span>)}
    </>),
    title: 'How much should you plan to pay?',
    body: 'Paying the full statement balance by the due date usually avoids interest on purchases. The minimum keeps your account in good standing, but the rest starts charging interest.',
    more: 'Paying only $35 leaves $465 that collects interest, and new purchases may too. Always check the exact amounts on your statement.',
  },
  {
    art: box('Spending', <>
      {line('May 1–18', '$1,060')}
      {meter(85.5, true)}
      {line('June 1–18', '$1,240')}
      {meter(100)}
      {row(Utensils, '#ff9500', 'Dining out', 'Of the $180 increase', '+$120')}
    </>),
    title: 'Why did spending go up?',
    body: 'Compare the same 18 days in each month. You spent $180 more in June, and dining out accounts for $120 of that increase. That explains two-thirds of the change.',
    more: 'A birthday dinner may be a one-off. If extra lunches are becoming a routine, adjust next month’s budget.',
  },
  {
    art: box('Backup & sync', <>
      {row(Sheet, '#18864b', 'Google Sheets', 'A readable copy of your records', '')}
      {row(Cloud, '#007aff', 'Google Drive', 'Encrypted daily backups', '')}
      {row(Download, '#30b0c7', 'Backup file', 'A full copy you save yourself', '')}
    </>, 'Optional'),
    title: 'Sync and protect your records',
    body: 'PocketLedger saves changes on this device first. Connect Google Sheets to keep a readable copy of transactions and balances in your Google account. Anyone with access to the sheet can read it.',
    more: 'For recovery, set up encrypted daily backups in Google Drive or export a backup file from You → Backup & sync. Store your backup password safely.',
  },
];

/** The optional tour shown on first launch. Skip and Get started both lead to setup. */
export function Tour({ initialName, onDone }: { initialName: string; onDone: (name: string) => void }) {
  const pages = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  // The screen being moved to, so quick taps during a slide count from it.
  const target = useRef(0);
  // Set while a Back, Continue or key slide is on its way: until it arrives, a pause in the scroll is a slow
  // frame, not a swipe that stopped, so it must not change `target`.
  const sliding = useRef(false);
  const [name, setName] = useState(initialName);
  const trimmed = name.trim();
  // A long name would push the title past two lines.
  const short = trimmed && Array.from(trimmed).length <= 12;
  const all = slides(`${short ? `${trimmed}, what` : 'What'} can you spend before payday?`);

  const go = (i: number) => {
    const el = pages.current;
    if (!el || i < 0 || i >= COUNT) return;
    const from = target.current;
    target.current = i;
    sliding.current = Math.abs(el.scrollLeft - i * el.clientWidth) >= 1;
    (document.activeElement as HTMLElement | null)?.blur?.();
    const reduce = document.documentElement.dataset.motion === 'reduce' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    el.scrollTo({ left: i * el.clientWidth, behavior: reduce || Math.abs(i - from) > 1 ? 'instant' : 'smooth' });
  };
  const finish = () => { markSeen(); onDone(trimmed); };

  useLayoutEffect(() => {
    const el = pages.current;
    if (!el) return;
    let settle = 0;
    const at = () => Math.max(0, Math.min(COUNT - 1, Math.round(el.scrollLeft / el.clientWidth)));
    const onScroll = () => {
      setIndex(at());
      if (sliding.current && Math.abs(el.scrollLeft - target.current * el.clientWidth) < 1) sliding.current = false;
      // Once the pages stop, a swipe may have chosen a new screen. A slide still on its way chose already.
      clearTimeout(settle);
      settle = window.setTimeout(() => { if (!sliding.current) target.current = at(); }, 150);
    };
    // A finger or wheel takes over from a slide in progress: where it leaves the pages is the new screen.
    const takeOver = () => { sliding.current = false; };
    el.addEventListener('scroll', onScroll, { passive: true });
    el.addEventListener('pointerdown', takeOver, { passive: true });
    el.addEventListener('touchstart', takeOver, { passive: true });
    el.addEventListener('wheel', takeOver, { passive: true });
    return () => {
      clearTimeout(settle);
      el.removeEventListener('scroll', onScroll);
      el.removeEventListener('pointerdown', takeOver);
      el.removeEventListener('touchstart', takeOver);
      el.removeEventListener('wheel', takeOver);
    };
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).tagName === 'INPUT') return;
      if (e.key === 'ArrowRight') go(target.current + 1);
      if (e.key === 'ArrowLeft') go(target.current - 1);
      if (e.key === 'Home') go(0);
      if (e.key === 'End') go(COUNT - 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return (
    <div className="tour" role="region" aria-label="PocketLedger tour">
      <header>
        <button type="button" onClick={() => go(target.current - 1)} data-off={index === 0 ? '' : undefined} aria-hidden={index === 0} tabIndex={index === 0 ? -1 : 0}>
          <ChevronLeft className="size-5" strokeWidth={2.4} aria-hidden />Back
        </button>
        {index < COUNT - 1 && <button type="button" onClick={finish}>Skip</button>}
      </header>
      <div className="tour-pages" ref={pages}>
        {all.map((s, i) => (
          <section key={i} aria-label={`${i + 1} of ${COUNT}`} className={i === index ? 'active' : undefined} inert={i !== index}>
            {s ? <>
              <figure>{i ? <div className="art">{s.art}</div> : s.art}</figure>
              <div className="copy"><h1>{s.title}</h1><p>{s.body}</p><p>{s.more}</p></div>
            </> : (
              <div className="name">
                <div className="avatar" aria-hidden>{trimmed ? Array.from(trimmed)[0]!.toUpperCase() : <UserRound size={46} />}</div>
                <label htmlFor="tour-name"><h1>What should<br />we call you?</h1></label>
                <p>Use a first name or nickname for your Home greeting. You can change it in You → Edit profile or leave it blank.</p>
                <input id="tour-name" value={name} onChange={e => setName(e.target.value)} placeholder="Name (optional)" maxLength={26} autoComplete="off" enterKeyHint="next"
                  onKeyDown={e => { if (e.key === 'Enter') go(NAME_SCREEN + 1); }} />
                <p>Saved on this device.</p>
              </div>
            )}
          </section>
        ))}
      </div>
      <footer>
        {/* Three full dots with smaller ones at the edges; the row slides as the screens change. */}
        <div className="tour-dots" role="img" aria-label={`Screen ${index + 1} of ${COUNT}`}>
          <div style={{ transform: `translateX(${(2 - index) * 14}px)` }}>
            {all.map((_, i) => <span key={i} data-d={Math.min(3, Math.abs(i - index))} />)}
          </div>
        </div>
        <button type="button" className="btn btn-primary glass-tint min-h-14 w-full rounded-full text-[17px] font-semibold" onClick={() => index === COUNT - 1 ? finish() : go(target.current + 1)}>
          {index === 0 ? 'Take the tour' : index === COUNT - 1 ? 'Get started' : 'Continue'}
        </button>
      </footer>
    </div>
  );
}


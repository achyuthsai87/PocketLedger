import { useEffect } from 'react';
import { deviceTools, updateTools, useTools } from './deviceTools';
import { isISODate } from '@/domain/dates';
import { currencyExponent } from '@/domain/money';

export async function fetchRate(pair: string) {
  if (!/^[A-Z]{3}\/[A-Z]{3}$/.test(pair)) throw Error('Invalid currency pair');
  const response = await fetch('https://api.frankfurter.dev/v2/rate/' + pair, {
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw Error('Rate unavailable');
  const data = await response.json();
  if (
    data.base + '/' + data.quote !== pair ||
    !isISODate(data.date) ||
    !Number.isFinite(data.rate) ||
    data.rate <= 0
  )
    throw Error('Invalid quote');
  return { date: data.date as string, value: data.rate as number };
}
export function useDailyRates(today: string, base: string) {
  const { automatic } = useTools();
  useEffect(() => {
    let cancelled = false;
    for (const pair of automatic ?? []) {
      const before = deviceTools().rates?.[pair];
      if (!pair.endsWith('/' + base) || before?.checked === today) continue;
      void fetchRate(pair)
        .then((rate) => {
          const { rates } = deviceTools();
          if (!cancelled && rates?.[pair] === before)
            updateTools({ rates: { ...rates, [pair]: { ...rate, checked: today } } });
        })
        .catch(() => {
          /* Retain the last quote and its original date when offline. */
        });
    }
    return () => {
      cancelled = true;
    };
  }, [today, base, automatic]);
}

export function convertMinor(minor: number, from: string, to: string, rate: number) {
  const result =
    Math.sign(minor) * Math.round(Math.abs(minor) * rate * 10 ** (currencyExponent(to) - currencyExponent(from)));
  return Number.isSafeInteger(result) && rate > 0 ? result : null;
}

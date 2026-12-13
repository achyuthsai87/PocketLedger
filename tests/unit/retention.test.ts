import { describe, expect, it } from 'vitest';
import { planRetention } from '@/domain/retention';

const day = (start: string, i: number) => {
  const d = new Date(`${start}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + i);
  return d.toISOString().slice(0, 10);
};

describe('backup retention', () => {
  it('keeps everything while there are 30 or fewer backups', () => {
    const dates = Array.from({ length: 30 }, (_, i) => day('2026-11-14', i));
    expect(planRetention(dates, '2026-12-13').remove).toEqual([]);
  });

  it('a year of daily backups keeps 30 daily + one per week for 12 weeks + one per month for 12 months', () => {
    const dates = Array.from({ length: 400 }, (_, i) => day('2025-11-09', i)); // up to 2026-12-13
    const today = '2026-12-13';
    const { keep, remove } = planRetention(dates, today);
    expect(keep.length + remove.length).toBe(400);
    // Latest 30 days.
    for (let i = 0; i < 30; i++) expect(keep).toContain(day(today, -i));
    // The newest backup of each of the last 12 weeks (weeks start Monday; 2026-12-13 is a Sunday).
    for (let w = 0; w < 12; w++) expect(keep).toContain(day('2026-12-13', -7 * w));
    // The newest backup of each of the last 12 months.
    for (const m of ['2026-11-30', '2026-10-31', '2026-09-30', '2026-08-31', '2026-07-31', '2026-06-30', '2026-05-31', '2026-04-30', '2026-03-31', '2026-02-28', '2026-01-31']) expect(keep).toContain(m);
    expect(keep).not.toContain('2025-12-31'); // 13 months back
    expect(keep.length).toBeLessThanOrEqual(30 + 12 + 12);
    expect(keep.length).toBeGreaterThanOrEqual(30);
    expect(remove).toContain('2025-11-09');
  });

  it('with gaps (the app only backs up when it is opened) it still keeps the newest of each period', () => {
    const dates = ['2026-12-13', '2026-12-01', '2026-11-03', '2026-10-15', '2026-06-01', '2026-05-30', '2025-01-01'];
    const { keep, remove } = planRetention(dates, '2026-12-13', { daily: 2, weekly: 12, monthly: 12 });
    expect(keep).toEqual(['2026-12-13', '2026-12-01', '2026-11-03', '2026-10-15', '2026-06-01', '2026-05-30']);
    expect(remove).toEqual(['2025-01-01']);
  });

  it('never removes the newest, today’s, or future-dated backups, and ignores junk', () => {
    const { keep, remove } = planRetention(['2027-01-05', '2020-01-01', 'garbage', '2026-12-13'], '2026-12-13', { daily: 0, weekly: 0, monthly: 0 });
    expect(keep).toEqual(['2027-01-05', '2026-12-13']);
    expect(remove).toEqual(['2020-01-01']);
  });
});

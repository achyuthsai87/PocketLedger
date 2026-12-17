import { describe, expect, it } from 'vitest';
import { expiredHistory } from '@/domain/historyRetention';

const now = new Date('2026-06-20T12:00:00Z');
const at = (daysAgo: number) => new Date(now.getTime() - daysAgo * 86_400_000).toISOString();

describe('device history keeps one week', () => {
  it('drops entries older than 7 days', () => {
    const rows = [{ id: 'a', at: at(1) }, { id: 'b', at: at(3) }, { id: 'c', at: at(6.9) }, { id: 'd', at: at(8) }, { id: 'e', at: at(40) }];
    expect(expiredHistory(rows, now).sort()).toEqual(['d', 'e']);
  });

  it('always keeps the latest two, however old', () => {
    const rows = [{ id: 'old1', at: at(30) }, { id: 'old2', at: at(20) }, { id: 'old3', at: at(60) }];
    expect(expiredHistory(rows, now)).toEqual(['old3']);
  });

  it('keeps a conflict version you can still bring back for 30 days', () => {
    const rows = [{ id: 'n1', at: at(0) }, { id: 'n2', at: at(0) }, { id: 'keep', at: at(10), keepDays: 30 }, { id: 'gone', at: at(31), keepDays: 30 }];
    expect(expiredHistory(rows, now)).toEqual(['gone']);
  });
});

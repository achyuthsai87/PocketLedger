// One push per instant. A payment batch may include both warnings and due items.
export const alerts = {
  SAFE_TO_SPEND: { at: [9, 30], route: '/', action: 'open-safe-to-spend' },
  EVENING_REVIEW: { at: [19, 0], route: '/transactions', action: 'open-activity' },
  SAVINGS_CONTRIBUTION: { at: [10, 0], route: '/budget', action: 'open-savings' },
  PAYMENT_UPCOMING: { at: [9, 0], route: '/notifications', action: 'open-payment-reminders' },
  PAYMENT_DUE: { at: [9, 0], route: '/notifications', action: 'open-payment-reminders' },
} as const;
export type AlertKind = keyof typeof alerts;
export function minuteOf(kind: AlertKind) {
  const [h, m] = alerts[kind].at;
  return h * 60 + m;
}

export function parseAlert(raw: string): { type: AlertKind; scheduledAt: number } | undefined {
  try {
    const item = JSON.parse(raw);
    if (item?.version === 1 && typeof item.type === 'string' && Object.hasOwn(alerts, item.type)
      && Number.isSafeInteger(item.scheduledAt) && item.scheduledAt >= 1e12 && item.scheduledAt < 1e13) {
      return { type: item.type, scheduledAt: item.scheduledAt };
    }
  } catch { /* Legacy pushes are plain text. */ }
}

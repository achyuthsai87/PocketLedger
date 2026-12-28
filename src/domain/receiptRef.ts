// References are opaque data. Never use a synced value as an image URL.
export function isReceiptRef(value: unknown): value is string {
  return typeof value === 'string' && /^drive1:[a-f0-9]{64}$/.test(value);
}

export function isReceiptPage(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 32023 && /^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(value);
}

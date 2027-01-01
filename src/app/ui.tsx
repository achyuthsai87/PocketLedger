import type { CurrencyTracking } from '@/domain/types';
import { trace } from './trace';
import type { EntryDraftSnapshot } from './draft';
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import type { AccountType } from '@/domain/types';
import type { EntryFormInit } from '@/features/transactions/entryForm';

/** Which bottom sheet is open. One at a time keeps navigation predictable. */
export type SheetSpec =
  | { kind: 'quick'; anchor?: {x:number; y:number; pointer?:{id:number;x:number;y:number}; accountId?:string} }
  | { kind: 'scan'; accountId?: string; camera: Promise<MediaStream | null> }
  | { kind: 'rule'; subscription?: boolean; seed?: EntryFormInit }
  | { kind: 'goal'; id?: string }
  | { kind: 'entry'; restored?: EntryDraftSnapshot; init?: EntryFormInit; editId?: string }
  | { kind: 'tx'; id: string }
  | { kind: 'account'; setup?: CurrencyTracking; id?: string; presetType?: AccountType }
  | { kind: 'statement'; accountId: string; id?: string }
  | { kind: 'adjust'; accountId: string }
  | { kind: 'holding'; accountId: string; id?: string }
  | { kind: 'you'; returning?: boolean };

export interface ToastSpec {
  id: number;
  message: string;
  action?: { label: string; run: () => void | Promise<void> };
  tone?: 'default' | 'error';
}

export interface ConfirmSpec {
  title: string;
  message: string;
  cancelLabel?: string;
  confirmLabel?: string;
  danger?: boolean;
  /** The person must type this word to enable the button (for irreversible actions). */
  requireText?: string;
}

interface UIState {
  sheet: SheetSpec | null;
  openSheet: (s: SheetSpec) => void;
  closeSheet: () => void;
  toasts: ToastSpec[];
  toast: (message: string, opts?: Omit<ToastSpec, 'id' | 'message'>) => void;
  dismissToast: (id: number) => void;
  confirmSpec: (ConfirmSpec & { id: number }) | null;
  confirm: (c: ConfirmSpec) => Promise<boolean>;
  resolveConfirm: (ok: boolean) => void;
}

const UICtx = createContext<UIState | null>(null);

export function useUI(): UIState {
  const v = useContext(UICtx);
  if (!v) throw new Error('useUI outside UIProvider');
  return v;
}

export function UIProvider({ children }: { children: ReactNode }) {
  const [sheet, setSheet] = useState<SheetSpec | null>(null);
  const [toasts, setToasts] = useState<ToastSpec[]>([]);
  const [confirmSpec, setConfirmSpec] = useState<UIState['confirmSpec']>(null);
  const resolver = useRef<((ok: boolean) => void) | null>(null);
  const seq = useRef(0);

  const dismissToast = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const toast = useCallback((message: string, opts: Omit<ToastSpec, 'id' | 'message'> = {}) => {
    trace(opts.tone === 'error' ? 'TOAST-ERR' : 'toast', message);
    const id = ++seq.current;
    setToasts((current) => {
      const tone = opts.tone ?? 'default';
      // A fresh id restarts the timer and binds the latest Undo.
      const next = current.filter(t => t.message !== message || t.tone !== tone);
      next.push({ ...opts, id, message, tone });
      // Queue excess errors. Never resurface stale successes after a failure.
      const errors = next.filter(t => t.tone === 'error');
      const slots = 3 - errors.length;
      return slots > 0 ? [...next.filter(t => t.tone !== 'error').slice(-slots), ...errors] : errors;
    });
  }, []);
  const confirm = useCallback((c: ConfirmSpec) => {
    resolver.current?.(false);
    setConfirmSpec({ ...c, id: ++seq.current });
    return new Promise<boolean>((resolve) => {
      resolver.current = resolve;
    });
  }, []);
  const resolveConfirm = useCallback((ok: boolean) => {
    resolver.current?.(ok);
    resolver.current = null;
    setConfirmSpec(null);
  }, []);

  const value = useMemo<UIState>(() => ({
    sheet, openSheet: setSheet, closeSheet: () => setSheet(null), toasts, toast, dismissToast, confirmSpec, confirm, resolveConfirm,
  }), [sheet, toasts, toast, dismissToast, confirmSpec, confirm, resolveConfirm]);
  return <UICtx.Provider value={value}>{children}</UICtx.Provider>;
}

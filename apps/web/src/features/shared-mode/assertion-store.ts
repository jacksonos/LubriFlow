import { useCallback, useSyncExternalStore } from 'react';

/**
 * In-memory operator assertion (never persisted). Single use and short-lived
 * (60 s): future business actions read it via `useOperatorAssertion()` and send
 * it as `operatorAssertion` to `apiFetch`.
 */
export interface OperatorAssertionState {
  assertion: string;
  operator: { id: string; name: string };
  /** Epoch ms at which the assertion expires. */
  expiresAt: number;
}

type Listener = () => void;
let current: OperatorAssertionState | null = null;
const listeners = new Set<Listener>();

export function setOperatorAssertion(next: OperatorAssertionState | null): void {
  current = next;
  listeners.forEach((l) => l());
}

export function getOperatorAssertion(): OperatorAssertionState | null {
  return current;
}

function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useOperatorAssertion() {
  const state = useSyncExternalStore(subscribe, getOperatorAssertion);
  const clear = useCallback(() => setOperatorAssertion(null), []);
  return {
    assertion: state?.assertion ?? null,
    operator: state?.operator ?? null,
    expiresAt: state?.expiresAt ?? null,
    clear,
  };
}

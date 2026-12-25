/** Shared state for the phone's apps: the phone itself, and how to draw a face. */
import { createContext, useCallback, useContext, useSyncExternalStore } from 'react';
import type { PhoneView } from '@shared/phone';

export interface Face { name: string; src?: string; hue: number; handle?: string }

export interface PhoneCtx {
  chatId: string;
  phone: PhoneView;
  /** Run an action that returns the new phone; errors become a toast. */
  run: (label: string, fn: () => Promise<PhoneView | null>) => Promise<boolean>;
  busy: string;
  /** A contact, persona or 'me' as something drawable. */
  face: (who: string) => Face;
  open: (route: PhoneRoute) => void;
  back: () => void;
  toast: (text: string) => void;
  /** The phone is put down as a pill: nothing on it counts as seen. */
  minimized: boolean;
}

/** Words typed (or a photo not yet sent) outlive the screen they were on. */
const drafts = new Map<string, unknown>();
const readers = new Set<() => void>();
const changed = () => { for (const tell of readers) tell(); };
const subscribe = (tell: () => void) => { readers.add(tell); return () => { readers.delete(tell); }; };

export function clearDrafts(chatId: string) {
  for (const key of drafts.keys()) if (key.startsWith(`${chatId}:`)) drafts.delete(key);
  changed();
}

/** `empty` must be a stable value ('' or null). Every screen showing a draft sees it change,
 *  so a send that finishes after its screen has gone still empties the box on the new one. */
export function useDraft<T>(key: string, empty: T): [T, (next: T) => void] {
  const value = useSyncExternalStore(subscribe, () => (drafts.has(key) ? drafts.get(key) as T : empty));
  const set = useCallback((next: T) => {
    if (next) drafts.set(key, next); else drafts.delete(key);
    changed();
  }, [key]);
  return [value, set];
}

export type PhoneRoute =
  | { app: 'home' }
  | { app: 'messages' }
  | { app: 'thread'; threadId: string }
  | { app: 'compose'; to?: string[] }
  | { app: 'contacts' }
  | { app: 'photos' }
  | { app: 'settings' }
  | { app: 'gram'; tab?: 'feed' | 'search' | 'create' | 'activity' | 'profile' | 'reels'; imageId?: string; kind?: 'post' | 'story' | 'reel' }
  | { app: 'gram-post'; postId: string }
  | { app: 'gram-user'; personaId: string }
  | { app: 'gram-dms' }
  | { app: 'gram-dm'; personaId: string }
  | { app: 'gram-people'; list: 'followers' | 'following' }
  | { app: 'gram-edit' };

export const Ctx = createContext<PhoneCtx | null>(null);

export function usePhone(): PhoneCtx {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('usePhone outside the phone');
  return ctx;
}

export function imageUrl(imageId?: string): string | undefined {
  return imageId ? `/api/images/${imageId}.png` : undefined;
}

/** "now", "3m", "2h", "4d" — how phones write time. */
export function shortAgo(at: number, now: number): string {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 45) return 'now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h`;
  return `${Math.round(h / 24)}d`;
}

export function clockTime(at: number): string {
  return new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export function compact(n: number): string {
  if (n < 10_000) return n.toLocaleString();
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 100_000 ? 1 : 0).replace(/\.0$/, '')}K`;
  return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
}

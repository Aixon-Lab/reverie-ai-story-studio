/** Messages tagged for the assistant, and the open chat's side of changing them. */
import { create } from 'zustand';
import { MAX_TAGS } from '@shared/assistant';

export interface Tag { messageId: string; name: string }
/** `draft` is in the open editor, and not in the story until Save. */
export type ApplyResult = 'applied' | 'draft' | 'changed' | 'gone';

export interface ChatBridge {
  chatId: string;
  /** The words as they stand, including an edit still being typed. */
  read: (messageId: string) => string | null;
  /** Swap `from` for `to`, only if the message still says `from`. Waits for a reply that is being written. */
  apply: (messageId: string, from: string, to: string) => Promise<ApplyResult>;
}

interface TagState {
  tags: Tag[];
  bridge: ChatBridge | null;
  /** Goes up each time the user tags, so the assistant opens even if it was closed since. */
  asked: number;
  tag: (t: Tag) => void;
  untag: (messageId: string) => void;
  setBridge: (b: ChatBridge | null) => void;
}

/** Told when an editor closes: did Save keep what was in it? */
export const editorClosed = new Set<(messageId: string, saved: boolean) => void>();
export const closeEditor = (messageId: string, saved: boolean): void => { for (const f of [...editorClosed]) f(messageId, saved); };

export const useTags = create<TagState>((set) => ({
  tags: [], bridge: null, asked: 0,
  tag: (t) => set((s) => ({ asked: s.asked + 1, tags: [...s.tags.filter((x) => x.messageId !== t.messageId), t].slice(-MAX_TAGS) })),
  untag: (messageId) => set((s) => ({ tags: s.tags.filter((t) => t.messageId !== messageId) })),
  setBridge: (bridge) => set((s) => ({ bridge, tags: bridge && s.bridge?.chatId === bridge.chatId ? s.tags : [] })),
}));

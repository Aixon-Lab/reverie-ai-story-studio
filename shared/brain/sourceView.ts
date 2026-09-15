import type { ChatMessage } from '../types';
import type { BrainState } from './types';

/** Non-destructive view: keep the stored mind, exclude memories whose source
 * was removed, hidden, or rewritten on the current branch from this prompt. */
export function currentSourceView(brain: BrainState, history: ChatMessage[]): BrainState {
  const messages = new Map(history.filter(m => !m.hiddenFromPrompt && m.text?.trim()).map(m => [m.id, m]));
  const invalid = new Set<string>();
  for (const node of Object.values(brain.nodes)) {
    // A legitimate fork carries source IDs from its parent chat. Membership
    // in the current branch, rather than the original chat name, is decisive.
    if (node.sourceMessageIds?.some(id => !messages.has(id)
      || (node.sourceMessageRevisions?.[id] ?? 0) !== (messages.get(id)!.revision ?? 0))) invalid.add(node.id);
  }
  // A derived belief may not bring invalid source events back through a warrant.
  let changed = true;
  while (changed) {
    changed = false;
    for (const node of Object.values(brain.nodes)) {
      if (!invalid.has(node.id) && node.warrant?.evidence.some(id => invalid.has(id))) {
        invalid.add(node.id); changed = true;
      }
    }
  }
  if (!invalid.size) return brain;
  return { ...brain, nodes: Object.fromEntries(Object.entries(brain.nodes).filter(([id]) => !invalid.has(id))),
    edges: brain.edges.filter(e => !invalid.has(e.from) && !invalid.has(e.to)),
    working: brain.working?.filter(s => !s.nodeId || !invalid.has(s.nodeId)),
  };
}

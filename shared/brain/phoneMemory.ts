/** Phone experience uses the same appraisal, encoding and forgetting engine as
 * witnessed scenes. No extra LLM pass and no omniscient dump of another device.
 */
import { canSee, idsForCharacter, type PhoneState } from '../phone';
import { heuristicEncode } from './heuristics';
import { consolidate } from './consolidation';
import type { BrainState } from './types';

export function rememberPhoneActivity(brain: BrainState, phone: PhoneState, now: number, makeId: () => string): number {
  if (!brain.config.enabled || !phone.settings.tellStory) return 0;
  const seen = new Set(brain.stats.phoneEventIds ?? []);
  const viewer = phone.owner.characterId === brain.characterId ? null : idsForCharacter(phone, brain.characterId);
  const events = phone.events.filter(e => e.at <= now && !seen.has(e.id) && canSee(phone, e, viewer));
  if (!events.length) return 0;
  const salient = events.filter(e => e.kind !== 'like' || phone.gram.personas.some(p => p.id === e.actor && p.characterId));
  const turns = salient.map(e => ({ id: e.id, speaker: '', text: e.summary, isUser: false, isNarration: true }));
  const appraised = heuristicEncode(turns, brain.characterName);
  for (const e of appraised) { e.tags = [...new Set([...(e.tags ?? []), 'phone'])]; e.sourceMessageIds = undefined; e.sourceMessageRevisions = undefined; }
  if (appraised.length) consolidate(brain, { events: appraised, now, chatId: phone.chatId, makeId, maintenance: false,
    cast: [phone.owner.name, ...phone.contacts.map(c => c.name)] });
  brain.stats.phoneEventIds = [...seen, ...events.map(e => e.id)].slice(-400);
  return appraised.length;
}

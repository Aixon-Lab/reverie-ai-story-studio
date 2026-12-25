import { randomUUID } from 'node:crypto';
import { rememberPhoneActivity } from '../../shared/brain/phoneMemory';
import { loadBrainIfExists, saveBrain, withBrainLock } from '../brain/store';
import type { PhoneState } from '../../shared/phone';

export async function ingestPhoneMemories(phone: PhoneState): Promise<void> {
  const ids = new Set(phone.contacts.filter(c => c.characterId && !c.inactive).map(c => c.characterId!));
  if (phone.owner.characterId) ids.add(phone.owner.characterId);
  for (const characterId of ids) {
    if (!await loadBrainIfExists(phone.chatId, characterId)) continue;
    await withBrainLock(phone.chatId, characterId, async () => {
      const brain = await loadBrainIfExists(phone.chatId, characterId);
      if (!brain || !brain.config.enabled || brain.config.autoUpdate === false) return;
      const previous = (brain.stats.phoneEventIds ?? []).join('|');
      rememberPhoneActivity(brain, phone, Date.now(), () => randomUUID());
      if ((brain.stats.phoneEventIds ?? []).join('|') !== previous) await saveBrain(brain);
    });
  }
}

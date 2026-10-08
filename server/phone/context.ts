/**
 * What the phone needs to know about the story it sits in.
 *
 * The owner is whoever the human is in this conversation: the character they
 * are playing in a group, otherwise their persona. Everyone else in the scene
 * is a contact.
 */
import type { CharacterCard, ChatMessage, Persona } from '../../shared/types';
import type { RelationModel } from '../../shared/brain/types';
import { loadSettings, loadPersonas, loadCharacter } from '../routes/library';
import { loadChatMeta, loadMessages, loadGroup } from '../routes/chats';
import { loadBrainIfExists } from '../brain/store';

export interface StoryContext {
  chatId: string;
  title: string;
  scenario: string;
  owner: { name: string; characterId?: string; description: string };
  /** Cast who are not the human. */
  cast: CharacterCard[];
  persona: Persona;
  transcript: string;
  history: ChatMessage[];
  settings: Awaited<ReturnType<typeof loadSettings>>;
}

/** The last stretch of the scene, as labeled lines, trimmed to a character budget from the end. */
export function renderTranscript(history: ChatMessage[], maxChars = 7000): string {
  const lines: string[] = [];
  let used = 0;
  for (let i = history.length - 1; i >= 0 && lines.length < 40; i--) {
    const m = history[i];
    if (m.hiddenFromPrompt || !m.text?.trim()) continue;
    const line = `${m.speaker.displayName}: ${m.text.trim().replace(/\s+\n/g, '\n')}`;
    if (used + line.length > maxChars && lines.length) break;
    lines.push(line.length > maxChars ? line.slice(-maxChars) : line);
    used += line.length;
  }
  return lines.reverse().join('\n\n');
}

export async function loadStoryContext(chatId: string): Promise<StoryContext> {
  const meta = await loadChatMeta(chatId);
  const settings = await loadSettings();
  const personas = await loadPersonas();
  const persona = personas.find((p) => p.id === (settings.activePersonaId ?? meta.personaId)) ?? personas[0];
  const history = await loadMessages(chatId);
  let members: CharacterCard[] = [];
  let playAs: string | null = null;
  let scenario = meta.scenarioOverride ?? '';
  if (meta.groupId) {
    const group = await loadGroup(meta.groupId);
    playAs = group.playAs;
    members = (await Promise.all(group.members.map((id) => loadCharacter(id).catch(() => null))))
      .filter((c): c is CharacterCard => !!c && !group.disabledMembers.includes(c.id));
  } else if (meta.characterId) {
    members = [await loadCharacter(meta.characterId)];
  }
  if (!scenario) scenario = members.map((m) => m.scenario).filter(Boolean)[0] ?? '';
  // A persona minted from a cast member is that cast member.
  const ownerCard = members.find((c) => c.id === playAs)
    ?? members.find((c) => c.name.trim().toLowerCase() === persona?.name?.trim().toLowerCase());
  const owner = ownerCard
    ? { name: ownerCard.name, characterId: ownerCard.id, description: ownerCard.description }
    : { name: persona?.name || 'You', description: persona?.description ?? '' };
  return {
    chatId, title: meta.title, scenario, owner, persona, history, settings,
    cast: members.filter((c) => c.id !== owner.characterId),
    transcript: renderTranscript(history),
  };
}

/** How a cast member feels about the owner, from their own mind, if it exists. */
export async function relationToOwner(chatId: string, card: CharacterCard, ownerName: string):
  Promise<Pick<RelationModel, 'trust' | 'affection' | 'fear' | 'respect' | 'resentment' | 'model'> | null> {
  try {
    const brain = await loadBrainIfExists(chatId, card.id);
    if (!brain) return null;
    const key = ownerName.trim().toLowerCase();
    const rel = Object.values(brain.people ?? {}).find((r) => r.key === key || r.displayName.trim().toLowerCase() === key);
    return rel ? { trust: rel.trust, affection: rel.affection, fear: rel.fear, respect: rel.respect, resentment: rel.resentment, model: rel.model } : null;
  } catch {
    return null;
  }
}

/** A compact, single-paragraph essence of a card for prompts that are not the main reply. */
export function cardEssence(card: CharacterCard, max = 900): string {
  const text = [card.description, card.personality].filter(Boolean).join('\n').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

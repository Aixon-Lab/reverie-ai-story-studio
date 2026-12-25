/**
 * What is open right now: the story, its cast, memory and lore, packed for the
 * assistant. Text only: no portraits, no photo bytes. Memory is read with
 * mutate:false, so asking "what happened" never rewrites a character's mind.
 */
import type { CharacterCard } from '../../shared/types';
import { bookToEntries } from '../../shared/codec/lorebook';
import { scanWorldInfo } from '../../shared/engine/worldinfo';
import { estimateTokens } from '../../shared/engine/tokens';
import { cardToAssistantMember, packAssistantContext } from '../../shared/engine/assistantContext';
import { composeBrainContext } from '../../shared/brain/compose';
import { cueFromContext, recall } from '../../shared/brain/retrieval';
import { loadPersonas, loadCharacter, loadLorebook } from '../routes/library';
import { loadChatMeta, loadMessages, loadGroup } from '../routes/chats';
import { loadBrainIfExists } from '../brain/store';
import { chatSkillState } from '../skills/service';
import { listSkills } from '../skills/store';
import type { AppSettings } from '../../shared/types';

export async function deskFor(settings: AppSettings, chatId: string | undefined, question: string, budget: number): Promise<string> {
  const personas = await loadPersonas();
  const persona = personas.find((p) => p.id === settings.activePersonaId) ?? personas[0];

  if (!chatId) {
    return packAssistantContext({
        hasChat: false,
        persona: persona ? { name: persona.name, description: persona.description } : undefined,
        characters: [],
        transcript: [],
        brains: [],
        lore: [],
        skills: [],
        budgetTokens: Math.min(3000, budget),
      }).system;
  }

  let meta;
  try {
    meta = await loadChatMeta(chatId);
  } catch {
    return deskFor(settings, undefined, question, budget);
  }

  const history = await loadMessages(chatId);
  const visible = history.map((m, i) => ({ ...m, n: i + 1 })).filter((m) => !m.hiddenFromPrompt && m.text?.trim());

  let memberCards: CharacterCard[] = [];
  let group = undefined as Awaited<ReturnType<typeof loadGroup>> | undefined;
  if (meta.groupId) {
    group = await loadGroup(meta.groupId);
    memberCards = (await Promise.all(group.members.map((id) => loadCharacter(id).catch(() => null))))
      .filter((c): c is CharacterCard => !!c);
  } else if (meta.characterId) {
    const card = await loadCharacter(meta.characterId).catch(() => null);
    if (card) memberCards = [card];
  }

  let youCard: CharacterCard | undefined = persona
    ? memberCards.find((c) =>
        persona.id === `from-${c.id}` || c.name === persona.name)
    : undefined;
  if (!youCard && persona?.id.startsWith('from-')) {
    youCard = await loadCharacter(persona.id.slice(5)).catch(() => undefined) ?? undefined;
  }

  const castNames = [
    persona?.name,
    ...memberCards.map((c) => c.name),
  ].filter((n): n is string => !!n);

  const brains: { name: string; text: string }[] = [];
  if (settings.brain?.enabled !== false) {
    for (const card of memberCards) {
      try {
        const brain = await loadBrainIfExists(chatId, card.id);
        if (!brain) continue;
        const recentText = visible.slice(-8).map((m) => `${m.speaker.displayName}: ${m.text}`).join('\n');
        const cue = cueFromContext({
          recentText: `${recentText}\n${question}`,
          actors: castNames,
          brain,
          extraKeywords: question.toLowerCase().split(/\s+/).filter((w) => w.length > 3),
        });
        const recalled = recall(brain, cue, { mutate: false, limit: 18 });
        const composed = composeBrainContext(brain, recalled.hits, {
          budget: 900,
          now: Date.now(),
          presentActors: castNames.filter((n) => n !== card.name),
          withHeader: false,
        });
        if (composed.text.trim()) brains.push({ name: card.name, text: composed.text });
      } catch (err) {
        console.error('[assistant] brain inspect failed', card.id, err);
      }
    }
  }

  const wiEntries = [];
  for (const bookId of settings.globalLorebooks ?? []) {
    const book = await loadLorebook(bookId);
    if (book) wiEntries.push(...book.entries);
  }
  for (const c of memberCards) {
    if (c.character_book) wiEntries.push(...bookToEntries(c.character_book));
    const world = c.extensions?.world;
    if (typeof world === 'string' && world) {
      const linked = await loadLorebook(world).catch(() => null);
      if (linked) wiEntries.push(...linked.entries);
    }
  }

  const scanTexts = visible.slice(-12).map((m) => m.text);
  const wi = scanWorldInfo({
    entries: wiEntries,
    messages: [...scanTexts, question, meta.authorsNote?.text ?? ''],
    extraScanText: [persona?.description, youCard?.description, youCard?.personality].filter(Boolean).join('\n'),
    settings: {
      scanDepth: settings.wiSettings?.depth ?? 12,
      recursive: settings.wiSettings?.recursive ?? true,
      caseSensitive: settings.wiSettings?.caseSensitive ?? false,
      matchWholeWords: settings.wiSettings?.matchWholeWords ?? false,
      budgetTokens: 1200,
      maxRecursionSteps: settings.wiSettings?.maxRecursionSteps ?? 3,
    },
    countTokens: estimateTokens,
    random: () => 0.5,
  });
  const lore = wi.activated.map((e) => e.content).filter(Boolean);

  let skills: { name: string; description?: string }[] = [];
  try {
    const state = chatSkillState(meta);
    const ids = [...new Set([
      ...state.active.map((a) => a.id),
      ...state.forced,
    ])].filter((id) => !state.muted.includes(id));
    if (ids.length) {
      const lib = await listSkills();
      skills = ids.map((id) => {
        const s = lib.find((x) => x.id === id);
        return { name: s?.name ?? id, description: s?.description };
      });
    }
  } catch {
    skills = [];
  }

  return packAssistantContext({
    hasChat: true,
    chatTitle: meta.title,
    persona: persona ? { name: persona.name, description: persona.description } : undefined,
    youCard: youCard ? cardToAssistantMember(youCard) : undefined,
    characters: memberCards.map(cardToAssistantMember),
    authorsNote: meta.authorsNote?.text,
    scenarioOverride: meta.scenarioOverride,
    summary: meta.summary,
    variables: meta.variables,
    director: meta.director
      ? {
          nudge: meta.director.nudge?.text,
          intensity: meta.director.nudge?.intensity,
          sceneGoal: meta.director.sceneGoal?.text,
          cutTo: meta.director.cutTo,
          prefer: meta.director.prefer,
        }
      : undefined,
    transcript: visible.map((m) => ({
      n: m.n,
      name: m.speaker.displayName,
      text: m.text,
    })),
    brains,
    lore,
    skills,
    budgetTokens: budget,
  }).system;
}

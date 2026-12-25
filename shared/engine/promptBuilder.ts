/**
 * PromptPlan builder — assembles the chat-completion messages array from
 * preset (prompts + prompt_order), character(s), persona, world info, history,
 * group identity locks, and director injections. ST-semantics compatible,
 * fully itemized for the prompt inspector.
 */
import type {
  BuiltMessage, CharacterCard, ChatMessage, ContextPreset, DirectorState, InstructPreset,
  MessageStyleSettings, Persona, Preset, PromptItem, PromptPlan, ReasoningPreset, SyspromptPreset, WIEntry,
} from '../types';
import { buildMessageStylePrompt, buildMessageStyleTailReminder } from './messageStyle';
import { substituteMacros, type MacroEnv } from './macros';
import { scanWorldInfo, type WIScanResult } from './worldinfo';
import { estimateTokens, estimateMessagesTokens } from './tokens';
import { ContextBudgetError, requestBudget, effectivePresetContext } from './contextBudget';
import { CONTINUITY_RULES, indexContinuity, selectContinuity, type ContinuityPassage } from './continuity';
import {
  narratorBeatInstruction, narratorFinalUserNudge,
  clampDraftLength, DRAFT_LENGTH, seedScriptContract, type DraftLength,
} from './agents';
import { DEFAULT_WRITING_CONTRACT } from '../codec/preset';
import { isJunkFormatPrompt, sanitizeHistoricalMessage } from './sanitizeOutput';

/** Message-style block for narrator turns — third person, no character voice. */
export function buildNarratorStylePrompt(): string {
  return [
    'FORMAT (NARRATOR ONLY — override any first-person character format above):',
    '- Write omniscient third-person present narration (the camera / world voice).',
    '- Prefer *italic action/narration* wrappers for prose, e.g. *Rain needles the glass.*',
    '- Do NOT write spoken dialogue in quotation marks.',
    '- Do NOT write first person as a character (no I / me / my for cast members).',
    '- Do NOT prefix the reply with "Narrator:", a character name, or "{{user}}:".',
    '- Output only the narration body. No meta, OOC, counters, or stage headers.',
  ].join('\n');
}

export interface GroupContext {
  memberCards: CharacterCard[];
  /** name of character the human currently plays, if any */
  playAsName?: string | null;
  narratorEnabled?: boolean;
}

export interface DirectorInjection {
  preAuthority?: string;
  sceneWeave?: string;
  closingMandate?: string;
}

export interface FormattingStack {
  instruct?: InstructPreset | null;
  context?: ContextPreset | null;
  sysprompt?: SyspromptPreset | null;
  reasoning?: ReasoningPreset | null;
}

export interface BuildInput {
  preset: Preset;
  card: CharacterCard; // active speaker card (in groups: the drafted character; for narrator: narrator card)
  persona: Persona;
  history: ChatMessage[];
  wiEntries: WIEntry[]; // merged global + character book entries
  group?: GroupContext;
  director?: DirectorInjection;
  authorsNote?: { text: string; depth: number; role: 'system' | 'user' | 'assistant' };
  scenarioOverride?: string;
  summary?: string;
  variables?: Record<string, string>;
  globals?: Record<string, string>;
  model: string;
  modelContext?: number;
  reservedOutput?: number;
  /** Reuse the current branch's index across probe/brain/skill builds. */
  continuityIndex?: ContinuityPassage[];
  chatIdHash?: number;
  /** e.g. impersonation / continue */
  generationType?: 'normal' | 'continue' | 'impersonate' | 'suggest_user' | 'narrate'
  /** Optional seed/hint from the composer (impersonate / suggest_user / soft char steer). */
  userHint?: string;
  /** Draft length slider (1–5). Read for `suggest_user` and `impersonate`. */
  draftLength?: DraftLength | number;
  directorState?: DirectorState;
  wiSettings: { scanDepth: number; budgetPercent: number; recursive: boolean; caseSensitive: boolean; matchWholeWords: boolean; maxRecursionSteps: number };
  formatting?: FormattingStack;
  messageStyle?: MessageStyleSettings | null;
  /**
   * Composed Character Brain block (docs/brain-system.md). Already budgeted to
   * at most 1/3 of the model context by the caller; inserted as its own itemised
   * slot so the prompt inspector shows exactly what memory cost.
   */
  brainContext?: string;
  /**
   * Composed ACTIVE SKILLS block (docs/skills-system.md).
   *
   * Craft documents the character may draw on this turn. Sized by the caller
   * against whatever memory left free, and inserted as its own itemised slot so
   * the inspector shows exactly what a skill cost.
   */
  skillContext?: string;
  /** Optional, static decision-model response guidance; dropped before protected history. */
  decisionGuidance?: string;
  /**
   * What happened on the in-story phone that this speaker could know about
   * (shared/phone.ts `composePhoneContext`). Scene evidence, budgeted after
   * memory and dropped whole rather than cut.
   */
  phoneContext?: string;
  /**
   * The living world from this speaker's side (shared/world/compose.ts): the
   * hour, their own wants, what they know happened elsewhere. Dropped whole
   * rather than cut.
   */
  worldContext?: string;
  /**
   * What the newest message does to this speaker (shared/mind/compose.ts).
   * Read last, because it is about the very next thing they do.
   */
  mindContext?: string;
  /**
   * A message the world itself writes: an arrival, a consequence, a walk-on's
   * answer. Replaces the narrator's own instructions, which forbid the dialogue
   * a walk-on needs.
   */
  worldBeat?: string;
  /**
   * Selector tail for the inline skill router — the roster the model picks the
   * *next* turn's skills from. Sits at the very end of the prompt because it is
   * bookkeeping, and bookkeeping must never come between the story and the reply.
   */
  skillSelector?: string;
  /**
   * Scene cast names for narrator turns (solo character and/or group members).
   * Used for stop strings and POV forbid lists when `card` is the narrator stub.
   */
  castNames?: string[];
}

const RECENT_MESSAGES = 3;

/**
 * Cut a block to a token ceiling on a line boundary.
 *
 * Used for the memory block, whose lines are whole memories: cutting mid-line
 * would hand the model half a sentence and call it a recollection. The note is
 * for the prompt inspector — a silently shortened memory block is how "why does
 * she not remember that?" becomes unanswerable.
 */
/** Lose news before losing the person: what they want and who is here go last. */
function trimWorldToTokens(text: string, maxTokens: number): string {
  const lines = text.split('\n');
  while (estimateTokens(lines.join('\n')) > maxTokens) {
    const known = lines.findIndex((l) => l.startsWith('AWAY FROM'));
    const at = known >= 0 ? known : lines.findIndex((l) => l === 'AROUND YOU');
    if (at < 0) return trimBlockToTokens(lines.join('\n'), maxTokens);
    const last = lines[at + 1]?.startsWith('- ') && lines[at + 2]?.startsWith('- ');
    lines.splice(last ? at + 1 : at - 1, last ? 1 : lines[at + 1]?.startsWith('- ') ? 3 : 2);
  }
  return lines.join('\n');
}

function trimBlockToTokens(text: string, maxTokens: number): string {
  if (maxTokens <= 0) return '';
  if (estimateTokens(text) <= maxTokens) return text;
  const note = '(memory truncated to leave room for the conversation)';
  const lines = text.split('\n');
  const kept: string[] = [];
  let used = estimateTokens(note) + 1;
  for (const line of lines) {
    const t = estimateTokens(line) + 1;
    if (used + t > maxTokens) break;
    kept.push(line);
    used += t;
  }
  // A header with nothing under it is worse than no block at all.
  if (kept.filter((l) => l.trim()).length < 2) return '';
  return `${kept.join('\n')}\n${note}`;
}

/**
 * Drop whole skill documents until the block fits.
 *
 * Documents are already ordered by priority, so this cuts from the bottom —
 * the least important reference is the first to go, and whatever survives
 * survives intact.
 */
function trimSkillBlockToTokens(text: string, maxTokens: number): string {
  if (maxTokens <= 0) return '';
  if (estimateTokens(text) <= maxTokens) return text;
  const parts = text.split(/\n(?=### SKILL: )/);
  const header = parts.shift() ?? '';
  let used = estimateTokens(header);
  const kept: string[] = [];
  for (const part of parts) {
    const t = estimateTokens(part) + 1;
    if (used + t > maxTokens) break;
    kept.push(part);
    used += t;
  }
  // A header announcing skills the model was never given is a lie in the prompt.
  if (!kept.length) return '';
  return [header, ...kept].join('\n');
}

function renderMessageText(m: ChatMessage): string {
  return `${m.speaker.displayName}: ${m.text}`;
}

/**
 * Soft length guidance from the preset Max Tokens slider.
 * API max_tokens is the hard cut; this teaches the model to plan and finish under the budget
 * so replies don't get truncated mid-sentence. Shorter is always allowed.
 */
export function buildOutputLengthCap(maxTokens: number): string {
  const cap = Math.max(1, Math.floor(Number(maxTokens) || 800));
  // English ~0.75 words/token — user-facing approx so "tokens" reads as length, not jargon only
  const words = Math.max(1, Math.round(cap * 0.75));
  return [
    `LENGTH CAP (hard upper bound for this reply):`,
    `Finish under ${cap} tokens (~${words} words).`,
    `Shorter is always fine — even a single word when natural.`,
    `Never exceed this cap. End on a complete beat/sentence; do not trail off mid-thought.`,
    `This cap overrides any conflicting "write longer / 2–8 sentences / expand massively" guidance.`,
  ].join(' ');
}

export function buildPrompt(input: BuildInput): PromptPlan {
  const { preset, card, persona, history, group } = input;
  const budgetPlan = requestBudget({ modelContext: input.modelContext, presetContext: effectivePresetContext(preset, input.modelContext),
    reservedOutput: input.reservedOutput ?? preset.max_tokens });
  const isGroup = !!group && group.memberCards.length > 0;
  const isNarratorTurn = input.generationType === 'narrate' || card.id === '__narrator__';

  const memberNames = isGroup ? group!.memberCards.map((c) => c.name) : [card.name];
  const castForNarrator = [
    ...new Set(
      [
        ...(input.castNames ?? []),
        ...(isGroup ? memberNames : []),
        persona.name,
      ]
        .map((n) => (n ?? '').trim())
        .filter((n) => n && n.toLowerCase() !== 'narrator'),
    ),
  ];
  const env: MacroEnv = {
    char: card.name,
    user: persona.name,
    group: memberNames.join(', '),
    model: input.model,
    persona: persona.description,
    description: card.description,
    personality: card.personality,
    scenario: input.scenarioOverride || card.scenario,
    mesExamples: card.mes_example,
    charPrompt: card.system_prompt,
    charInstruction: card.post_history_instructions,
    charVersion: card.character_version,
    lastMessage: history.at(-1)?.text ?? '',
    lastUserMessage: [...history].reverse().find((m) => m.speaker.type === 'user')?.text ?? '',
    lastCharMessage: [...history].reverse().find((m) => m.speaker.type === 'character')?.text ?? '',
    chatIdHash: input.chatIdHash,
    variables: input.variables,
    globals: input.globals,
  };
  const sub = (t: string | undefined) => substituteMacros(t ?? '', env);

  // ---- world info ----
  const visibleHistory = history.filter((m) => !m.hiddenFromPrompt);
  const budgetTokens = Math.floor((budgetPlan.inputBudget * input.wiSettings.budgetPercent) / 100);
  const wi: WIScanResult = scanWorldInfo({
    entries: input.wiEntries,
    messages: visibleHistory.map(renderMessageText),
    extraScanText: `${card.description}\n${persona.description}`,
    settings: {
      scanDepth: input.wiSettings.scanDepth,
      recursive: input.wiSettings.recursive,
      caseSensitive: input.wiSettings.caseSensitive,
      matchWholeWords: input.wiSettings.matchWholeWords,
      budgetTokens,
      maxRecursionSteps: input.wiSettings.maxRecursionSteps,
    },
    countTokens: estimateTokens,
  });
  const wiText = (entries: WIEntry[]) => entries.map((e) => sub(preset.utility_prompts.wi_format.replace('{0}', e.content))).join('\n');

  // ---- marker content ----
  const markers: Record<string, { role: BuiltMessage['role']; content: string } | null> = {
    charDescription: card.description ? { role: 'system', content: sub(card.description) } : null,
    charPersonality: card.personality
      ? { role: 'system', content: sub(preset.utility_prompts.personality_format) || sub(card.personality) }
      : null,
    scenario: env.scenario ? { role: 'system', content: sub(preset.utility_prompts.scenario_format) || sub(env.scenario) } : null,
    personaDescription: persona.description ? { role: 'system', content: sub(persona.description) } : null,
    worldInfoBefore: wi.before.length ? { role: 'system', content: wiText(wi.before) } : null,
    worldInfoAfter: wi.after.length ? { role: 'system', content: wiText(wi.after) } : null,
  };

  // ---- fixed (non-history) messages, in prompt_order ----
  interface Slot { source: string; msg: BuiltMessage; messageId?: string }
  const pre: Slot[] = [];
  const post: Slot[] = [];
  let seenChatHistory = false;
  let includeExamples = false;

  // Identity: character lock in groups; separate narrator lock when narrating
  const isWriteMe = input.generationType === 'suggest_user' && !isNarratorTurn;
  /**
   * A seeded Write Me answers to the player alone.
   *
   * The director's injections are standing orders for what the next beat should
   * do ("push the confrontation", "cut to the alley"), which is exactly the
   * kind of authority that talks a model out of the line the player just wrote.
   * With no seed they are useful — the model is choosing the beat and should
   * choose the steered one — so they are dropped only when a script exists.
   */
  const isImpersonate = input.generationType === 'impersonate' && !isNarratorTurn;
  /** Both review-before-post drafts: they share a length slider and a seed contract. */
  const isDraftTurn = isWriteMe || isImpersonate;
  /**
   * The narrator's length rail, when there is one.
   *
   * A narrator beat is *not* a draft turn — nobody's voice is being locked, and
   * the seed-script contract at the end of the prompt is written for a person.
   * But the Narrator panel carries the same 1–5 rail, so the beat honours it
   * when the client sent one. Automatic narration — the turn director picking
   * NARRATOR, a swipe, a continue — sends none and keeps the preset's budget,
   * which is why this is gated on the value arriving rather than on the turn
   * being a narrator turn.
   */
  const narratorLength = isNarratorTurn && input.draftLength != null
    ? clampDraftLength(input.draftLength)
    : undefined;
  const draftScripted = isDraftTurn && !!input.userHint?.trim();
  /**
   * Write Me is the one turn where the *user* is the speaker.
   *
   * Everything downstream of here — the card, the sysprompt pack, the group
   * identity lock — is written on the assumption that the model is playing
   * {{char}}, so without an explicit counter-lock at the top the most natural
   * continuation is a character reply. This is the same defence the narrator
   * turn gets, pointed the other way.
   */
  if (isWriteMe) {
    pre.push({
      source: 'identityLock',
      msg: { role: 'system', content: userIdentityLock(persona, memberNames) },
    });
  } else if (input.worldBeat) {
    // The whole contract for this turn is `worldBeat`, at the end of the prompt.
  } else if (isNarratorTurn) {
    pre.push({
      source: 'identityLock',
      msg: { role: 'system', content: narratorIdentityLock(persona, castForNarrator) },
    });
  } else if (isGroup) {
    pre.push({ source: 'identityLock', msg: { role: 'system', content: identityLock(card, group!, persona) } });
  }
  if (input.director?.preAuthority && !draftScripted && !input.worldBeat) {
    pre.push({ source: 'director.preAuthority', msg: { role: 'system', content: input.director.preAuthority } });
  }

  // Sysprompt pack
  const sys = input.formatting?.sysprompt;
  if (sys?.content?.trim() && !isNarratorTurn && !isWriteMe) {
    // Packs usually assume a speaking character; skip for narrator and Write Me
    // so first-person RP packs ("you are {{char}}, always stay in character")
    // don't fight the POV those turns are built around.
    pre.push({ source: 'sysprompt', msg: { role: 'system', content: sub(sys.content) } });
  }
  // Live message style — character first-person for RP; dedicated third-person for narrator
  const styleInstr = buildMessageStylePrompt(input.messageStyle);
  if (input.worldBeat) {
    /* prose, defined by the beat itself */
  } else if (isNarratorTurn) {
    pre.push({
      source: 'messageStyleNarrator',
      msg: { role: 'system', content: buildNarratorStylePrompt() },
    });
  } else if (input.generationType === 'suggest_user') {
    pre.push({
      source: 'messageStyleUser',
      msg: {
        role: 'system',
        content: [
          `You are drafting the next message as {{user}} (the human player), NOT as {{char}}.`,
          `First person as {{user}} (I/me/my). No meta, counters, or stage notes.`,
          styleInstr,
        ].filter(Boolean).join('\n'),
      },
    });
  } else if (styleInstr) {
    pre.push({ source: 'messageStyle', msg: { role: 'system', content: styleInstr } });
  }
  if (
    !isNarratorTurn &&
    input.generationType !== 'suggest_user'
  ) {
    pre.push({
      source: 'writingContract',
      msg: { role: 'system', content: sub(DEFAULT_WRITING_CONTRACT) },
    });
  }

  for (const orderEntry of preset.prompt_order) {
    if (!orderEntry.enabled) continue;
    const p = preset.prompts.find((x) => x.identifier === orderEntry.identifier);
    if (!p) continue;
    const bucket = seenChatHistory ? post : pre;

    if (p.marker) {
      if (p.identifier === 'chatHistory') { seenChatHistory = true; continue; }
      if (p.identifier === 'dialogueExamples') { includeExamples = true; continue; }
      const m = markers[p.identifier];
      if (m && m.content.trim()) bucket.push({ source: p.identifier, msg: m });
      continue;
    }
    // Drop novelty ST modules that force HTML colors, status headers, X-feeds, plot XML
    if (isJunkFormatPrompt(p.name ?? '', p.content ?? '')) continue;

    // char card system prompt overrides `main` when present (ST behavior, {{original}} passthrough)
    let content = p.content ?? '';
    if (p.identifier === 'main' && card.system_prompt) {
      env.original = sub(p.content);
      content = card.system_prompt;
    } else if (p.identifier === 'jailbreak') {
      // The card's post-history block is the strongest "stay in character, never
      // write for the user" push in the prompt, and it sits near the end where
      // models weight it most. On a Write Me turn that is exactly backwards.
      if (isWriteMe) continue;
      const parts = [
        card.post_history_instructions,
        sys?.post_history,
      ].filter((x) => x?.trim());
      if (parts.length) {
        env.original = sub(p.content);
        content = parts.join('\n');
      }
    }
    const rendered = substituteMacros(content, env);
    env.original = undefined;
    if (!rendered.trim()) continue;
    // Second pass: content after macros still looks like junk protocol
    if (isJunkFormatPrompt(p.name ?? '', rendered)) continue;
    bucket.push({ source: p.identifier, msg: { role: p.role ?? 'system', content: rendered } });
  }

  // director weave sits with scenario-adjacent content
  if (input.director?.sceneWeave && !draftScripted && !input.worldBeat) {
    pre.push({ source: 'director.sceneWeave', msg: { role: 'system', content: input.director.sceneWeave } });
  }
  if (input.summary) {
    pre.push({ source: 'summary', msg: { role: 'system', content: `[Story so far — lossy, possibly stale; explicit newer corrections take precedence]\n${input.summary}` } });
  }
  // Character Brain: long-term memory, mood, beliefs and relationships. Sits
  // after the story summary (which is *what happened*) because this is *what
  // they carry from it* — the model should read the summary as fact and this as
  // the character's own, fallible recollection.
  if (input.decisionGuidance?.trim() && !draftScripted && !isNarratorTurn
    && (!input.generationType || input.generationType === 'normal')) {
    pre.push({ source: 'decisionGuidance', msg: { role: 'system', content: input.decisionGuidance.trim() } });
  }
  if (input.brainContext?.trim()) {
    pre.push({ source: 'brain', msg: { role: 'system', content: input.brainContext.trim() } });
  }
  // Skills sit after memory: what the character *carries* outranks what they
  // happen to be good at, and when the window is tight this is the block that
  // should give way first.
  // The phone is part of the scene, so it sits with memory — after what they
  // carry, before what they happen to be good at.
  if (input.worldContext?.trim() && !draftScripted) {
    pre.push({ source: 'world', msg: { role: 'system', content: input.worldContext.trim() } });
  }
  if (input.phoneContext?.trim() && !draftScripted) {
    pre.push({ source: 'phone', msg: { role: 'system', content: input.phoneContext.trim() } });
  }
  if (input.skillContext?.trim()) {
    pre.push({ source: 'skills', msg: { role: 'system', content: input.skillContext.trim() } });
  }

  // ---- example dialogues ----
  const exampleMsgs: Slot[] = [];
  if (includeExamples && card.mes_example.trim()) {
    const blocks = sub(card.mes_example).split(/<START>/i).map((b) => b.trim()).filter(Boolean);
    for (const block of blocks) {
      exampleMsgs.push({ source: 'dialogueExamples', msg: { role: 'system', content: `${sub(preset.utility_prompts.new_example_chat_prompt)}\n${block}` } });
    }
  }

  // ---- chat history with injections ----
  const chatStartPrompt = isGroup ? preset.utility_prompts.new_group_chat_prompt : preset.utility_prompts.new_chat_prompt;
  const historySlots: Slot[] = visibleHistory.map((m, i) => {
    const isUser = m.speaker.type === 'user' || m.controlledBy === 'human';
    const useNamePrefix = isGroup || preset.names_behavior === 2;
    // Scrub past AI junk so models don't re-imitate font tags / status headers
    const base = isUser ? m.text : sanitizeHistoricalMessage(m.text);
    const content = useNamePrefix
      ? (isUser ? renderMessageText({ ...m, text: base }) : renderMessageText({ ...m, text: base }))
      : base;
    return {
      source: `chatHistory[${i}]`,
      messageId: m.id,
      msg: { role: isUser ? 'user' : 'assistant', content } as BuiltMessage,
    };
  });

  // depth-based injections (counted from bottom): WI atDepth, author's note, char depth prompt
  const injections: { depth: number; role: BuiltMessage['role']; content: string; source: string }[] = [];
  for (const d of wi.atDepth) {
    injections.push({ depth: d.depth, role: (['system', 'user', 'assistant'] as const)[d.role], content: sub(d.entry.content), source: `worldInfo@${d.depth}` });
  }
  if (input.authorsNote?.text.trim()) {
    const anParts = [wiText(wi.anTop), sub(input.authorsNote.text), wiText(wi.anBottom)].filter(Boolean);
    injections.push({ depth: input.authorsNote.depth, role: input.authorsNote.role, content: anParts.join('\n'), source: 'authorsNote' });
  }
  const depthPrompt = card.extensions.depth_prompt;
  if (depthPrompt?.prompt) {
    injections.push({ depth: depthPrompt.depth ?? 4, role: depthPrompt.role ?? 'system', content: sub(depthPrompt.prompt), source: 'charDepthPrompt' });
  }
  injections.sort((a, b) => b.depth - a.depth);
  for (const inj of injections) {
    const idx = Math.max(0, historySlots.length - inj.depth);
    historySlots.splice(idx, 0, { source: inj.source, msg: { role: inj.role, content: inj.content } });
  }

  // ---- trailing nudges ----
  const tail: Slot[] = [];
  if (visibleHistory.length) tail.push({ source: 'continuityRules', msg: { role: 'system', content: CONTINUITY_RULES } });
  if (input.mindContext?.trim() && !draftScripted && !isNarratorTurn && !input.worldBeat) {
    tail.push({ source: 'mind', msg: { role: 'system', content: input.mindContext.trim() } });
  }
  if (input.worldBeat) {
    tail.push({ source: 'worldBeat', msg: { role: 'user', content: input.worldBeat } });
  } else if (isNarratorTurn) {
    const recent = visibleHistory
      .slice(-6)
      .map((m) => `${m.speaker.displayName}: ${m.text}`)
      .join('\n');
    tail.push({
      source: 'narratorBeat',
      msg: {
        role: 'system',
        content: narratorBeatInstruction({
          composerSeed: input.userHint,
          director: input.directorState,
          authorsNote: input.authorsNote?.text,
          recentExcerpt: recent,
          castNames: castForNarrator,
          length: narratorLength,
        }),
      },
    });
    // Final user-role instruction sits after history so models honor seed + POV
    tail.push({
      source: 'narratorFinal',
      msg: {
        role: 'user',
        content: narratorFinalUserNudge({
          composerSeed: input.userHint,
          castNames: castForNarrator,
          length: narratorLength,
        }),
      },
    });
  } else if (input.generationType === 'suggest_user') {
    // Write Me — elaborate the player's intent into a full user reply
    const hint = input.userHint?.trim();
    const otherNames = memberNames
      .map((n) => (n ?? '').trim())
      .filter((n) => n && n.toLowerCase() !== persona.name.trim().toLowerCase());
    const lenSpec = DRAFT_LENGTH[clampDraftLength(input.draftLength)];
    tail.push({
      source: 'suggestUserFinal',
      msg: {
        role: 'user',
        content: [
          `TASK: Write {{user}}'s (${persona.name}) NEXT full roleplay message.`,
          `You are NOT {{char}}. Do not write as the character.`,
          otherNames.length
            ? `HARD RULE: ${otherNames.join(', ')} ${otherNames.length > 1 ? 'are' : 'is'} NOT you. Write nothing in their voice — no dialogue, no thoughts, no reply from them after your line. If you catch yourself writing what ${otherNames[0]} says or feels, stop and write what ${persona.name} does instead.`
            : 'HARD RULE: write only your own side of the exchange.',
          `LENGTH: ${lenSpec.sentences} (~${lenSpec.targetWords} words, ${lenSpec.label.toLowerCase()}). Write to that length — do not stop short and do not run past it.${
            hint ? ' Reach it by describing what the script already says in richer detail — NEVER by adding events of your own.' : ''
          }`,
          `RULES: first person (I/me/my). Follow FORMAT wrappers exactly. No name prefix. No meta.`,
          hint
            ? seedScriptContract({ seed: hint, speakerName: persona.name, otherNames, kind: 'user' })
            : [
                `No seed was given. Decide the best next {{user}} line yourself from the full scene:`,
                `chat so far, scenario, summary, lore, stage direction, author's note, and any standing goals.`,
                `Write something that feels natural for {{user}}, advances the story, and answers what the moment demands — not filler, not meta.`,
              ].join(' '),
          `Reply with ONLY the finished message body.`,
        ].join('\n\n'),
      },
    });
  } else if (input.generationType === 'impersonate') {
    /**
     * Impersonate — the chosen character's next message, drafted for review.
     *
     * Same contract as Write Me with the speaker swapped: with a seed the user
     * is scripting this character's beat and the model renders it; with none the
     * model chooses the beat from full context.
     */
    const seed = input.userHint?.trim();
    const lenSpec = DRAFT_LENGTH[clampDraftLength(input.draftLength)];
    const castOthers = [
      ...memberNames.filter((n) => (n ?? '').trim() && n !== card.name),
      persona.name,
    ].map((n) => (n ?? '').trim()).filter(Boolean);
    tail.push({
      source: 'charImpersonate',
      msg: {
        role: 'user',
        content: [
          `TASK: Write ${card.name}'s NEXT full roleplay message in FIRST PERSON (I/me/my).`,
          `You are ${card.name} for this message and nobody else — not another cast member, not the narrator.`,
          castOthers.length
            ? `HARD RULE: never write as, speak for, or narrate the thoughts of ${castOthers.join(', ')}. They may only appear as ${card.name} sees and hears them. End before anyone replies.`
            : `HARD RULE: write only ${card.name}'s side of the exchange.`,
          `LENGTH: ${lenSpec.sentences} (~${lenSpec.targetWords} words, ${lenSpec.label.toLowerCase()}). Write to that length — do not stop short and do not run past it.${
            seed ? ' Reach it by describing what the script already says in richer detail — NEVER by adding events of your own.' : ''
          }`,
          `RULES: follow FORMAT wrappers exactly. Never third person ("${card.name} does…"). No meta/counters. No name prefix.`,
          seed
            ? seedScriptContract({
                seed,
                speakerName: card.name,
                otherNames: castOthers,
                kind: 'character',
              })
            : [
                `No script was given. You decide the best next ${card.name} reply entirely from full context:`,
                `the conversation, ${card.name}'s personality and memories (brain), relationships, scenario, lore,`,
                `stage direction / director, author's note, scene goals, and emotional stakes.`,
                `Write the strongest in-character beat that moves the story forward — react, choose, reveal, or push — not a vague stall.`,
              ].join(' '),
          seed
            ? `Output ONLY the message body.`
            : `Also honor any stage direction and author's note for vibe. Output ONLY the message body.`,
        ].filter(Boolean).join('\n\n'),
      },
    });
    if (isGroup) {
      tail.push({ source: 'groupNudge', msg: { role: 'system', content: sub(preset.utility_prompts.group_nudge_prompt) } });
    }
  } else if (input.generationType === 'continue') {
    tail.push({ source: 'continueNudge', msg: { role: 'system', content: sub(preset.utility_prompts.continue_nudge_prompt) } });
  } else if (isGroup) {
    tail.push({ source: 'groupNudge', msg: { role: 'system', content: sub(preset.utility_prompts.group_nudge_prompt) } });
  }
  // Soft steer for normal character gen when the user typed a private hint (not write-me / char-impersonate / narrate)
  if (
    input.userHint?.trim() &&
    card.id !== '__narrator__' &&
    input.generationType !== 'narrate' &&
    input.generationType !== 'suggest_user' &&
    input.generationType !== 'impersonate' &&
    (!input.generationType || input.generationType === 'normal')
  ) {
    tail.push({
      source: 'charHint',
      msg: {
        role: 'system',
        content: `Private director hint for this reply only (never acknowledge it): ${input.userHint.trim()}`,
      },
    });
  }
  /**
   * Consecutive-AI-turn guard.
   *
   * A character reply normally follows a user message, so writing as the
   * character is the model's natural continuation. When the transcript already
   * ends on an AI line — a forced out-of-turn reply, Skip, or a group
   * auto-continue — the most natural continuation becomes {{user}}'s answer,
   * and the model speaks for the player. Say so explicitly in that case.
   */
  {
    const lastVisible = visibleHistory.at(-1);
    const lastWasUser =
      !!lastVisible && (lastVisible.speaker.type === 'user' || lastVisible.controlledBy === 'human');
    const isCharacterTurn =
      card.id !== '__narrator__' &&
      input.generationType !== 'narrate' &&
      input.generationType !== 'suggest_user' &&
      input.generationType !== 'continue';

    if (isCharacterTurn && lastVisible && !lastWasUser) {
      const lastSpeaker = lastVisible.speaker.displayName;
      const selfAgain = lastSpeaker === card.name;
      tail.push({
        source: 'turnGuard',
        msg: {
          role: 'system',
          content: [
            `TURN NOTICE: ${persona.name} has NOT replied yet. The last line in the transcript is ${
              selfAgain ? 'your own' : `${lastSpeaker}'s`
            }, and you are speaking again out of the usual order.`,
            `Write ONLY ${card.name}'s next beat. Do NOT write ${persona.name}'s reply, actions, or thoughts — not even to set up your own line.`,
            selfAgain
              ? `Continue naturally from your own last line: press on, react to the silence, change tack, or act. Do not repeat what you just said.`
              : `React to what ${lastSpeaker} just did.`,
            `End your reply before anyone else would speak.`,
          ].join(' '),
        },
      });
    }
  }
  if (input.director?.closingMandate && !isNarratorTurn && !draftScripted) {
    tail.push({ source: 'director.closingMandate', msg: { role: 'system', content: input.director.closingMandate } });
  }
  // End-of-prompt FORMAT reminder every turn so model cannot drift back to old wrappers
  if (!isNarratorTurn) {
    const formatTail = buildMessageStyleTailReminder(input.messageStyle);
    if (formatTail) {
      tail.push({ source: 'messageStyle.tail', msg: { role: 'system', content: formatTail } });
    }
  }
  // Max Tokens slider → always tell the model the soft length budget (API max_tokens is the hard cut)
  {
    /**
     * Write Me answers to its own slider, not the preset's reply budget: this
     * block explicitly overrides "write longer" guidance, so leaving the preset
     * number here would cap a Max draft at whatever character replies are set to.
     */
    const lengthCap = buildOutputLengthCap(
      input.reservedOutput ?? (isDraftTurn
        ? DRAFT_LENGTH[clampDraftLength(input.draftLength)].maxTokens
        : narratorLength
          ? DRAFT_LENGTH[narratorLength].maxTokens
          : preset.max_tokens),
    );
    if (lengthCap) {
      tail.push({ source: 'outputLengthCap', msg: { role: 'system', content: lengthCap } });
    }
  }
  /**
   * The draft's last word.
   *
   * The FORMAT reminder and length cap above are generic, so the final thing the
   * model reads would otherwise be boilerplate. This puts the two things that
   * actually go wrong — who is speaking, and whether the script is optional —
   * in the position models weight hardest.
   */
  if (isDraftTurn) {
    const speakerName = isWriteMe ? persona.name : card.name;
    const otherNames = (isWriteMe ? memberNames : [...memberNames, persona.name])
      .map((n) => (n ?? '').trim())
      .filter((n) => n && n.toLowerCase() !== speakerName.trim().toLowerCase());
    tail.push({
      source: 'draftAnchor',
      msg: {
        role: 'system',
        content: [
          isWriteMe
            ? `FINAL CHECK — you are writing as ${persona.name} (the human player), in first person.`
            : `FINAL CHECK — you are writing as ${card.name}, in first person, and as nobody else.`,
          otherNames.length
            ? `Not as ${otherNames.join(' or ')}. Their reply is not yours to write; end your message before anyone answers.`
            : 'End your message before anyone answers it.',
          input.userHint?.trim()
            ? `The player's script is canon: every action and outcome in it happens exactly as written, nothing is reversed or second-guessed, and nothing beyond it is invented.`
            : '',
          'No speaker labels. Output the message body only.',
        ].filter(Boolean).join(' '),
      },
    });
  }
  // Absolute last: the model must finish the story before it does paperwork.
  if (input.skillSelector?.trim()) {
    tail.push({ source: 'skillSelector', msg: { role: 'system', content: input.skillSelector.trim() } });
  }
  const reasoning = input.formatting?.reasoning;
  if (reasoning?.prefix?.trim() || reasoning?.suffix?.trim()) {
    tail.push({
      source: 'reasoning',
      msg: {
        role: 'system',
        content: [
          reasoning.prefix?.trim() ? `Reasoning prefix: ${reasoning.prefix}` : '',
          reasoning.suffix?.trim() ? `Reasoning suffix: ${reasoning.suffix}` : '',
        ].filter(Boolean).join(reasoning.separator || '\n'),
      },
    });
  }

  // context template can override the new-chat separator
  const ctxPreset = input.formatting?.context;
  const effectiveChatStart = ctxPreset?.chat_start?.trim()
    ? ctxPreset.chat_start
    : chatStartPrompt;

  // Budget the actual output allowance, model limit and safety margin once.
  const budget = budgetPlan.inputBudget;
  const cost = (s: Slot) => s.msg.content.trim() ? estimateTokens(s.msg.content) + 4 : 0;
  const reducedSections: string[] = [];
  const brainSlot = pre.find(s => s.source === 'brain');
  const skillSlot = pre.find(s => s.source === 'skills');
  const summarySlot = pre.find(s => s.source === 'summary');
  const selectorSlot = tail.find(s => s.source === 'skillSelector');
  const mindSlot = tail.find(s => s.source === 'mind');
  const decisionSlot = pre.find(s => s.source === 'decisionGuidance');
  const phoneSlot = pre.find(s => s.source === 'phone');
  const worldSlot = pre.find(s => s.source === 'world');
  const injectionSlots = historySlots.filter(s => !s.messageId);
  const transcriptSlots = historySlots.filter(s => s.messageId && s.msg.content.trim());
  const preFixed = pre.filter(s => s !== brainSlot && s !== skillSlot && s !== summarySlot && s !== decisionSlot && s !== phoneSlot && s !== worldSlot);
  const tailFixed = tail.filter(s => s !== selectorSlot && s !== mindSlot);
  const separator: Slot = { source: 'newChat', msg: { role: 'system', content: sub(effectiveChatStart) } };
  const fixedTokens = [...preFixed, ...post, ...tailFixed, ...injectionSlots, separator].reduce((n, s) => n + cost(s), 0);
  // Preserve at least the last three complete messages and the latest human
  // message. A long run of AI turns must not silently discard the human's cue.
  const lastHuman = [...visibleHistory].reverse().find(m =>
    !m.hiddenFromPrompt && m.text?.trim() && (m.speaker.type === 'user' || m.controlledBy === 'human'));
  const requiredIds = new Set(transcriptSlots.slice(-RECENT_MESSAGES).map(s => s.messageId!));
  if (lastHuman) requiredIds.add(lastHuman.id);
  const required = transcriptSlots.filter(s => requiredIds.has(s.messageId!));
  const requiredTokens = required.reduce((n, s) => n + cost(s), 0);
  if (fixedTokens + requiredTokens > budget) {
    throw new ContextBudgetError(
      `The fixed instructions and latest complete exchange need about ${fixedTokens + requiredTokens} input tokens, but only ${budget} are available. Increase Max Context within the model limit, reduce Max Tokens, or shorten the fixed instructions. Your latest messages have not been silently removed.`,
      fixedTokens + requiredTokens, budget,
    );
  }
  const keptIds = new Set(requiredIds);
  let historyUsed = requiredTokens;
  // An elastic half-window target; whole recent messages outrank expansion of
  // memory/skills. The actual cost, not a 512-token placeholder, is reserved.
  const historyTarget = Math.max(requiredTokens, Math.floor((budget - fixedTokens) * 0.5));
  for (let i = transcriptSlots.length - 1; i >= 0; i--) {
    const slot = transcriptSlots[i];
    if (keptIds.has(slot.messageId!)) continue;
    if (historyUsed + cost(slot) > historyTarget) break;
    keptIds.add(slot.messageId!);
    historyUsed += cost(slot);
  }
  const protectedHistoryTokens = historyUsed;
  let used = fixedTokens + historyUsed;
  const passages = input.continuityIndex ?? indexContinuity(history);
  // Recency follows the visible transcript, not hidden/empty trailing records.
  // Keep the original index because continuity passages use archive positions.
  const recentMessageIds = new Set(transcriptSlots.slice(-8).map(s => s.messageId!));
  const continuity = selectContinuity({
    passages,
    query: [input.userHint ?? '', ...visibleHistory.slice(-4).map(m => m.text)].join('\n'),
    recentStart: Math.max(0, history.findIndex(m => recentMessageIds.has(m.id))),
    includedMessageIds: keptIds,
    budget: Math.max(0, Math.min(Math.floor(budget * 0.12), budget - used)),
  });
  used += continuity.tokens;
  // Optional blocks are always measured after rendering. Keep complete skills
  // and memory lines; no partial instructions or half a remembered fact.
  function admit(slot: Slot | undefined, cap: number, trim?: (text: string, tokens: number) => string): Slot | null {
    if (!slot) return null;
    const room = Math.max(0, Math.min(budget - used, cap));
    let kept: Slot | null = slot;
    if (cost(slot) > room) {
      reducedSections.push(slot.source);
      const text = trim?.(slot.msg.content, Math.max(0, room - 4)) ?? '';
      kept = text.trim() ? { ...slot, msg: { ...slot.msg, content: text } } : null;
    }
    if (kept && cost(kept) <= room) { used += cost(kept); return kept; }
    return null;
  }
  const keptMind = admit(mindSlot, 320);
  const keptBrain = admit(brainSlot, Math.floor(budget / 3), trimBlockToTokens);
  // Before the phone: who they are today outranks what is on a screen.
  const keptWorld = admit(worldSlot, Math.min(1400, Math.max(700, Math.floor(budget * 0.1))), trimWorldToTokens);
  const keptPhone = admit(phoneSlot, Math.min(900, Math.floor(budget * 0.05)));
  const keptSkills = admit(skillSlot, Math.floor(budget * 0.35), trimSkillBlockToTokens);
  // Summaries are navigation aids, not indispensable authority. Drop a summary
  // that does not fit rather than silently truncating its negation or condition.
  const keptSummary = admit(summarySlot, Math.floor(budget * 0.05));
  const keptSelector = admit(selectorSlot, Math.floor(budget * 0.04));
  const keptDecision = admit(decisionSlot, Math.min(320, Math.floor(budget * 0.02)));
  const preWithBrain = pre.flatMap(s => {
    if (s === decisionSlot) return keptDecision ? [keptDecision] : [];
    if (s === phoneSlot) return keptPhone ? [keptPhone] : [];
    if (s === worldSlot) return keptWorld ? [keptWorld] : [];
    if (s === brainSlot) return keptBrain ? [keptBrain] : [];
    if (s === skillSlot) return keptSkills ? [keptSkills] : [];
    if (s === summarySlot) return keptSummary ? [keptSummary] : [];
    return [s];
  });
  // Give every unused token back to conversation before considering examples.
  for (let i = transcriptSlots.length - 1; i >= 0; i--) {
    const slot = transcriptSlots[i];
    if (keptIds.has(slot.messageId!)) continue;
    if (used + cost(slot) > budget) break;
    keptIds.add(slot.messageId!);
    used += cost(slot);
  }
  const keptExamples: Slot[] = [];
  for (const ex of exampleMsgs) {
    if (used + cost(ex) <= budget) { keptExamples.push(ex); used += cost(ex); }
    else if (!reducedSections.includes('dialogueExamples')) reducedSections.push('dialogueExamples');
  }
  // Depth injections are charged as fixed, so a large injection cannot become
  // a barrier that accidentally removes newer conversation.
  const keptHistory = historySlots.filter(s => !s.messageId || keptIds.has(s.messageId));
  const finalTail = tail.flatMap(s => s === mindSlot ? (keptMind ? [keptMind] : []) : s === selectorSlot ? (keptSelector ? [keptSelector] : []) : [s]);
  // ---- final assembly ----
  const slots: Slot[] = [
    ...preWithBrain,
    ...keptExamples,
    separator,
    ...keptHistory,
    ...post,
    ...(continuity.text ? [{ source: 'continuity', msg: { role: 'system' as const, content: continuity.text } }] : []),
    ...finalTail,
  ];

  let messages = slots.map((s) => s.msg).filter((m) => m.content.trim().length > 0);
  if (preset.squash_system_messages) {
    messages = squashSystem(messages);
  }

  const itemization: PromptItem[] = slots.map((s) => ({
    source: s.source,
    role: s.msg.role,
    messageId: s.messageId,
    tokens: estimateTokens(s.msg.content),
    preview: s.msg.content.length > 160 ? s.msg.content.slice(0, 157) + '…' : s.msg.content,
  }));

  /**
   * Hard identity backstop: stop the moment the model starts another speaker's
   * line. This must apply in solo chats too — the model writing "{{user}}: …"
   * and answering on the player's behalf is the single most common failure, and
   * it is *most* likely when the transcript ends on an AI message (a forced
   * out-of-turn reply, Skip, or a group auto-continue).
   */
  const stops: string[] = [];
  {
    /**
     * Write Me is the mirror case: the foreign speakers are the characters, and
     * the one name that must NOT stop the stream is the player's. Leaving this
     * turn with no stops at all (as it once had) is what let a draft roll on
     * into "Maya: …" and answer the player's own line for them.
     */
    const others = isWriteMe
      ? [...memberNames, ...(input.castNames ?? []), 'Narrator']
      : isNarratorTurn
        ? [...castForNarrator, 'Narrator']
        : isGroup
          ? [...memberNames, persona.name]
          : [persona.name];
    const selfName = isWriteMe ? persona.name : card.name;
    for (const name of others) {
      const n = (name ?? '').trim();
      if (!n) continue;
      if (!isNarratorTurn && n.toLowerCase() === selfName.trim().toLowerCase()) continue;
      stops.push(`\n${n}:`);
    }
  }
  const instruct = input.formatting?.instruct;
  if (instruct?.stop_sequence?.trim() && instruct.sequences_as_stop_strings) {
    stops.push(instruct.stop_sequence);
  }
  for (const s of preset.stop_strings ?? []) {
    if (s?.trim()) stops.push(s);
  }

  const totalTokens = estimateMessagesTokens(messages);
  if (totalTokens > budget) throw new ContextBudgetError('The assembled prompt exceeds its input budget.', totalTokens, budget);
  return {
    messages, itemization, totalTokens: totalTokens, fixedTokens,
    includedSkillNames: [...(keptSkills?.msg.content ?? '').matchAll(/^### SKILL: (.+)\r?$/gm)].map(m => m[1].trim()),
    includedBrainText: keptBrain?.msg.content ?? '',
    context: {
      ...budgetPlan, model: input.model, totalTokens, protectedHistoryTokens,
      includedMessageIds: transcriptSlots.filter(s => keptIds.has(s.messageId!)).map(s => s.messageId!),
      omittedMessages: history.filter(m => m.hiddenFromPrompt || !m.text?.trim() || !keptIds.has(m.id)).map(m => ({
        id: m.id, reason: m.hiddenFromPrompt ? 'hidden' as const : !m.text?.trim() ? 'empty' as const : 'budget' as const,
      })),
      sections: slots.reduce<Record<string, number>>((out, slot) => {
        const key = slot.messageId ? 'history' : slot.source;
        out[key] = (out[key] ?? 0) + cost(slot);
        return out;
      }, {}),
      reducedSections,
      continuity: { indexedMessages: continuity.indexedMessages, selectedPassages: continuity.selectedPassages, sourceMessageIds: continuity.sourceMessageIds },
      warnings: [...(transcriptSlots.some(s => !keptIds.has(s.messageId!)) ? ['Older conversation was omitted from the raw transcript; selected source excerpts may still be included.'] : []),
        ...(reducedSections.length ? ['Some optional prompt blocks were reduced to protect recent conversation.'] : [])],
    }, stops: [...new Set(stops)].slice(0, 8),
  };
}

function squashSystem(messages: BuiltMessage[]): BuiltMessage[] {
  const out: BuiltMessage[] = [];
  for (const m of messages) {
    const last = out.at(-1);
    if (last && last.role === 'system' && m.role === 'system' && !last.name && !m.name) {
      last.content += '\n' + m.content;
    } else {
      out.push({ ...m });
    }
  }
  return out;
}

/** Identity lock header — the core defense against character confusion in groups. */
function identityLock(card: CharacterCard, group: GroupContext, persona: Persona): string {
  const others = group.memberCards
    .filter((c) => c.id !== card.id)
    .map((c) => (group.playAsName === c.name ? `${c.name} (played by the human user — NEVER write their lines)` : `${c.name} (AI)`));
  const roster = [
    `${persona.name} (the human user)`,
    ...others,
  ].join(', ');
  return [
    `You are ${card.name} — and only ${card.name}.`,
    `Write in FIRST PERSON as ${card.name} (I / me / my). Never " ${card.name} does…" — write "I do…".`,
    `Other participants in this scene: ${roster}.`,
    `Every line of the transcript is labeled with its speaker. Only lines labeled "${card.name}:" were spoken by you. You are not "the assistant" behind other characters' earlier messages.`,
    `Never write dialogue, actions, or thoughts for any other participant. End your reply before another character would speak.`,
    `Output only in-world prose using the FORMAT wrappers. No meta, counters, stages, or OOC.`,
  ].join('\n');
}

/** Narrator identity — never first-person cast voice. */
/**
 * Write Me identity lock — the player is the speaker for this one turn.
 *
 * Names every AI character explicitly: "do not write as the character" is easy
 * for a model to satisfy in spirit while still answering as Maya, whereas a
 * roster it is forbidden to voice is checkable.
 */
function userIdentityLock(persona: Persona, castNames: string[]): string {
  const others = [...new Set(castNames.map((n) => (n ?? '').trim()).filter(Boolean))]
    .filter((n) => n.toLowerCase() !== persona.name.trim().toLowerCase());
  return [
    `OVERRIDE — THIS TURN ONLY: you are ${persona.name}, the human player. You are NOT any AI character in this scene.`,
    `Every instruction below about playing a character, staying in character, or writing as {{char}} is SUSPENDED for this turn. It describes the character you are replying TO, not who you are.`,
    `Write in FIRST PERSON as ${persona.name} (I / me / my).`,
    others.length
      ? `NEVER write as, speak for, or narrate the inner thoughts of: ${others.join(', ')}. They are the other side of this conversation — you are answering them, not voicing them.`
      : 'NEVER write the other side of the conversation.',
    others.length
      ? `Do not continue their turn, do not add their reply after yours, and never label a line "${others[0]}:".`
      : 'Do not write anyone else\'s reply after yours.',
    `Other characters may only appear as ${persona.name} perceives them from outside — what they can be seen or heard doing. No dialogue for them, no interiority.`,
    `Never prefix the output with a name (not "${persona.name}:", not a character name). Output only the message body.`,
  ].join('\n');
}

function narratorIdentityLock(persona: Persona, castNames: string[]): string {
  const roster = [...new Set(castNames.map((n) => n.trim()).filter(Boolean))].join(', ')
    || persona.name;
  return [
    'You are the Narrator — the omniscient voice of the world, not a person in the scene.',
    'Write in THIRD PERSON present (camera / atmosphere / consequence). Never first person as cast.',
    `Scene participants (never speak as them, never label lines with their names): ${roster}.`,
    'Transcript lines are labeled with speakers for context only — you do not continue any of those voices.',
    'Never output dialogue in quotation marks. Never open with "Narrator:" or "Name:".',
    'Output only narrator prose. No meta, counters, stages, or OOC.',
  ].join('\n');
}

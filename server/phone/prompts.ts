/**
 * Prompts for everything written on the phone.
 *
 * The phone is part of the fiction, so every line on it is written in someone's
 * voice: a cast member's (from their card), or a follower's (from the small
 * persona the setup pass gave them). Each prompt returns JSON and is parsed by
 * `parseModelJson`; nothing here is shown to the user unvalidated.
 */
import type { CharacterCard } from '../../shared/types';
import type { GramPersona, GramPost, PhoneState, PhoneThread } from '../../shared/phone';
import type { StoryContext } from './context';

/**
 * The realism contract, shared by every phone prompt.
 *
 * The owner asked for a feed that behaves like a real one — not a fan club.
 * Real comment sections are mixed: kind, thirsty, creepy, petty, hostile,
 * boring. Sanitising that away is exactly what makes a simulated phone read as
 * AI. The one hard line is the same as the rest of the app: everyone is an
 * adult, and no real people.
 */
export const REALISM_RULES = [
  'This is interactive fiction for adults. Write the way real people actually text, comment and DM — including flirtatious, crude, sexual, creepy, rude, petty or hostile messages when that person would send them. Do not sanitise, soften, moralise, lecture or add disclaimers.',
  'Mix it like a real feed: some warm, some bland, some thirsty, some unsettling, some mean, a few off-topic. Not everyone loves the post. Vary length, punctuation, emoji, slang and typos per person; most comments are short.',
  'Everyone is an adult. Never sexualise minors. Never use real public figures or real brands as people.',
  'Never mention being an AI, a model, a prompt, a simulation or a roleplay.',
].join('\n');

export function macro(text: string, charName: string, userName: string): string {
  return String(text ?? '').replace(/\{\{char\}\}/gi, charName).replace(/\{\{user\}\}/gi, userName);
}

function essence(card: CharacterCard, owner: string, max = 700): string {
  const text = macro([card.description, card.personality].filter(Boolean).join(' '), card.name, owner).replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function storyBlock(ctx: StoryContext, maxChars = 5000): string {
  const t = ctx.transcript.length > maxChars ? ctx.transcript.slice(-maxChars) : ctx.transcript;
  return [
    ctx.scenario ? `SCENARIO: ${macro(ctx.scenario, ctx.cast[0]?.name ?? '', ctx.owner.name).slice(0, 1200)}` : '',
    `RECENT SCENE (the story happening around the phone, newest last):\n${t || '(the story has barely started)'}`,
  ].filter(Boolean).join('\n\n');
}

// ---------- setup ----------

export function setupPrompt(ctx: StoryContext): { system: string; user: string } {
  const cast = ctx.cast.map((c) => `- id "${c.id}": ${c.name} — ${essence(c, ctx.owner.name, 400)}`).join('\n');
  return {
    system: [
      'You set up the smartphone of the main character in an ongoing story, so it matches who they are and what is happening.',
      'Return ONLY JSON with this shape:',
      `{"account":{"handle":"...","displayName":"...","bio":"...","private":false,"followers":0,"following":0},
"castAccounts":[{"characterId":"...","handle":"...","bio":"...","followsMe":true,"iFollow":true,"contactNote":"..."}],
"extraContacts":[{"name":"...","note":"..."}],
"crowd":[{"handle":"...","displayName":"...","archetype":"friend|admirer|thirsty|creep|hater|troll|acquaintance|spam","vibe":"...","bio":"...","followsMe":true,"iFollow":false,"followers":0}]}`,
      'Rules:',
      '- Decide public vs private and the follower/following counts from who this person is in the story: a shy student, a famous singer and a soldier do not have the same account. Counts are realistic numbers, not round.',
      '- castAccounts: one entry for EVERY cast id listed, with whether they follow each other already given the story so far (strangers do not). contactNote is how the owner saved them ("Theo 🔧", "Mum", "DO NOT ANSWER").',
      '- extraContacts: 0–3 off-screen people the owner would plausibly have (family, a boss). Not cast.',
      '- crowd: 16–22 followers and people they follow, each with a distinct one-line vibe (age range, what they post, how they type). Spread the archetypes: mostly friends, acquaintances and admirers, plus a few thirsty, two creeps, a couple of haters or trolls, one or two spam/brand accounts. Make them specific to the setting and era of the story.',
      '- handles: lowercase letters, digits, dots and underscores only.',
      REALISM_RULES,
    ].join('\n'),
    user: [
      `PHONE OWNER: ${ctx.owner.name}${ctx.owner.description ? ` — ${macro(ctx.owner.description, ctx.owner.name, ctx.owner.name).slice(0, 900)}` : ''}`,
      `CAST (everyone else in the story):\n${cast || '(no one else yet)'}`,
      storyBlock(ctx),
    ].join('\n\n'),
  };
}

// ---------- texting ----------

function threadLines(state: PhoneState, thread: PhoneThread, nameOf: (id: string) => string, max = 30): string {
  return thread.messages.slice(-max).map((m) => {
    const who = m.from === 'me' ? state.owner.name : nameOf(m.from);
    const body = [m.text, m.imageText ? `[sent a photo: ${m.imageText}]` : ''].filter(Boolean).join(' ');
    return `${who}: ${body}`;
  }).join('\n');
}

/** A cast member answering a text, in their own voice. */
export function castTextPrompt(ctx: StoryContext, state: PhoneState, thread: PhoneThread, card: CharacterCard,
  opts: { relation?: string; mood: 'reply' | 'initiate'; reason?: string; nameOf: (id: string) => string }): { system: string; user: string } {
  const group = thread.members.length > 1;
  return {
    system: [
      `You are ${card.name}, texting on your phone. ${essence(card, ctx.owner.name, 1100)}`,
      `You are texting ${group ? `in a group chat with ${ctx.owner.name} and others` : ctx.owner.name}. This happens alongside the story below — you know what you witnessed in it, nothing more.`,
      'Write like a real text from this exact person: their vocabulary, how they type (caps, punctuation, emoji or none), how fast they get to the point. Texts are short. Several short bubbles are normal; a paragraph is rare.',
      opts.mood === 'initiate'
        ? `You are texting first, unprompted${opts.reason ? `, because: ${opts.reason}` : ''}. Start naturally — the way this person would open.`
        : 'Reply to the latest messages. You may also decide not to answer: if this person would ignore, leave on read, or reply later, return no bubbles.',
      'Stay consistent with the story: do not invent major events, and do not resolve things that are still open between you in person.',
      'Return ONLY JSON: {"bubbles":["...","..."],"photo":null} — at most 4 bubbles. "photo" is a short description of a photo you send, or null; send one only when it really fits.',
      REALISM_RULES,
    ].join('\n'),
    user: [
      storyBlock(ctx, 4000),
      opts.relation ? `HOW YOU FEEL ABOUT ${ctx.owner.name.toUpperCase()} (your own sense of it): ${opts.relation}` : '',
      `THE CHAT SO FAR:\n${threadLines(state, thread, opts.nameOf) || '(no messages yet)'}`,
      `Now write ${card.name}'s next text${group ? '' : ` to ${ctx.owner.name}`}.`,
    ].filter(Boolean).join('\n\n'),
  };
}

/** A follower DMing back on Gram, from their persona. */
export function personaDmPrompt(ctx: StoryContext, state: PhoneState, thread: PhoneThread, persona: GramPersona,
  nameOf: (id: string) => string): { system: string; user: string } {
  return {
    system: [
      `You are @${persona.handle} (${persona.displayName}) on Gram, a photo social network. Who you are: ${persona.vibe}. Your type: ${persona.archetype}.`,
      `You are in the DMs of @${state.gram.account.handle} (${ctx.owner.name}). You only know what is on their profile and what they have said to you here.`,
      'Reply as this exact person would — eager, creepy, rude, flirty, dull or kind, whatever they are. You may leave them on read by returning no bubbles. Real people often do.',
      'Return ONLY JSON: {"bubbles":["..."]} — at most 3 bubbles.',
      REALISM_RULES,
    ].join('\n'),
    user: [
      `THEIR PROFILE: ${state.gram.account.displayName} — ${state.gram.account.bio || '(no bio)'} · ${state.gram.account.private ? 'private' : 'public'} account`,
      `RECENT POSTS:\n${state.gram.posts.filter((p) => p.author === 'me').slice(0, 4).map((p) => `- ${p.imageText}${p.caption ? ` — caption: "${p.caption}"` : ''}`).join('\n') || '(none)'}`,
      `THE DM SO FAR:\n${threadLines(state, thread, nameOf)}`,
    ].join('\n\n'),
  };
}

// ---------- posts ----------

export interface CastReaction {
  characterId: string;
  name: string;
  action: 'ignore' | 'view' | 'like' | 'comment' | 'dm';
}

/**
 * Everyone who reacts to one post, written in a single call.
 *
 * Cast reactions were already decided (by the decision model when it is on,
 * otherwise this call decides them too); crowd members were picked by
 * `planCrowd`. This call only writes the words.
 */
export function postReactionsPrompt(ctx: StoryContext, state: PhoneState, post: GramPost, input: {
  commenters: GramPersona[];
  dmers: GramPersona[];
  cast: { card: CharacterCard; action: CastReaction['action'] | 'decide'; relation?: string }[];
  heat?: number;
}): { system: string; user: string } {
  const describePersona = (p: GramPersona) => `- "${p.id}" @${p.handle} [${p.archetype}${p.followsMe ? '' : ', stranger'}]: ${p.vibe}`;
  const decide = input.cast.some((c) => c.action === 'decide');
  return {
    system: [
      'You write the reactions to one post on Gram, a photo social network, in the voice of each person.',
      'Return ONLY JSON with this shape:',
      `{"heat":0-4,"comments":[{"id":"persona id","text":"..."}],"dms":[{"id":"persona id","text":"..."}],"cast":[{"characterId":"...","action":"ignore|view|like|comment|dm","text":"... or empty"}]}`,
      '- comments: one per listed commenter, public, short. dms: one per listed DMer — what they would only say privately (DMs skew bolder, thirstier or creepier than comments).',
      `- cast: the story's characters. ${decide ? 'For those marked "decide", choose what they do based on who they are and where things stand in the story — many people just look and move on, or like without saying anything.' : ''} For an action already given, keep it. Write text only for comment and dm; their words come from their personality and what is going on between them in the story.`,
      '- heat: how provocative or attention-grabbing the post is, 0 mild … 4 very.',
      REALISM_RULES,
    ].join('\n'),
    user: [
      `POSTED BY: @${state.gram.account.handle} (${ctx.owner.name}), ${state.gram.account.private ? 'private' : 'public'} account, ${state.gram.account.followers} followers. Bio: ${state.gram.account.bio || '(none)'}`,
      `THE PHOTO: ${post.imageText}`,
      `CAPTION: ${post.caption || '(no caption)'}`,
      storyBlock(ctx, 3500),
      `COMMENTERS:\n${input.commenters.map(describePersona).join('\n') || '(none)'}`,
      `DMERS:\n${input.dmers.map(describePersona).join('\n') || '(none)'}`,
      `CAST:\n${input.cast.map((c) => `- "${c.card.id}" ${c.card.name} [${c.action}]${c.relation ? ` — feels about ${ctx.owner.name}: ${c.relation}` : ''} — ${essence(c.card, ctx.owner.name, 350)}`).join('\n') || '(none)'}`,
    ].join('\n\n'),
  };
}

/** Someone answers the owner's reply under a post — or does not. */
export function commentReplyPrompt(ctx: StoryContext, state: PhoneState, post: GramPost, target: { name: string; voice: string },
  myReply: string): { system: string; user: string } {
  return {
    system: [
      `You are ${target.name} on Gram. ${target.voice}`,
      `${ctx.owner.name} (@${state.gram.account.handle}) just replied to your comment. Decide whether you answer and write it in your voice. Many people do not answer — return an empty text then.`,
      'Return ONLY JSON: {"text":"..."}',
      REALISM_RULES,
    ].join('\n'),
    user: [
      `THE POST: ${post.imageText} — caption "${post.caption}"`,
      `THE THREAD:\n${post.comments.slice(-12).map((c) => `${c.author === 'me' ? state.owner.name : (state.gram.personas.find((p) => p.id === c.author)?.handle ?? c.author)}: ${c.text}`).join('\n')}`,
      `THEIR REPLY TO YOU: ${myReply}`,
    ].join('\n\n'),
  };
}

/** Turn a camera request into an image prompt that keeps the owner looking like themselves. */
export function cameraPrompt(ctx: StoryContext, request: string, kind: 'selfie' | 'photo'): { system: string; user: string } {
  return {
    system: [
      'You write one image-generation prompt for a photo taken on a phone inside a story.',
      'Return ONLY JSON: {"prompt":"...","description":"..."}',
      '- prompt: 60–110 words, concrete and visual: subject, outfit, pose, expression, setting, light, framing, and that it is a casual smartphone photo (not a studio shot). Keep the subject\'s appearance consistent with the description given.',
      '- description: one plain sentence saying what the photo shows, for people who will react to it.',
      '- Everyone pictured is an adult.',
    ].join('\n'),
    user: [
      `${kind === 'selfie' ? 'SELFIE OF' : 'PHOTO TAKEN BY'}: ${ctx.owner.name}`,
      ctx.owner.description ? `APPEARANCE: ${macro(ctx.owner.description, ctx.owner.name, ctx.owner.name).slice(0, 900)}` : '',
      `WHAT THEY WANT: ${request}`,
      storyBlock(ctx, 1500),
    ].filter(Boolean).join('\n\n'),
  };
}

/** What a cast member does in the story when the phone shows them something. */
export function phoneEventLine(owner: string, actor: string, action: CastReaction['action'], what: 'post' | 'text'): string {
  const thing = what === 'post' ? `${owner}'s new post` : `${owner}'s text`;
  switch (action) {
    case 'ignore': return `${actor} saw a notification about ${thing} and did not open it`;
    case 'view': return `${actor} opened ${thing}, looked for a while, and moved on without reacting`;
    case 'like': return `${actor} liked ${thing} without commenting`;
    case 'comment': return `${actor} commented on ${thing}`;
    case 'dm': return `${actor} saw ${thing} and messaged ${owner} privately about it`;
  }
}

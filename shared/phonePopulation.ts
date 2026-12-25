/** Persistent virtual people: identity is a function of the saved population seed
 * and index, never a freshly invented account on each page. Millions of followers
 * need not become a million-entry JSON array or a million model calls.
 */
import { GRAM_ARCHETYPES, seededRandom, type GramPersona, type PhoneState } from './phone';

const FIRST = ['Avery', 'Kai', 'Mira', 'Rowan', 'Elliot', 'Nadia', 'Riley', 'Leah', 'Omar', 'Cleo', 'Theo', 'Zara', 'Jules', 'Noah', 'Inez', 'Remy'];
const LAST = ['Reed', 'Vale', 'Park', 'Lane', 'Santos', 'Gray', 'Morgan', 'Rivera', 'Wren', 'Flores', 'Quinn', 'Bell', 'Hart', 'Chen', 'Roy', 'Stone'];
const INTERESTS = ['music', 'street photography', 'food', 'books', 'nightlife', 'art', 'fitness', 'fashion', 'films', 'travel', 'animals', 'gardening'];
const VOICES = ['brief, lowercase and dry', 'long messages with very little punctuation', 'enthusiastic with a few emoji', 'blunt and impatient', 'careful complete sentences', 'sarcastic, with occasional typos'];

export function populationPersona(state: PhoneState, who: string): GramPersona | undefined {
  const saved = state.gram.personas.find(p => p.id === who);
  if (saved) return saved;
  const match = /^v-([fg])-(\d+)$/.exec(who);
  const pop = state.population;
  if (!pop || !match) return undefined;
  const index = Number(match[2]);
  const follows = match[1] === 'f';
  if (!Number.isSafeInteger(index) || index < 0 || index >= (follows ? pop.followers : pop.following)) return undefined;
  const rand = seededRandom(`${pop.seed}:${who}`);
  const pick = <T,>(values: T[]) => values[Math.floor(rand() * values.length)];
  const first = pick(FIRST), last = pick(LAST), interest = pick(INTERESTS), voice = pick(VOICES);
  const archetype = pick(GRAM_ARCHETYPES);
  const age = 21 + Math.floor(rand() * 43);
  return { id: who, handle: `${first.toLowerCase()}.${last.toLowerCase()}.${match[1]}${index}`, displayName: `${first} ${last}`,
    archetype, vibe: `${age}-year-old adult interested in ${interest}; ${voice}. ${pop.setting}. ${archetype === 'friend' ? 'Knows the owner socially.' : 'Knows only the profile and public posts.'}`,
    bio: `${interest} · ${pick(INTERESTS)}`, followsMe: follows, iFollow: !follows,
    hue: Math.floor(rand() * 360), followers: Math.round(20 + rand() * 2800) };
}

export function materializePersona(state: PhoneState, who: string): GramPersona | undefined {
  const p = populationPersona(state, who);
  if (p && !state.gram.personas.some(x => x.id === who)) state.gram.personas.push(p);
  return p;
}

export function ensurePopulation(state: PhoneState, setting: string): void {
  if (state.population) return;
  state.population = { seed: state.instanceId ?? `${state.chatId}:${state.createdAt}`, setting: setting.replace(/\s+/g, ' ').slice(0, 320),
    followers: Math.max(0, state.gram.account.followers - state.gram.personas.filter(p => p.followsMe).length),
    following: Math.max(0, state.gram.account.following - state.gram.personas.filter(p => p.iFollow).length) };
}

export function peoplePage(state: PhoneState, list: 'followers' | 'following', offset = 0, limit = 40): { people: GramPersona[]; next: number | null; total: number } {
  const includes = (p: GramPersona) => !p.blocked && (list === 'followers' ? p.followsMe : p.iFollow);
  const saved = state.gram.personas.filter(p => includes(p) && !/^v-[fg]-/.test(p.id))
    .sort((a, b) => Number(!!b.characterId) - Number(!!a.characterId));
  // A person originally from the other population may now be followed back.
  saved.push(...state.gram.personas.filter(p => includes(p) && p.id.startsWith(list === 'followers' ? 'v-g-' : 'v-f-')));
  const prefix = list === 'followers' ? 'v-f-' : 'v-g-';
  const n = state.population?.[list] ?? 0;
  const excluded = new Set(state.gram.personas.filter(p => p.id.startsWith(prefix) && !includes(p)).map(p => Number(p.id.slice(4))));
  const total = saved.length + n - excluded.size;
  const start = Math.max(0, Math.floor(offset)), take = Math.max(1, Math.min(80, Math.floor(limit)));
  const result = saved.slice(start, start + take);
  // Jump over omitted indices; work is bounded by materialized exceptions, not
  // the account's headline audience size.
  let virtual = Math.max(0, start - saved.length);
  for (const x of [...excluded].sort((a, b) => a - b)) if (x <= virtual) virtual++;
  while (result.length < take && virtual < n) {
    if (!excluded.has(virtual)) { const p = populationPersona(state, prefix + virtual); if (p) result.push(p); }
    virtual++;
  }
  return { people: result, next: start + result.length < total ? start + result.length : null, total };
}

export function samplePopulation(state: PhoneState, rand: () => number, count = 24): GramPersona[] {
  const pop = state.population;
  if (!pop) return [];
  const ids = new Set<string>();
  for (let i = 0; i < count * 3 && ids.size < count; i++) {
    const followers = state.gram.account.private || rand() < .85;
    const n = followers ? pop.followers : pop.following;
    if (n) ids.add(`v-${followers ? 'f' : 'g'}-${Math.floor(rand() * n)}`);
  }
  return [...ids].map(id => populationPersona(state, id)!).filter(p => p && !p.blocked && (p.followsMe || !state.gram.account.private));
}

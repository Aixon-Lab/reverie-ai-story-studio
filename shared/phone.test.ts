import { describe, expect, it } from 'vitest';
import {
  archetypeWeights, arrivalTimes, canSee, composePhoneContext, emptyPhone, photoLine, idsForCharacter, planCrowd,
  sanitizeHandle, seededRandom, trimPhone, type GramPersona, type PhoneState,
} from './phone';

const now = 1_800_000_000_000;
function persona(id: string, archetype: GramPersona['archetype'], extra: Partial<GramPersona> = {}): GramPersona {
  return { id, handle: id, displayName: id, archetype, vibe: '', bio: '', followsMe: true, iFollow: false, hue: 0, followers: 10, ...extra };
}
function phone(): PhoneState {
  const s = emptyPhone('chat', { name: 'Iris', appearance: '' }, now);
  s.contacts = [{ id: 'c-theo', name: 'Theo', characterId: 'theo' }, { id: 'c-odile', name: 'Odile', characterId: 'odile' }];
  s.gram.account = { handle: 'iris', displayName: 'Iris', bio: '', private: false, followers: 300, following: 120 };
  s.gram.personas = [
    persona('p-theo', 'friend', { characterId: 'theo' }),
    persona('p-odile', 'friend', { characterId: 'odile', followsMe: false }),
    ...['friend', 'admirer', 'thirsty', 'creep', 'hater', 'troll', 'acquaintance', 'spam', 'thirsty', 'admirer', 'friend', 'creep']
      .map((a, i) => persona(`p${i}`, a as GramPersona['archetype'])),
  ];
  s.events = [
    { id: 'e1', at: now - 60_000, actor: 'me', kind: 'text', summary: 'Iris texted Theo: "you up?"', audience: ['c-theo'] },
    { id: 'e2', at: now - 50_000, actor: 'me', kind: 'post', summary: 'Iris posted a selfie on Gram', audience: 'followers' },
    { id: 'e3', at: now - 40_000, actor: 'p3', kind: 'dm', summary: 'a stranger DMed Iris something creepy', audience: ['p3'] },
    { id: 'e4', at: now - 30_000, actor: 'c-odile', kind: 'text', summary: 'Odile texted Iris: "we need to talk"', audience: ['c-odile'] },
  ];
  return s;
}

describe('phone perspective', () => {
  it('maps a cast member to both their contact and their Gram persona', () => {
    expect([...idsForCharacter(phone(), 'theo')].sort()).toEqual(['c-theo', 'p-theo']);
  });

  it('shows a character only their own threads and what followers can see', () => {
    const s = phone();
    const theo = idsForCharacter(s, 'theo');
    expect(s.events.filter((e) => canSee(s, e, theo)).map((e) => e.id)).toEqual(['e1', 'e2']);
    const odile = idsForCharacter(s, 'odile');
    expect(s.events.filter((e) => canSee(s, e, odile)).map((e) => e.id)).toEqual(['e2', 'e4']);
  });

  it('hides a private account from cast who do not follow it', () => {
    const s = phone();
    s.gram.account.private = true;
    expect(canSee(s, s.events[1], idsForCharacter(s, 'odile'))).toBe(false);
    expect(canSee(s, s.events[1], idsForCharacter(s, 'theo'))).toBe(true);
  });

  it('gives the narrator the owner\'s whole screen', () => {
    const s = phone();
    expect(s.events.every((e) => canSee(s, e, null))).toBe(true);
  });

  it('composes evidence for the speaker and leaks nothing they could not see', () => {
    const s = phone();
    const block = composePhoneContext(s, { speakerCharacterId: 'theo', speakerName: 'Theo', now });
    expect(block).toContain('you up?');
    expect(block).toContain('posted a selfie');
    expect(block).not.toContain('creepy');
    expect(block).not.toContain('we need to talk');
    expect(block).toContain('Never reveal');
  });

  it('says nothing when the story feed is off, empty, stale or in the future', () => {
    const s = phone();
    expect(composePhoneContext({ ...s, settings: { ...s.settings, tellStory: false } }, { speakerName: 'x', now })).toBe('');
    expect(composePhoneContext(null, { speakerName: 'x', now })).toBe('');
    expect(composePhoneContext(s, { speakerName: 'x', now: now - 10 * 60_000 })).toBe('');
    expect(composePhoneContext(s, { speakerName: 'x', now: now + 4 * 864e5 })).toBe('');
  });
});

describe('the crowd', () => {
  it('pulls more thirsty and creepy attention as heat rises, and less from friends', () => {
    const mild = archetypeWeights(0);
    const hot = archetypeWeights(4);
    expect(hot.thirsty).toBeGreaterThan(mild.thirsty * 5);
    expect(hot.creep).toBeGreaterThan(mild.creep * 5);
    expect(hot.friend).toBeLessThan(mild.friend);
  });

  it('never puts cast in the crowd and keeps every pick unique and real', () => {
    const s = phone();
    for (let i = 0; i < 40; i++) {
      const plan = planCrowd(s, { id: `post${i}` } as any, i % 5, seededRandom(`post${i}`));
      const ids = new Set(s.gram.personas.filter((p) => !p.characterId).map((p) => p.id));
      for (const list of [plan.commenters, plan.dmers, plan.likers]) {
        expect(new Set(list).size).toBe(list.length);
        expect(list.every((id) => ids.has(id))).toBe(true);
      }
      expect(plan.dmers.some((id) => plan.commenters.includes(id))).toBe(false);
      expect(plan.likes).toBeGreaterThanOrEqual(plan.likers.length);
    }
  });

  it('gets more engagement on hotter posts on average', () => {
    const s = phone();
    const avg = (heat: number) => Array.from({ length: 200 }, (_, i) => planCrowd(s, { id: `p${i}` } as any, heat, seededRandom(`h${heat}-${i}`)))
      .reduce((n, p) => n + p.commenters.length + p.dmers.length, 0) / 200;
    expect(avg(4)).toBeGreaterThan(avg(0) * 1.5);
  });

  it('limits a private account to its followers', () => {
    const s = phone();
    s.gram.account.private = true;
    s.gram.personas.forEach((p, i) => { if (!p.characterId) p.followsMe = i % 2 === 0; });
    const followers = new Set(s.gram.personas.filter((p) => p.followsMe).map((p) => p.id));
    for (let i = 0; i < 30; i++) {
      const plan = planCrowd(s, { id: `x${i}` } as any, 3, seededRandom(`x${i}`));
      expect([...plan.commenters, ...plan.dmers, ...plan.likers].every((id) => followers.has(id))).toBe(true);
    }
  });

  it('spreads arrivals into the future in order', () => {
    const t = arrivalTimes(12, now, seededRandom('a'));
    expect(t).toEqual(t.slice().sort((a, b) => a - b));
    expect(t[0]).toBeGreaterThan(now);
  });
});

describe('housekeeping', () => {
  it('trims history and keeps the unread marker aligned', () => {
    const s = phone();
    s.threads = [{ id: 't', app: 'messages', members: ['c-theo'], readUpTo: 450, messages: Array.from({ length: 500 }, (_, i) => ({ id: `${i}`, from: 'me', text: 'x', at: i })) }];
    trimPhone(s);
    expect(s.threads[0].messages).toHaveLength(400);
    expect(s.threads[0].messages[0].id).toBe('100');
    expect(s.threads[0].readUpTo).toBe(350);
  });

  it('sanitizes handles', () => {
    expect(sanitizeHandle('@Iris.Vale!')).toBe('iris.vale');
    expect(sanitizeHandle('x', 'Iris')).toMatch(/^iris\d{3}$/);
  });
});

describe('viewPhone', () => {
  it('hides the future, shows typing just before a reply, and interpolates likes', async () => {
    const { viewPhone } = await import('./phone');
    const s = phone();
    s.threads = [{ id: 't', app: 'messages', members: ['c-theo'], readUpTo: 1, messages: [
      { id: 'a', from: 'me', text: 'hi', at: now - 1000 },
      { id: 'b', from: 'c-theo', text: 'hey', at: now + 10_000 },
      { id: 'c', from: 'c-theo', text: 'later', at: now + 600_000 },
    ] }];
    s.gram.posts = [{ id: 'g', author: 'me', imageText: 'x', caption: '', at: now - 1000, likes: 100, likesFrom: now - 1000, likesTo: now + 99_000, likedBy: ['p1', 'p2'], viewedBy: [], comments: [
      { id: 'k1', author: 'p1', text: 'cute', at: now - 10, likes: 0 }, { id: 'k2', author: 'p2', text: 'soon', at: now + 5000, likes: 0 }] }];
    s.notifications = [{ id: 'n', at: now + 5000, app: 'gram', title: 'x', body: 'y', read: false }];
    const v = viewPhone(s, now);
    expect(v.threads[0].messages.map((m) => m.id)).toEqual(['a']);
    expect(v.typing).toEqual({ t: ['c-theo'] });
    expect(v.gram.posts[0].comments.map((c) => c.id)).toEqual(['k1']);
    expect(v.gram.posts[0].likes).toBeGreaterThan(0);
    expect(v.gram.posts[0].likes).toBeLessThan(100);
    expect(v.notifications).toHaveLength(0);
    expect(v.events.every((e) => e.at <= now)).toBe(true);
    const later = viewPhone(s, now + 700_000);
    expect(later.threads[0].messages).toHaveLength(3);
    expect(later.unread.messages).toBe(2);
    expect(later.gram.posts[0].likes).toBe(100);
  });
});

describe('a photo in words', () => {
  const PHOTO = 'Iris leans on the pier rail at dusk with two coffees. A chip tray behind her is marked "DOCK 9".';
  const busy = () => {
    const now = 1_000_000_000;
    const s = emptyPhone('c', { name: 'Iris', appearance: '' }, now);
    s.gram.personas = [{ id: 'p-theo', handle: 'theo', displayName: 'Theo', characterId: 'theo', archetype: 'friend', vibe: '', bio: '', followsMe: true, iFollow: true, hue: 0, followers: 1 }];
    s.events = [{ id: 'post', at: now - 9e5, actor: 'me', kind: 'post', summary: `Iris posted on Gram: ${photoLine(PHOTO)}`, audience: 'followers', postId: 'g', photo: PHOTO },
      ...Array.from({ length: 30 }, (_, i) => ({ id: `c${i}`, at: now - 8e5 + i, actor: `x${i}`, kind: 'comment' as const, summary: `@x${i} commented: nice`, audience: 'followers' as const, postId: 'g' }))];
    return { s, now };
  };

  it('keeps the whole photo in the story however many comments follow it', () => {
    const { s, now } = busy();
    const block = composePhoneContext(s, { speakerCharacterId: 'theo', speakerName: 'Theo', now });
    expect(block).toContain('DOCK 9');
    expect(block).toContain('Iris posted on Gram');
  });

  it('is not known to someone who never opened it or cannot see the account', () => {
    const { s, now } = busy();
    const look = () => composePhoneContext(s, { speakerCharacterId: 'theo', speakerName: 'Theo', now });
    s.events.push({ id: 'ig', at: now - 1, actor: 'p-theo', kind: 'ignore', summary: 'Theo did not open it', audience: ['p-theo'], postId: 'g' });
    expect(look()).not.toContain('DOCK 9');
    s.events.pop(); s.gram.account.private = true; s.gram.personas[0].followsMe = false;
    expect(look()).not.toContain('DOCK 9');
  });

  it('has a first line that stands alone and never cuts a word', () => {
    expect(photoLine(PHOTO)).toBe('Iris leans on the pier rail at dusk with two coffees.');
    expect(photoLine('word '.repeat(80), 50)).toMatch(/^(word ?)+\u2026$/);
  });
});

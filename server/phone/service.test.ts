import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CharacterCard } from '../../shared/types';

const mem = vi.hoisted(() => ({ files: new Map<string, unknown>(), secrets: new Map<string, string>() }));
const llm = vi.hoisted(() => ({ generateOnce: vi.fn() }));
const decisions = vi.hoisted(() => ({ requestDecision: vi.fn() }));
const images = vi.hoisted(() => ({ generateImage: vi.fn() }));

vi.mock('../storage', () => ({
  dirs: { phones: '/phones', images: '/images' },
  readJson: async (file: string, fallback: unknown) => (mem.files.has(file) ? structuredClone(mem.files.get(file)) : fallback),
  writeJsonAtomic: async (file: string, data: unknown) => { mem.files.set(file, structuredClone(data)); },
  writeBlob: async () => undefined,
  sanitizeId: (id: string) => id,
  getSecret: async (key: string) => mem.secrets.get(key),
}));
vi.mock('node:fs/promises', () => ({ default: { mkdir: async () => undefined, rm: async () => undefined } }));
vi.mock('../providers/text', () => llm);
vi.mock('../providers/decisions', () => decisions);
vi.mock('../providers/image', () => images);
vi.mock('../lib/sessionLog', () => ({ runWithPurpose: (_: string, fn: () => unknown) => fn() }));
vi.mock('../providers/localVision', () => ({ DEFAULT_LOCAL_VISION: { enabled: false }, generateOnceLocalVision: vi.fn() }));

const card = (id: string, name: string): CharacterCard => ({ id, name, description: `${name} is a dockworker.`, personality: 'blunt', scenario: '', first_mes: '',
  mes_example: '', creator_notes: '', system_prompt: '', post_history_instructions: '', alternate_greetings: [], tags: [], creator: '', character_version: '', extensions: {} });
const settings: any = { textConnection: { provider: 'openrouter', model: 'main-model' }, utilityConnection: { provider: 'openrouter', model: 'utility-model' },
  decisionsEnabled: true, imageConnection: { provider: null, model: '' } };
const ctx = () => ({ chatId: 'chat', title: 'Northline', scenario: '', owner: { name: 'Iris', description: 'red hair' }, cast: [card('theo', 'Theo'), card('odile', 'Odile')],
  persona: { id: 'p', name: 'Iris', description: '' }, transcript: 'Theo: see you tonight.', history: [], settings: { ...settings, phone: settings.phone } });
vi.mock('./context', () => ({ loadStoryContext: async () => ctx(), relationToOwner: async () => null }));

const setupJson = JSON.stringify({
  account: { handle: 'iris.vale', displayName: 'Iris', bio: 'harbour girl', private: false, followers: 412, following: 233 },
  castAccounts: [{ characterId: 'theo', handle: 'theo_wrench', followsMe: true, iFollow: true, contactNote: 'Theo 🔧' },
    { characterId: 'odile', handle: 'odile', followsMe: true, iFollow: true }],
  extraContacts: [{ name: 'Mum', note: 'worries' }],
  crowd: ['friend', 'admirer', 'thirsty', 'creep', 'hater', 'troll', 'acquaintance', 'spam', 'thirsty', 'admirer'].map((archetype, i) => ({
    handle: `user${i}`, displayName: `User ${i}`, archetype, vibe: `vibe ${i}`, followsMe: true, followers: 100 })),
});

beforeEach(() => {
  mem.files.clear(); mem.secrets.clear();
  llm.generateOnce.mockReset(); decisions.requestDecision.mockReset(); images.generateImage.mockReset();
  settings.decisionsEnabled = true; settings.phone = undefined;
});

async function ready() {
  llm.generateOnce.mockResolvedValueOnce(setupJson);
  const { initPhone } = await import('./service');
  return initPhone('chat');
}

describe('phone setup', () => {
  it('builds the account, a contact and an account for every cast member, and a crowd', async () => {
    const s = await ready();
    expect(s.gram.account).toMatchObject({ handle: 'iris.vale', followers: 412, private: false });
    expect(s.contacts.map((c) => c.name)).toEqual(['Theo', 'Odile', 'Mum']);
    expect(s.gram.personas.filter((p) => p.characterId).map((p) => p.handle)).toEqual(['theo_wrench', 'odile']);
    expect(s.gram.personas.filter((p) => !p.characterId)).toHaveLength(10);
    // Setup is world-building, not a character's voice: it runs on the utility model.
    expect(llm.generateOnce.mock.calls[0][0].model).toBe('utility-model');
  });
});

describe('texting', () => {
  it('saves the text at once, then delivers the reply in the future in the character\'s voice', async () => {
    const s = await ready();
    decisions.requestDecision.mockResolvedValue({ answers: { timing: { type: 'choice', choice: 'now', confidence: 1, probabilities: { now: 1, soon: 0, later: 0, on_read: 0 } } } });
    llm.generateOnce.mockResolvedValue(JSON.stringify({ bubbles: ['yeah', 'on my way'], photo: null }));
    const { sendText } = await import('./service');
    const { loadPhone } = await import('./store');
    const theo = s.contacts[0].id;
    const after = await sendText('chat', { to: [theo], text: 'you up?' });
    expect(after.threads[0].messages.map((m) => m.text)).toEqual(['you up?']);
    await vi.waitFor(async () => expect((await loadPhone('chat'))!.threads[0].messages).toHaveLength(3));
    const stored = (await loadPhone('chat'))!;
    const reply = stored.threads[0].messages.slice(1);
    expect(reply.map((m) => m.text)).toEqual(['yeah', 'on my way']);
    expect(reply.every((m) => m.at > stored.threads[0].messages[0].at)).toBe(true);
    expect(llm.generateOnce.mock.calls.at(-1)![0].model).toBe('main-model');
    // The story learns who texted whom, scoped to that thread.
    const ev = stored.events.find((e) => e.actor === theo)!;
    expect(ev.audience).toEqual([theo]);
  });

  it('can leave the owner on read without writing anything', async () => {
    const s = await ready();
    decisions.requestDecision.mockResolvedValue({ answers: { timing: { type: 'choice', choice: 'on_read', confidence: 1, probabilities: { now: 0, soon: 0, later: 0, on_read: 1 } } } });
    const { sendText } = await import('./service');
    const { loadPhone } = await import('./store');
    await sendText('chat', { to: [s.contacts[1].id], text: 'we need to talk' });
    await vi.waitFor(async () => expect((await loadPhone('chat'))!.threads[0].leftOnRead).toEqual([s.contacts[1].id]));
    expect(llm.generateOnce).toHaveBeenCalledTimes(1); // only setup
  });
});

describe('posting', () => {
  it('lets the crowd and the cast react, keeps decided cast actions, and never invents words for an empty comment', async () => {
    const s = await ready();
    const theo = s.gram.personas.find((p) => p.characterId === 'theo')!;
    const odile = s.gram.personas.find((p) => p.characterId === 'odile')!;
    decisions.requestDecision.mockResolvedValue({ answers: {
      heat: { type: 'score', score: 3, confidence: .8, probabilities: [0, 0, .2, .8, 0] },
      cast_0: { type: 'choice', choice: 'comment', confidence: .99, probabilities: { ignore: 0, view: 0, like: 0, comment: 1, dm: 0 } },
      cast_1: { type: 'choice', choice: 'view', confidence: .99, probabilities: { ignore: 0, view: 1, like: 0, comment: 0, dm: 0 } },
    } });
    llm.generateOnce.mockImplementation(async (_conn: unknown, _system: string, user: string) => {
      const ids = [...user.matchAll(/- "(p-[^"]+)"/g)].map((m) => m[1]);
      return JSON.stringify({ heat: 3, comments: ids.slice(0, 2).map((id) => ({ id, text: 'omg 😍' })), dms: [{ id: ids[2] ?? ids[0], text: 'hey beautiful' }],
        cast: [{ characterId: 'theo', action: 'comment', text: '' }, { characterId: 'odile', action: 'view', text: '' }] });
    });
    const { createPost } = await import('./service');
    const { loadPhone } = await import('./store');
    await createPost('chat', { caption: 'night out', photo: { kind: 'gallery', imageId: '00000000-0000-0000-0000-000000000000' } });
    await vi.waitFor(async () => expect((await loadPhone('chat'))!.gram.posts[0].likes).toBeGreaterThan(0));
    const stored = (await loadPhone('chat'))!;
    const post = stored.gram.posts[0];
    expect(post.heat).toBe(3);
    // Theo was decided "comment" but got no words: he likes it instead, and says nothing.
    expect(post.comments.some((c) => c.author === theo.id)).toBe(false);
    expect(post.likedBy).toContain(theo.id);
    // Odile looked and left — invisible on the post, known to the story, private to her.
    expect(post.viewedBy).toContain(odile.id);
    const look = stored.events.find((e) => e.actor === odile.id)!;
    expect(look.summary).toContain('looked for a while');
    expect(look.audience).toEqual([odile.id]);
    expect(post.comments.every((c) => c.at > post.at)).toBe(true);
  });
});

describe('camera privacy', () => {
  it('refuses OpenAI generation until the owner confirms their organization has ZDR, before any image call', async () => {
    await ready();
    mem.secrets.set('image.openai.apiKey', 'k');
    llm.generateOnce.mockResolvedValue(JSON.stringify({ prompt: 'a selfie', description: 'Iris smiling' }));
    const { createPost, PhoneCameraError } = await import('./service');
    await expect(createPost('chat', { photo: { kind: 'camera', request: 'selfie at the docks' } })).rejects.toBeInstanceOf(PhoneCameraError);
    expect(images.generateImage).not.toHaveBeenCalled();
    settings.phone = { camera: 'openai', openaiModel: 'gpt-image-1-mini', openaiZdrConfirmed: true, openrouterModel: 'x', quality: 'low' };
    images.generateImage.mockResolvedValue({ b64: 'AAAA', mime: 'image/png', model: 'gpt-image-1-mini' });
    await createPost('chat', { photo: { kind: 'camera', request: 'selfie at the docks' } });
    expect(images.generateImage).toHaveBeenCalledWith({ provider: 'openai', model: 'gpt-image-1-mini' }, expect.objectContaining({ prompt: 'a selfie', quality: 'low' }));
    // Text-to-image only: no reference photo of anyone is ever attached.
    expect(images.generateImage.mock.calls[0][1].references).toBeUndefined();
  });
});

describe('texting first', () => {
  it('does nothing without the decision model and is rate-limited', async () => {
    await ready();
    settings.decisionsEnabled = false;
    const { pulse } = await import('./service');
    expect(await pulse('chat')).toEqual({});
    settings.decisionsEnabled = true;
    expect(await pulse('chat')).toEqual({}); // within three minutes of the last check
    expect(decisions.requestDecision).not.toHaveBeenCalled();
  });
});

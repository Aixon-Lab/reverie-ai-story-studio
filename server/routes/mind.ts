/** Who a character was before the story, and what the story has made of them. */
import { Router } from 'express';
import type { MindView } from '../../shared/mind/compose';
import { mindView } from '../../shared/mind/compose';
import { adultOf } from '../../shared/mind/live';
import { facing, formLife, isForming, mindNow, quote } from '../mind/service';
import { loadMessages } from './chats';
import { loadCharacter, loadSettings } from './library';

export const mind = Router();

async function view(chatId: string, characterId: string): Promise<MindView> {
  const [card, history] = await Promise.all([loadCharacter(characterId), loadMessages(chatId)]);
  const m = await mindNow(chatId, card, history);
  return mindView({ name: card.name, who: facing(card, history), nature: m.nature, adult: adultOf(m.nature), state: m.state, now: m.now, formed: m.formed, forming: isForming(card), said: quote(history) });
}

mind.get('/mind/:chatId/:characterId', async (req, res) => {
  try { res.json(await view(req.params.chatId, req.params.characterId)); }
  catch (err: any) { res.status(err?.status ?? 500).json({ error: err?.message ?? 'Could not read this mind.' }); }
});

/** Write the life now, or write it again. */
mind.post('/mind/:chatId/:characterId/form', async (req, res) => {
  try {
    const [card, settings] = await Promise.all([loadCharacter(req.params.characterId), loadSettings()]);
    if (!await formLife(settings, card, { force: true })) return res.status(502).json({ error: 'The model could not write this life. Try again, or choose a stronger helper model.' });
    res.json(await view(req.params.chatId, req.params.characterId));
  } catch (err: any) { res.status(502).json({ error: err?.message ?? 'Could not write this life.' }); }
});

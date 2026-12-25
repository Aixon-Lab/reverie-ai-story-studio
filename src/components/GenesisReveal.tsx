/** Genesis reveal — a new character enters the story.
 *  With image API: shows generated portrait.
 *  Without: portrait frame holds the full image prompt + Copy; user can generate
 *  externally and drop/paste the image here to save it to the character. */
import { useEffect, useRef, useState } from 'react';
import type { CharacterCard } from '@shared/types';
import { api } from '../api';
import { fileToBase64Cropped } from '../lib/imageCrop';
import { PromptCard } from './PromptCard';
import { GlobeLoader } from './GlobeLoader';
import { SoftReveal } from './SoftReveal';

export function GenesisReveal({ draft, onAccept, onDiscard }: {
  draft: { card: CharacterCard; promptCard: string | null };
  onAccept: (card: CharacterCard) => Promise<void>;
  onDiscard: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [card, setCard] = useState(draft.card);
  const [promptCard] = useState(draft.promptCard);
  const [dragOver, setDragOver] = useState(false);
  const [imgNote, setImgNote] = useState<{ text: string; bad: boolean } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [brokenAvatar, setBrokenAvatar] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const modal = useRef<HTMLDivElement>(null);
  const latest = useRef({ busy, onDiscard });
  latest.current = { busy, onDiscard };

  // A dialog takes focus, keeps Tab inside, closes on Escape and hands focus back.
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    modal.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (!latest.current.busy) latest.current.onDiscard();
        return;
      }
      if (e.key !== 'Tab' || !modal.current) return;
      const items = Array.from(modal.current.querySelectorAll<HTMLElement>('button:not(:disabled), label[tabindex], input:not([hidden])'));
      if (!items.length) return;
      const at = items.indexOf(document.activeElement as HTMLElement);
      const next = e.shiftKey ? (at <= 0 ? items.length - 1 : at - 1) : (at + 1) % items.length;
      e.preventDefault();
      items[next].focus();
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  async function applyPortrait(file: File) {
    if (!file.type.startsWith('image/')) {
      setImgNote({ text: 'Drop a PNG or JPEG portrait', bad: true });
      return;
    }
    setBusy(true);
    setUploading(true);
    setImgNote(null);
    try {
      const b64 = await fileToBase64Cropped(file);
      const updated = await api.setAvatar(card.id, b64);
      setCard(updated);
      setBrokenAvatar('');
      setImgNote({ text: 'Portrait saved to character', bad: false });
    } catch (e: any) {
      setImgNote({ text: e.message ?? 'Could not save portrait', bad: true });
    } finally {
      setBusy(false);
      setUploading(false);
    }
  }

  function openPicker(e: React.KeyboardEvent<HTMLLabelElement>) {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    e.currentTarget.querySelector('input')?.click();
  }

  const needsPortrait = !card.avatar && !!promptCard;

  return (
    <div className="genesis-backdrop m-scrim" role="dialog" aria-modal="true" aria-label="New character from Genesis">
      <div className="genesis-modal glass-float m-dialog" ref={modal} tabIndex={-1}>
        <p className="t-caption genesis-kicker">Genesis — a new character enters the story</p>

        <div className="genesis-layout">
          {/* 3:4 portrait frame: image OR prompt placeholder */}
          <div
            className={`genesis-frame${dragOver ? ' is-over' : ''}${needsPortrait ? ' is-prompt' : ''}`}
            onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
            onDragLeave={(e) => {
              if (e.currentTarget.contains(e.relatedTarget as Node)) return;
              setDragOver(false);
            }}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              const f = e.dataTransfer.files[0];
              if (f) void applyPortrait(f);
            }}
            onPaste={(e) => {
              const f = e.clipboardData.files[0];
              if (f) void applyPortrait(f);
            }}
          >
            {uploading ? (
              <div className="genesis-empty-frame m-fade"><GlobeLoader size={28} label="Saving portrait…" /></div>
            ) : card.avatar && brokenAvatar !== card.avatar ? (
              <img
                key={card.avatar}
                src={card.avatar}
                alt={card.name}
                className="genesis-avatar-img m-fade"
                onError={() => setBrokenAvatar(card.avatar ?? '')}
              />
            ) : promptCard ? (
              <div className="genesis-prompt-fill">
                <p className="t-caption genesis-prompt-label">
                  No image API — full portrait prompt (style-matched). Copy, generate elsewhere, then drop the image here.
                </p>
                <div className="genesis-prompt-scroll">
                  <PromptCard prompt={promptCard} />
                </div>
                <label className="btn btn-secondary btn-sm genesis-drop-btn" tabIndex={0} onKeyDown={openPicker}>
                  Drop or upload portrait
                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/*"
                    hidden
                    onChange={(e) => e.target.files?.[0] && void applyPortrait(e.target.files[0])}
                  />
                </label>
              </div>
            ) : (
              <div className="genesis-empty-frame">
                <p className="t-caption">Portrait pending</p>
                <label className="btn btn-secondary btn-sm" tabIndex={0} onKeyDown={openPicker}>
                  Upload
                  <input
                    type="file"
                    accept="image/*"
                    hidden
                    onChange={(e) => e.target.files?.[0] && void applyPortrait(e.target.files[0])}
                  />
                </label>
              </div>
            )}
          </div>

          <div className="genesis-body">
            <h2 className="t-display-md">{card.name}</h2>
            {card.tags.length > 0 && (
              <p className="t-caption" style={{ marginTop: 4 }}>{card.tags.join(' · ')}</p>
            )}
            <SoftReveal show={!!imgNote}>
              <p className={`t-caption chat-save-state${imgNote?.bad ? ' is-danger' : ' is-ok'}`} role={imgNote?.bad ? 'alert' : 'status'} style={{ marginTop: 8 }}>
                {imgNote?.text}
              </p>
            </SoftReveal>
            <p className="t-body-lg genesis-desc">{card.description}</p>
            <p className="genesis-personality">{card.personality}</p>
            {card.first_mes && (
              <>
                <p className="field-label">Entrance line</p>
                <p className="t-caption genesis-first">{card.first_mes}</p>
              </>
            )}
            <div className="genesis-actions">
              <button type="button" className="btn btn-ghost" onClick={onDiscard} disabled={busy}>
                Discard
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  setImgNote(null);
                  try {
                    await onAccept(card);
                  } catch (e: any) {
                    setImgNote({ text: `${card.name} could not join: ${e?.message ?? 'no connection'}. Try again.`, bad: true });
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                <span className="m-stack">
                  <span data-off={busy && !uploading ? true : undefined}>Let them enter</span>
                  <span data-off={busy && !uploading ? undefined : true}><GlobeLoader size={15} /> Entering…</span>
                </span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

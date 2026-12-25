/**
 * Choosing a photo: take one (generated from words — no picture of anyone is
 * uploaded to make it), describe one (no picture is made; its words are the
 * photo), pick one from Photos, or upload one from this computer (described
 * on-device; the file itself stays here).
 */
import { useEffect, useRef, useState } from 'react';
import { Camera, Image as ImageIcon, PenLine, Upload, X } from 'lucide-react';
import { PHOTO_WORDS_MAX } from '@shared/phone';
import { api, type PhonePhoto } from '../../api';
import { useApp } from '../../store';
import { usePhone } from './context';
import { PhoneImage } from './PhoneImage';
import { SoftReveal } from '../SoftReveal';
import { AiGlyph } from '../motion/AiGlyph';
import { smoothHeight } from '../motion/smoothHeight';

export function PhoneCamera({ onPick, onClose, title = 'Add a photo', video = false }: {
  onPick: (photo: PhonePhoto, preview: string) => void;
  onClose: () => void;
  title?: string;
  video?: boolean;
}) {
  const { phone } = usePhone();
  const wordsOnly = useApp().settings?.phone?.camera === 'words';
  const [mode, setMode] = useState<'menu' | 'camera' | 'gallery' | 'words'>('menu');
  const [selfie, setSelfie] = useState(true);
  const [request, setRequest] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const [uploadError, setUploadError] = useState('');
  const [clip, setClip] = useState<{ dataUrl: string; name: string } | null>(null);
  const [description, setDescription] = useState('');

  const [idea, setIdea] = useState('');
  const [words, setWords] = useState('');
  const [writing, setWriting] = useState(false);
  const [writeError, setWriteError] = useState('');
  const open = useRef(true);
  useEffect(() => { open.current = true; return () => { open.current = false; }; }, []);

  async function describe() {
    if (writing || !idea.trim()) return;
    setWriting(true); setWriteError('');
    try {
      const { text } = await api.phone.describe(phone.chatId, idea.trim());
      if (open.current) setWords(text);
    } catch (err: any) {
      if (open.current) setWriteError(err?.message ?? 'Could not describe the photo. Try again.');
    } finally { if (open.current) setWriting(false); }
  }
  const pickWords = (text: string) => onPick({ kind: 'described', text: text.trim() }, text.trim());

  function upload(f: File | undefined) {
    if (!f) return;
    if (f.size > (video ? 30 : 10) * 1024 * 1024) { setUploadError(`Choose a file smaller than ${video ? 30 : 10} MB.`); return; }
    setUploadError('');
    const reader = new FileReader();
    reader.onerror = () => setUploadError('Could not read that file. Choose it again.');
    reader.onload = () => {
      if (!open.current) return; // the sheet was closed while the file was being read
      if (video) setClip({ dataUrl: String(reader.result), name: f.name });
      else onPick({ kind: 'upload', dataUrl: String(reader.result) }, f.name);
    };
    reader.readAsDataURL(f);
  }

  return (
    <>
    {/* Dims what is behind. A tap does not close: there may be words typed here. */}
    <div className="ph-scrim m-scrim" aria-hidden />
    <div className="ph-sheet m-sheet-bottom" role="dialog" aria-label={title} ref={smoothHeight}>
      <div className="ph-sheet-head">
        <b>{mode === 'camera' ? (selfie ? 'Selfie' : 'Photo') : mode === 'gallery' ? 'Photos' : mode === 'words' ? 'Describe a photo' : title}</b>
        <button className="ph-icon" onClick={onClose} aria-label="Close" data-close><X size={18} /></button>
      </div>
      {mode === 'menu' && (
        <div className="ph-sheet-menu m-fade">
          {!video && <>{!wordsOnly && <><button onClick={() => { setSelfie(true); setMode('camera'); }}><Camera size={18} /> Take a selfie</button>
          <button onClick={() => { setSelfie(false); setMode('camera'); }}><Camera size={18} /> Take a photo</button></>}
          <button onClick={() => setMode('words')}><PenLine size={18} /> <span>Describe a photo<em>No image API. Your words become the photo</em></span></button>
          <button onClick={() => setMode('gallery')} disabled={!phone.gallery.length}><ImageIcon size={18} /> From Photos</button></>}
          <button onClick={() => file.current?.click()}><Upload size={18} /> Upload from this computer</button>
          <input ref={file} type="file" accept={video ? 'video/mp4,video/webm' : 'image/png,image/jpeg,image/webp'} hidden onChange={(e) => upload(e.target.files?.[0])} />
          <p className="ph-fine">{video ? 'Choose an MP4 or WebM. Describe the clip so people can react to it; the video stays on this computer.' : 'Photos are made from your words. Uploaded photos are described locally and never sent to a cloud vision service.'}</p>
          <SoftReveal show={!!uploadError}><p className="ph-error" role="alert">{uploadError}</p></SoftReveal>
          {clip && <><video src={clip.dataUrl} controls playsInline style={{ width: '100%' }} /><label>What happens in this video?<textarea className="ph-input" value={description} onChange={e => setDescription(e.target.value)} maxLength={300} /></label>
            <button className="ph-primary" disabled={!description.trim()} onClick={() => onPick({ kind: 'video', dataUrl: clip.dataUrl, alt: description.trim() }, description.trim())}>Use video</button></>}
        </div>
      )}
      {mode === 'camera' && (
        <div className="ph-sheet-body m-fade">
          <textarea
            className="ph-input" rows={4} autoFocus value={request} onChange={(e) => setRequest(e.target.value)}
            placeholder={selfie ? 'Mirror selfie in the black dress, hair down, a bit tipsy, bathroom light…' : 'The view from the pier at dusk, gulls, my coffee on the railing…'}
          />
          <button className="ph-primary" disabled={!request.trim()} onClick={() => onPick({ kind: 'camera', request: request.trim(), selfie }, request.trim())}>
            <Camera size={16} /> Take it
          </button>
        </div>
      )}
      {mode === 'words' && (
        <div key={words ? 'result' : 'idea'} className="ph-sheet-body m-fade">
          {!words ? (
            <>
              <label className="ph-fine" htmlFor="ph-idea">Say roughly what it shows. The full photo is written from that.</label>
              <textarea id="ph-idea" className="ph-input" rows={4} autoFocus maxLength={1200} disabled={writing} value={idea} onChange={(e) => setIdea(e.target.value)}
                placeholder="Me on the pier at dusk in the grey coat, holding two coffees, trying not to laugh…" />
              <SoftReveal show={!!writeError}><p className="ph-error" role="alert">{writeError}</p></SoftReveal>
              <button className="ph-primary" disabled={writing || !idea.trim()} onClick={() => void describe()}>
                <AiGlyph busy={writing} size={16} /> {writing ? 'Writing the photo…' : 'Write the photo'}
              </button>
              <button className="ph-text-btn" disabled={writing || !idea.trim()} onClick={() => pickWords(idea)}>Use my words as they are</button>
            </>
          ) : (
            <>
              <label className="ph-fine" htmlFor="ph-words">This is your photo. Change anything you like.</label>
              <textarea id="ph-words" className="ph-input ph-words-edit" rows={10} maxLength={PHOTO_WORDS_MAX} disabled={writing} value={words} onChange={(e) => setWords(e.target.value)} />
              <SoftReveal show={!!writeError}><p className="ph-error" role="alert">{writeError}</p></SoftReveal>
              <button className="ph-primary" disabled={writing || !words.trim()} onClick={() => pickWords(words)}>Use photo</button>
              <div className="ph-words-more">
                <button className="ph-text-btn" disabled={writing} onClick={() => { setWords(''); setWriteError(''); }}>Change the idea</button>
                <button className="ph-text-btn" disabled={writing} onClick={() => void describe()}><AiGlyph busy={writing} size={14} /> {writing ? 'Writing…' : 'Write it again'}</button>
              </div>
            </>
          )}
        </div>
      )}
      {mode === 'gallery' && (
        <div className="ph-gallery-grid m-fade">
          {phone.gallery.map((g) => (
            <button key={g.imageId} onClick={() => onPick({ kind: 'gallery', imageId: g.imageId }, g.text)} title={g.text}>
              <PhoneImage imageId={g.described ? undefined : g.imageId} text={g.text} size="tile" />
            </button>
          ))}
        </div>
      )}
    </div>
    </>
  );
}

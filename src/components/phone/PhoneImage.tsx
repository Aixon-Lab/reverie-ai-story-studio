/**
 * One photo on the phone, wherever it appears: a picture when there is a file,
 * otherwise its words on a card tinted by the light and colours they describe.
 */
import { useState, type CSSProperties } from 'react';
import { photoLine } from '@shared/phone';
import { imageUrl } from './context';

/** [words, hue, saturation, lightness] — dark enough that soft white text stays readable on all of them. */
const TONES: [RegExp, number, number, number][] = [
  [/sunset|sunrise|dusk|dawn|golden|amber|orange|candle|lamp|\bbulb|\bwarm|\bfire/, 28, 62, 27],
  [/\bsea\b|ocean|harbou?r|\bpier\b|beach|water|\blake\b|\bblue\b|\bsky\b/, 205, 55, 25],
  [/night|midnight|dark|\bblack\b|shadow/, 230, 30, 13],
  [/neon|club|purple|violet|party/, 288, 50, 26],
  [/forest|garden|\btrees?\b|grass|\bgreen\b|\bpark\b|leaves/, 135, 34, 20],
  [/\bred\b|wine|lipstick|crimson|\brose\b/, 352, 52, 25],
  [/pink|blush/, 330, 42, 28],
  [/coffee|wood|\boak\b|sawdust|brown|leather|autumn|brick/, 24, 38, 21],
  [/bathroom|tiles?\b|office|fluorescent|hospital|kitchen/, 185, 20, 25],
  [/snow|winter|\bfog|mist|\bgr[ae]y\b|rain|concrete/, 212, 16, 27],
  [/desert|\bsand\b|summer|yellow|sunlight|sunny/, 42, 48, 26],
];

/** Colours in the order the description reaches them. The same words always give the same card. */
export function photoTones(text: string): string[] {
  const t = text.toLowerCase();
  const found = TONES.map(([re, h, s, l]) => ({ at: t.search(re), css: `hsl(${h} ${s}% ${l}%)` }))
    .filter((x) => x.at >= 0).sort((a, b) => a.at - b.at).slice(0, 3).map((x) => x.css);
  let hue = 0;
  for (let i = 0; i < t.length; i++) hue = (hue * 31 + t.charCodeAt(i)) % 360;
  while (found.length < 3) found.push(`hsl(${(hue + found.length * 40) % 360} 26% ${22 - found.length * 3}%)`);
  return found;
}

export function PhoneImage({ imageId, text, size = 'card', className = '' }: {
  /** Missing for a photo that exists only as words. */
  imageId?: string;
  text: string;
  /** tile: one line in a grid. card: as much as fits a photo frame. full: every word. */
  size?: 'tile' | 'card' | 'full';
  className?: string;
}) {
  if (imageId) return <Picture key={imageId} imageId={imageId} text={text} size={size} className={className} />;
  return <Words text={text} size={size} className={className} />;
}

/** Fades in when it has arrived. A file that cannot be read becomes its words. */
function Picture({ imageId, text, size, className }: { imageId: string; text: string; size: 'tile' | 'card' | 'full'; className: string }) {
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  if (state === 'failed') return <Words text={text || 'This photo could not be loaded.'} size={size} className={className} />;
  return <img className={`${className} ph-img${state === 'loading' ? ' is-loading' : ''}`.trim()} src={imageUrl(imageId)} alt={text}
    onLoad={() => setState('ready')} onError={() => setState('failed')} />;
}

function Words({ text, size, className }: { text: string; size: 'tile' | 'card' | 'full'; className: string }) {
  const [a, b, c] = photoTones(text);
  const lead = photoLine(text, size === 'tile' ? 90 : 400);
  const rest = size === 'tile' || !text.trim().startsWith(lead) ? '' : text.trim().slice(lead.length).trim();
  return (
    <span className={`ph-words is-${size} ${className}`} style={{ '--w1': a, '--w2': b, '--w3': c } as CSSProperties}>
      <span className="ph-words-text">
        <b>{rest || size === 'tile' ? lead : text}</b>
        {rest && <span>{rest}</span>}
      </span>
    </span>
  );
}

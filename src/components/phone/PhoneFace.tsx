import { useState } from 'react';
import type { Face } from './context';

/** A round face: a cast portrait when there is one, otherwise a monogram on a generated hue. */
export function PhoneFace({ face, size = 36, ring = false }: { face: Face; size?: number; ring?: boolean }) {
  const initials = face.name.replace(/^@/, '').split(/[\s._]+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('') || '?';
  const [broken, setBroken] = useState('');
  const inner = face.src && broken !== face.src
    ? <img src={face.src} alt="" draggable={false} onError={() => setBroken(face.src!)} />
    : <span style={{ background: `linear-gradient(135deg, hsl(${face.hue} 55% 46%), hsl(${(face.hue + 40) % 360} 60% 32%))`, fontSize: size * 0.38 }}>{initials}</span>;
  return (
    <span className={`ph-face${ring ? ' has-ring' : ''}`} style={{ width: size, height: size }} aria-hidden>
      {inner}
    </span>
  );
}

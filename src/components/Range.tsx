/** A slider that knows how far along it is, so the filled part can be drawn the same in every browser. */
import type { CSSProperties, InputHTMLAttributes } from 'react';

export function Range({ className, style, ...rest }: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  const min = Number(rest.min ?? 0), max = Number(rest.max ?? 100);
  const pct = max > min ? Math.min(100, Math.max(0, ((Number(rest.value) - min) / (max - min)) * 100)) : 0;
  return (
    <input
      {...rest}
      type="range"
      className={`range${className ? ` ${className}` : ''}`}
      style={{ ...style, '--pct': `${pct}%` } as CSSProperties}
    />
  );
}

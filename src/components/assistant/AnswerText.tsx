/** The assistant's answer: paragraphs, lists, bold, italics and code. Text only, never markup. */
import type { ReactNode } from 'react';

function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`|(?<![\w*])\*[^*\s][^*\n]*\*(?![\w*]))/g).map((s, i) => {
    if (i % 2 === 0) return s;
    if (s.startsWith('**')) return <strong key={i}>{s.slice(2, -2)}</strong>;
    if (s.startsWith('`')) return <code key={i}>{s.slice(1, -1)}</code>;
    return <em key={i}>{s.slice(1, -1)}</em>;
  });
}

export function AnswerText({ text }: { text: string }) {
  const out: ReactNode[] = [];
  let list: { ordered: boolean; start: number; items: string[] } | null = null;
  let para: string[] = [];
  const close = () => {
    if (para.length) out.push(<p key={out.length}>{inline(para.join('\n'))}</p>);
    if (list) {
      const items = list.items.map((t, i) => <li key={i}>{inline(t)}</li>);
      out.push(list.ordered ? <ol key={out.length} start={list.start}>{items}</ol> : <ul key={out.length}>{items}</ul>);
    }
    para = []; list = null;
  };
  for (const row of text.split('\n')) {
    const item = row.match(/^\s*(?:([-*•])|(\d+)[.)])\s+(.*)$/);
    const head = row.match(/^#{1,6}\s+(.*)$/);
    if (item) {
      const ordered = !!item[2];
      if (!list || list.ordered !== ordered) { close(); list = { ordered, start: Number(item[2] ?? 1), items: [] }; }
      list.items.push(item[3]);
    } else if (head) { close(); out.push(<p key={out.length}><strong>{inline(head[1])}</strong></p>); }
    else if (!row.trim()) { if (para.length) close(); }
    else if (list && /^\s{2,}/.test(row)) list.items[list.items.length - 1] += `\n${row.trim()}`;
    else { if (list) close(); para.push(row); }
  }
  close();
  return <div className="ra-text">{out}</div>;
}

/** Small, safe document subset shared by the editor and export builders. */
export interface NovelDocNode {
  type: string;
  text?: string;
  attrs?: { level?: number; textAlign?: 'left' | 'center' | 'right' };
  marks?: { type: string }[];
  content?: NovelDocNode[];
}

const BLOCKS = new Set(['doc', 'paragraph', 'heading', 'blockquote', 'bulletList', 'orderedList', 'listItem', 'horizontalRule', 'hardBreak', 'text']);
const MARKS = new Set(['bold', 'italic', 'underline', 'strike', 'code']);

export function sanitizeNovelDoc(raw: unknown): NovelDocNode {
  let nodes = 0;
  let chars = 0;
  function clean(value: unknown, depth: number): NovelDocNode | null {
    if (!value || typeof value !== 'object' || depth > 12 || ++nodes > 12000) return null;
    const item = value as Record<string, unknown>;
    const type = String(item.type ?? '');
    if (!BLOCKS.has(type)) return null;
    if (type === 'text') {
      const text = String(item.text ?? '');
      chars += text.length;
      if (chars > 250000) throw new Error('Document exceeds the editor limit.');
      const marks = Array.isArray(item.marks) ? item.marks.filter(m => m && typeof m === 'object' && MARKS.has(String((m as any).type)))
        .map(m => ({ type: String((m as any).type) })).slice(0, 5) : [];
      return { type, text, ...(marks.length ? { marks } : {}) };
    }
    if (type === 'hardBreak' || type === 'horizontalRule') return { type };
    const content = Array.isArray(item.content) ? item.content.map(child => clean(child, depth + 1)).filter((x): x is NovelDocNode => !!x) : [];
    const attrs = item.attrs && typeof item.attrs === 'object' ? item.attrs as Record<string, unknown> : {};
    return { type, ...(content.length ? { content } : {}), ...(type === 'heading' ? { attrs: { level: Math.min(3, Math.max(1, Number(attrs.level) || 2)) } } : {}),
      ...(type === 'paragraph' && ['left','center','right'].includes(String(attrs.textAlign)) ? { attrs: { textAlign: attrs.textAlign as 'left' | 'center' | 'right' } } : {}) };
  }
  const doc = clean(raw, 0);
  if (!doc || doc.type !== 'doc') throw new Error('Invalid document.');
  return doc;
}

export function proseToDoc(text: string): NovelDocNode {
  return { type: 'doc', content: text.trim() ? text.trim().split(/\n\s*\n/).map(p => ({ type: 'paragraph', content: p.split('\n').flatMap((line, i) => i ? [{ type: 'hardBreak' }, { type: 'text', text: line }] : [{ type: 'text', text: line }]) })) : [{ type: 'paragraph' }] };
}

export function appendProse(doc: NovelDocNode | undefined, prose: string): NovelDocNode {
  const base = doc ? sanitizeNovelDoc(doc) : proseToDoc('');
  return { type: 'doc', content: [...(base.content ?? []).filter(n => n.content?.length || n.type !== 'paragraph'), ...(proseToDoc(prose).content ?? [])] };
}

export function novelDocText(doc: NovelDocNode): string {
  const blocks: string[] = [];
  function inline(node: NovelDocNode): string {
    if (node.type === 'text') return node.text ?? '';
    if (node.type === 'hardBreak') return '\n';
    return (node.content ?? []).map(inline).join('');
  }
  function walk(node: NovelDocNode) {
    if (node.type === 'paragraph' || node.type === 'heading') blocks.push(inline(node));
    else if (node.type === 'horizontalRule') blocks.push('* * *');
    else (node.content ?? []).forEach(walk);
  }
  walk(doc);
  return blocks.filter(Boolean).join('\n\n');
}

const esc = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export function novelDocHtml(doc: NovelDocNode): string {
  function render(node: NovelDocNode): string {
    if (node.type === 'text') {
      let text = esc(node.text ?? '');
      for (const mark of node.marks ?? []) {
        const tag = { bold: 'strong', italic: 'em', underline: 'u', strike: 's', code: 'code' }[mark.type];
        if (tag) text = `<${tag}>${text}</${tag}>`;
      }
      return text;
    }
    if (node.type === 'hardBreak') return '<br/>';
    if (node.type === 'horizontalRule') return '<hr/>';
    const body = (node.content ?? []).map(render).join('');
    if (node.type === 'doc') return body;
    const tag = { paragraph: 'p', heading: `h${node.attrs?.level ?? 2}`, blockquote: 'blockquote', bulletList: 'ul', orderedList: 'ol', listItem: 'li' }[node.type] ?? 'p';
    const style = node.type === 'paragraph' && node.attrs?.textAlign && node.attrs.textAlign !== 'left' ? ` style="text-align:${node.attrs.textAlign}"` : '';
    return `<${tag}${style}>${body}</${tag}>`;
  }
  return render(doc);
}

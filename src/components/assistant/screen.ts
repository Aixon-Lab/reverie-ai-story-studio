/**
 * What the user is looking at, as words, read at the moment they ask.
 *
 * Only text that is truly visible counts: an element has to answer at its own
 * point on screen, so anything scrolled away or folded shut is left out.
 * Passwords and API keys are never read.
 */
import type { AssistantView } from '@shared/assistant';

const PRIVATE = /key|token|secret|passw|credential/i;
const SKIP = '.reverie-layer, .left-rail, script, style, noscript, svg, [aria-hidden="true"]';
const CAP = 3600;

function onScreen(el: Element, r: DOMRect): boolean {
  const left = Math.max(0, r.left); const right = Math.min(innerWidth, r.right);
  const top = Math.max(0, r.top); const bottom = Math.min(innerHeight, r.bottom);
  if (right - left < 2 || bottom - top < 2) return false;
  const at = (y: number) => document.elementsFromPoint((left + right) / 2, y).some((e) => e === el || el.contains(e));
  return at((top + bottom) / 2) || at(top + 3) || at(bottom - 3);
}

function fieldText(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement): string {
  const label = el.getAttribute('aria-label') || el.labels?.[0]?.innerText || el.getAttribute('placeholder') || el.name || 'Field';
  if (el.type === 'password' || PRIVATE.test(`${label} ${el.name} ${el.id} ${el.getAttribute('placeholder') ?? ''}`)) return '';
  const name = label.replace(/\s+/g, ' ').trim().slice(0, 60);
  if (el instanceof HTMLSelectElement) return `[${name}: ${el.selectedOptions[0]?.text ?? ''}]`;
  if (el.type === 'checkbox' || el.type === 'radio') return `[${name}: ${(el as HTMLInputElement).checked ? 'on' : 'off'}]`;
  return el.value.trim() ? `[${name}, typed: ${el.value.trim().slice(0, 1500)}]` : '';
}

export function readScreen(): string {
  if (typeof document.elementsFromPoint !== 'function') return '';
  const areas: Record<string, string[]> = { Phone: [], Panel: [], Page: [] };
  let size = 0;
  let block: Element | null = null;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
    acceptNode: (n) => (n instanceof Element && n.matches(SKIP) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  for (let n = walker.nextNode(); n && size < CAP; n = walker.nextNode()) {
    let el: Element; let words = ''; let rect: DOMRect;
    if (n instanceof HTMLInputElement || n instanceof HTMLTextAreaElement || n instanceof HTMLSelectElement) {
      el = n; words = fieldText(n); rect = n.getBoundingClientRect();
    } else if (n.nodeType === Node.TEXT_NODE) {
      el = n.parentElement!; words = (n.textContent ?? '').replace(/\s+/g, ' ');
      if (!words.trim() || el.closest('textarea, select, option')) continue;
      const range = document.createRange(); range.selectNodeContents(n); rect = range.getBoundingClientRect();
    } else continue;
    if (!words.trim() || !onScreen(el, rect)) continue;
    const area = areas[el.closest('.ph-frame') ? 'Phone' : el.closest('[role="dialog"], .drawer, .chat-right-rail') ? 'Panel' : 'Page'];
    const home = el.closest('p, li, h1, h2, h3, h4, label, button, .fmt-msg, .msg-head, div') ?? el;
    if (home === block && area.length) area[area.length - 1] += words; else area.push(words.trim());
    block = home; size += words.length;
  }
  return Object.entries(areas).filter(([, lines]) => lines.length).map(([name, lines]) => `${name}:\n${lines.join('\n')}`).join('\n\n').slice(0, CAP);
}

const PAGES: [RegExp, string][] = [
  [/^\/$/, 'Home'], [/^\/presets/, 'Presets'], [/^\/connections/, 'API connections'], [/^\/mind$/, 'Minds'],
  [/^\/skills/, 'Skills'], [/^\/novels/, 'Novel Studio'], [/^\/(creator|character)/, 'Character creator'],
];
const PANELS: Record<string, string> = {
  api: 'API', preset: 'Presets', formatting: 'Format', worldinfo: 'Lorebook', persona: 'Persona', characters: 'Library',
  presetComposer: 'Preset composer', regex: 'Regex',
};

/** Page name, panel and phone. Cheap enough to show live. */
export function describeView(path: string, names: { chats: { id: string; title: string }[]; characters: { id: string; name: string }[] }, drawer: string | null): AssistantView {
  const part = (i: number) => { try { return decodeURIComponent(path.split('/')[i] ?? ''); } catch { return ''; } };
  const chat = names.chats.find((c) => c.id === part(2))?.title;
  const label = /^\/chat\//.test(path) ? chat || 'This chat'
    : /^\/mind\/./.test(path) ? `${names.characters.find((c) => c.id === part(3))?.name ?? 'The cast'}’s mind${chat ? ` in ${chat}` : ''}`
      : /^\/(creator|character)\/./.test(path) ? `${names.characters.find((c) => c.id === part(2))?.name ?? 'A character'}’s sheet`
        : PAGES.find(([re]) => re.test(path))?.[1] ?? 'Reverie';
  return { path, label, drawer: drawer ? PANELS[drawer] ?? drawer : undefined, phone: !!document.querySelector('.ph-frame:not(.is-away)') };
}

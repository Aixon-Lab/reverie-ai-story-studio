import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, BookOpen, Check, ChevronRight, CircleStop, Download, FileText, ImagePlus, PenLine, Play, Plus, Trash2, X } from 'lucide-react';
import { AiGlyph, Presence, SoftReveal, useSlidingIndicator } from '../components/motion';
import type { NovelChapter, NovelListItem, NovelPreview, NovelProject, NovelTypography } from '@shared/novel';
import type { NovelDocNode } from '@shared/novelDoc';
import { novelWordCount } from '@shared/novel';
import { api } from '../api';
import { ModelPicker } from '../components/ModelPicker';
import { PageLoader } from '../components/GlobeLoader';
import { useConfirm } from '../components/ConfirmDialog';
import { useApp } from '../store';
import { NovelDocumentEditor } from '../components/NovelDocumentEditor';
import './novel.css';

type Tab = 'source' | 'outline' | 'write' | 'book';
type Edit = { find: string; replace: string; reason: string };
type OutlineSettings = Pick<NovelProject, 'chapterCount' | 'wordsPerChapter' | 'instructions' | 'styleGuide'>;
type BookSettings = Pick<NovelProject, 'title' | 'author' | 'subtitle' | 'typography' | 'model'>;

function outlineSettings(project: NovelProject): OutlineSettings {
  return { chapterCount: project.chapterCount, wordsPerChapter: project.wordsPerChapter, instructions: project.instructions, styleGuide: project.styleGuide };
}
function bookSettings(project: NovelProject): BookSettings {
  return { title: project.title, author: project.author, subtitle: project.subtitle, typography: project.typography, model: project.model };
}

function errorText(error: unknown): string { return error instanceof Error ? error.message : 'Something went wrong.'; }
function formatWords(n: number): string { return n.toLocaleString(); }
const coverPresets = [
  { name: 'Nocturne', background: '#151915', ink: '#e9e9d3', accent: '#c9db75' },
  { name: 'Ochre', background: '#734c34', ink: '#fff4dc', accent: '#e8ae75' },
  { name: 'Paper', background: '#e5dfca', ink: '#20231c', accent: '#83925c' },
] as const;

function coverPresetData(title: string, author: string, preset: typeof coverPresets[number]): string {
  const canvas = document.createElement('canvas');
  canvas.width = 1200; canvas.height = 1800;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Cover rendering is unavailable in this browser.');
  ctx.fillStyle = preset.background; ctx.fillRect(0, 0, 1200, 1800);
  ctx.strokeStyle = preset.accent; ctx.lineWidth = 3;
  ctx.strokeRect(80, 80, 1040, 1640);
  ctx.beginPath(); ctx.arc(600, 350, 125, 0, Math.PI * 2); ctx.stroke();
  ctx.beginPath(); ctx.arc(600, 350, 85, 0, Math.PI * 2); ctx.stroke();
  ctx.fillStyle = preset.accent; ctx.fillRect(540, 340, 120, 20);
  ctx.fillStyle = preset.ink; ctx.textAlign = 'center';
  ctx.font = '500 25px Arial'; ctx.fillText('REVERIE  /  A STORY MADE YOURS', 600, 165);
  const words = (title.trim() || 'Untitled').split(/\s+/);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    if (`${line} ${word}`.trim().length > 19 && line) { lines.push(line); line = word; }
    else line = `${line} ${word}`.trim();
  }
  if (line) lines.push(line);
  const size = lines.length > 4 ? 65 : lines.length > 2 ? 78 : 96;
  ctx.font = `${size}px Georgia`;
  lines.forEach((text, index) => ctx.fillText(text, 600, 820 + (index - (lines.length - 1) / 2) * size * 1.16, 930));
  ctx.fillStyle = preset.accent; ctx.fillRect(520, 1330, 160, 3);
  ctx.fillStyle = preset.ink; ctx.font = 'italic 39px Georgia';
  ctx.fillText(author.trim() || 'A Reverie original', 600, 1570, 940);
  return canvas.toDataURL('image/png');
}

async function downloadNovel(project: NovelProject, format: 'pdf' | 'epub' | 'docx'): Promise<void> {
  const res = await fetch(`/api/novels/${encodeURIComponent(project.id)}/export/${format}`);
  if (!res.ok) {
    const body = await res.json().catch(() => ({})) as { error?: string };
    throw new Error(body.error || `Export failed (${res.status}).`);
  }
  const url = URL.createObjectURL(await res.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = `${project.title.replace(/[^a-z0-9 -]/gi, '').trim().replace(/\s+/g, '-') || 'novel'}.${format}`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export function NovelStudio() {
  const { novelId } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const [exported, setExported] = useState('');
  const settings = useApp(s => s.settings);
  const [sources, setSources] = useState<NovelPreview[]>([]);
  const [books, setBooks] = useState<NovelListItem[]>([]);
  const [project, setProject] = useState<NovelProject | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [tab, setTab] = useState<Tab>('source');
  const [selectedChapter, setSelectedChapter] = useState(1);
  const [docChapterNumber, setDocChapterNumber] = useState(1);
  const [docDirty, setDocDirty] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [chosenChats, setChosenChats] = useState<string[]>([]);
  const [outlineDraft, setOutlineDraft] = useState<OutlineSettings | null>(null);
  const [bookDraft, setBookDraft] = useState<BookSettings | null>(null);
  const [form, setForm] = useState({ title: '', author: '', genre: '', themes: '', tone: '', pointOfView: 'Third person limited', tense: 'Past', chapterCount: 12, wordsPerChapter: 2200, styleGuide: '', instructions: '', model: '' });
  const [editor, setEditor] = useState('');
  const [editorDirty, setEditorDirty] = useState(false);
  const [selection, setSelection] = useState('');
  const [revisionPrompt, setRevisionPrompt] = useState('');
  const [proposal, setProposal] = useState('');
  const [edits, setEdits] = useState<Edit[]>([]);
  const [proofCursor, setProofCursor] = useState(0);
  const [proofDone, setProofDone] = useState(false);
  const stopRef = useRef(false);
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const [reload, setReload] = useState(0);
  const [stopping, setStopping] = useState(false);
  const [slowBusy, setSlowBusy] = useState('');
  const tabsRef = useSlidingIndicator();
  // Long model work shows its status at once. Saves and exports only earn a
  // status line if they drag, so quick ones never flash a strip.
  useEffect(() => {
    if (!busy) { setStopping(false); setSlowBusy(''); return; }
    const t = window.setTimeout(() => setSlowBusy(busy), 400);
    return () => window.clearTimeout(t);
  }, [busy]);
  const working = ['read', 'draft', 'plan', 'proof', 'revise'].includes(busy) ? busy : slowBusy && slowBusy === busy ? busy : '';
  const modalRef = useRef<HTMLElement>(null);
  const modalCloseRef = useRef<HTMLButtonElement>(null);
  const modalBusyRef = useRef(busy);
  modalBusyRef.current = busy;
  const outlineDirty = !!project && !!outlineDraft && JSON.stringify(outlineDraft) !== JSON.stringify(outlineSettings(project));
  const bookDirty = !!project && !!bookDraft && JSON.stringify(bookDraft) !== JSON.stringify(bookSettings(project));

  useEffect(() => {
    if (!project) return;
    if (tab === 'outline') setOutlineDraft(outlineSettings(project));
    if (tab === 'book') setBookDraft(bookSettings(project));
  }, [tab, project?.id]);

  useEffect(() => {
    if (!createOpen) return;
    const previousFocus = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const focusFrame = requestAnimationFrame(() => modalCloseRef.current?.focus());
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !modalBusyRef.current) { event.preventDefault(); setCreateOpen(false); }
      if (event.key !== 'Tab') return;
      const controls = [...(modalRef.current?.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), summary, [tabindex]:not([tabindex="-1"])') ?? [])]
        .filter(control => control.getClientRects().length > 0);
      if (!controls.length) return;
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', handleKey);
    return () => {
      cancelAnimationFrame(focusFrame);
      document.removeEventListener('keydown', handleKey);
      document.body.style.overflow = previousOverflow;
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    };
  }, [createOpen]);

  useEffect(() => {
    if (!editorDirty && !docDirty && !outlineDirty && !bookDirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [editorDirty, docDirty, outlineDirty, bookDirty]);

  async function canLeaveEditor(): Promise<boolean> {
    if (!(editorDirty || docDirty || (tab === 'outline' && outlineDirty) || (tab === 'book' && bookDirty))) return true;
    const discard = await confirm({
      title: 'Discard unsaved changes?', body: 'Your latest edits to this manuscript are not saved yet.',
      confirmLabel: 'Discard', cancelLabel: 'Keep editing', danger: true,
    });
    if (discard) {
      setEditor(chapter?.text ?? ''); setEditorDirty(false); setDocDirty(false); setOutlineDraft(null); setBookDraft(null);
    }
    return discard;
  }

  useEffect(() => {
    let cancelled = false;
    setLoading(true); setError('');
    setOutlineDraft(null); setBookDraft(null);
    const load = novelId ? api.getNovel(novelId) : Promise.all([api.listNovelSources(), api.listNovels()]);
    void load.then(result => {
      if (cancelled) return;
      if (novelId) {
        const p = result as NovelProject;
        setProject(p);
        setSelectedChapter(n => Math.min(Math.max(1, n), Math.max(1, p.chapters.length)));
        setTab(p.chapters.length ? 'write' : p.sources.every(s => s.cursor >= s.total) ? 'outline' : 'source');
      } else {
        const [previews, list] = result as [NovelPreview[], NovelListItem[]];
        setSources(previews.filter(source => source.messageCount > 0)); setBooks(list); setProject(null);
        const pre = searchParams.get('chat');
        if (pre && previews.some(s => s.chatId === pre && s.messageCount > 0)) { setChosenChats([pre]); setCreateOpen(true); }
      }
    }).catch(e => !cancelled && setError(errorText(e))).finally(() => !cancelled && setLoading(false));
    return () => { cancelled = true; };
  }, [novelId, reload]);

  const chapter = project?.chapters.find(c => c.number === selectedChapter);
  useEffect(() => {
    setEditor(chapter?.text ?? ''); setEditorDirty(false); setSelection(''); setProposal(''); setEdits([]); setProofCursor(0); setProofDone(false);
  }, [project?.id, selectedChapter, chapter?.updatedAt]);

  const selectedSources = useMemo(() => sources.filter(s => chosenChats.includes(s.chatId)), [sources, chosenChats]);
  const suggestedThemes = useMemo(() => [...new Set(selectedSources.flatMap(s => s.themes))], [selectedSources]);

  function chooseSource(id: string) {
    setChosenChats(previous => previous.includes(id) ? previous.filter(x => x !== id) : previous.length < 5 ? [...previous, id] : previous);
  }

  async function create() {
    if (!chosenChats.length) return setError('Choose at least one conversation.');
    setBusy('create'); setError('');
    try {
      const p = await api.createNovel({ chatIds: chosenChats, ...form, title: form.title || selectedSources[0]?.title, themes: form.themes || suggestedThemes.join(', ') });
      navigate(`/novels/${p.id}`);
    } catch (e) { setError(errorText(e)); } finally { setBusy(''); }
  }

  async function updateProject(patch: Partial<NovelProject>) {
    if (!project) return null;
    setBusy('save-project'); setError('');
    try { const saved = await api.updateNovel(project.id, patch); setProject(saved); return saved; }
    catch (e) { setError(errorText(e)); return null; }
    finally { setBusy(''); }
  }

  async function saveOutlineSettings() {
    if (!outlineDraft || !outlineDirty) return;
    const saved = await updateProject(outlineDraft);
    if (saved) setOutlineDraft(outlineSettings(saved));
  }

  async function saveBookSettings() {
    if (!bookDraft || !bookDirty) return;
    const saved = await updateProject(bookDraft);
    if (saved) setBookDraft(bookSettings(saved));
  }

  async function readSources(all: boolean) {
    if (!project) return;
    setBusy('read'); setError(''); stopRef.current = false;
    try {
      let next = project;
      for (let step = 0; step < (all ? 500 : 1) && !stopRef.current; step++) {
        if (next.sources.every(s => s.cursor >= s.total)) break;
        next = await api.novelSourceStep(next.id);
        setProject(next);
      }
      if (all && !stopRef.current && next.sources.some(s => s.cursor < s.total)) setError('Paused after 500 source batches. Choose Read all source again to continue.');
      if (next.sources.every(s => s.cursor >= s.total)) setTab('outline');
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(''); }
  }

  async function plan() {
    if (!project) return;
    setBusy('plan'); setError('');
    try {
      let next = project;
      for (let step = 0; step < 10 && next.chapters.length < next.chapterCount; step++) {
        next = await api.planNovel(next.id);
        setProject(next);
      }
      setTab('outline');
    }
    catch (e) { setError(errorText(e)); }
    finally { setBusy(''); }
  }

  async function draft(all: boolean) {
    if (!project) return;
    if (editorDirty) { setError('Save your chapter edits before drafting.'); return; }
    setBusy('draft'); setError(''); stopRef.current = false;
    try {
      let next = project;
      for (let step = 0; step < (all ? 800 : 1) && !stopRef.current; step++) {
        const target = all ? next.chapters.find(c => c.status !== 'complete') : next.chapters.find(c => c.number === selectedChapter);
        if (!target || target.status === 'complete') break;
        next = await api.novelDraftStep(next.id, target.number);
        setProject(next); setSelectedChapter(target.number);
        if (!all) break;
      }
      if (all && !stopRef.current && next.chapters.some(c => c.status !== 'complete')) setError('Paused after 800 writing steps. Choose Write full book again to continue.');
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(''); }
  }

  async function saveChapter(patch: { title?: string; brief?: string; pov?: string; text?: string }, number = selectedChapter) {
    if (!project) return;
    setBusy('save-chapter'); setError('');
    try { setProject(await api.updateNovelChapter(project.id, number, patch)); setEditorDirty(false); }
    catch (e) { setError(errorText(e)); }
    finally { setBusy(''); }
  }

  async function saveDocument(document: NovelDocNode) {
    if (!project) return;
    setBusy('save-document'); setError('');
    try { setProject(await api.updateNovelChapter(project.id, docChapterNumber, { document })); setDocDirty(false); }
    catch (e) { setError(errorText(e)); throw e; }
    finally { setBusy(''); }
  }

  async function proofread() {
    if (!project || !chapter) return;
    if (editorDirty) { setError('Save your edits before proofreading.'); return; }
    setBusy('proof'); setError('');
    try {
      const result = await api.proofreadNovel(project.id, chapter.number, proofCursor);
      setEdits(previous => [...previous, ...result.edits]); setProofCursor(result.next); setProofDone(result.done);
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(''); }
  }

  function applyEdit(edit: Edit) {
    if (!editor.includes(edit.find)) { setError('This passage changed. Run the proofreader again.'); return; }
    setEditor(text => text.replace(edit.find, edit.replace)); setEditorDirty(true);
    setEdits(previous => previous.filter(e => e !== edit));
  }

  async function revise() {
    if (!project || !chapter || !selection.trim() || !revisionPrompt.trim()) return;
    if (editorDirty) { setError('Save your edits before asking AI to revise.'); return; }
    setBusy('revise'); setError(''); setProposal('');
    try { setProposal((await api.reviseNovel(project.id, chapter.number, selection, revisionPrompt)).proposal); }
    catch (e) { setError(errorText(e)); }
    finally { setBusy(''); }
  }

  function acceptProposal() {
    if (!selection || !editor.includes(selection)) return setError('The selected passage has changed. Select it again.');
    setEditor(text => text.replace(selection, proposal)); setEditorDirty(true); setProposal(''); setSelection('');
  }

  async function chooseCoverPreset(preset: typeof coverPresets[number]) {
    if (!project) return;
    setBusy('cover'); setError('');
    try { setProject(await api.uploadNovelCover(project.id, coverPresetData(project.title, project.author, preset))); }
    catch (e) { setError(errorText(e)); }
    finally { setBusy(''); }
  }

  async function uploadCover(file: File) {
    if (!project) return;
    if (!['image/png', 'image/jpeg'].includes(file.type) || file.size > 8_000_000) return setError('Choose a PNG or JPEG cover under 8 MB.');
    setBusy('cover'); setError('');
    try {
      const dataBase64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(new Error('Could not read the cover.')); reader.readAsDataURL(file);
      });
      setProject(await api.uploadNovelCover(project.id, dataBase64));
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(''); }
  }

  async function exportBook(format: 'pdf' | 'epub' | 'docx') {
    if (!project) return;
    setBusy(`export-${format}`); setError('');
    try {
      await downloadNovel(project, format);
      setExported(format); window.setTimeout(() => setExported(''), 2000);
    }
    catch (e) { setError(errorText(e)); }
    finally { setBusy(''); }
  }

  async function removeBook() {
    if (!project) return;
    const yes = await confirm({ title: `Delete “${project.title}”?`, body: 'The manuscript, its cover and its frozen source copies will be deleted. Your original conversations remain.', confirmLabel: 'Delete novel', danger: true });
    if (!yes) return;
    setBusy('delete'); setError('');
    try { await api.deleteNovel(project.id); navigate('/novels'); }
    catch (e) { setError(errorText(e)); setBusy(''); }
  }

  if (loading) return <PageLoader label="Opening Novel Studio…" />;

  if (!novelId) return <div className={`novel-page novel-index${books.length || error ? " has-books" : " is-empty"}`}>
    <header className="novel-index-hero">
      <div className="novel-eyebrow"><span className="novel-spark" /> REVERIE / NOVEL STUDIO</div>
      <h1>Live the story.<br/><em>Write the book.</em></h1>
      <p>The conversations you shape become the raw material for a novel. Choose a story, set the direction, then write chapter by chapter with an editor that remembers what came before.</p>
      <button className="btn btn-primary novel-primary" onClick={() => setCreateOpen(true)}><Plus size={17}/> New manuscript <ArrowRight size={17}/></button>
      <div className="novel-hero-sequence" aria-hidden="true"><div><span>01</span><strong>Live</strong><small>Enter the scene</small></div><div><span>02</span><strong>Shape</strong><small>Direct what follows</small></div><div><span>03</span><strong>Write</strong><small>Make it a book</small></div></div>
    </header>
    <SoftReveal show={!!error && !createOpen}><div className="novel-error" role="alert">{error}<button type="button" onClick={() => setReload(n => n + 1)}>Try again</button></div></SoftReveal>
    {books.length > 0 && <section className="novel-library">
      <div className="novel-section-head"><div><span className="novel-overline">YOUR SHELF</span><h2>Manuscripts</h2></div><span>{books.length} {books.length === 1 ? 'book' : 'books'}</span></div>
      <div className="novel-book-grid">{books.map(book => <button key={book.id} className="novel-book-card" onClick={() => navigate(`/novels/${book.id}`)}>
        <span className="novel-book-cover">{book.cover ? <img src={`/api/novels/${book.id}/cover?v=${book.cover.updatedAt}`} alt=""/> : <><BookOpen size={26}/><span>REVERIE ORIGINAL</span></>}</span>
        <span className="novel-book-info"><strong>{book.title}</strong><small>{book.genre || book.sources.map(s => s.kind).join(' + ')} · {formatWords(book.totalWords)} words</small><span className="novel-book-progress"><i style={{width:`${book.chapterCount ? Math.min(100, book.chapterProgress / book.chapterCount * 100) : 0}%`}}/></span><small>{book.chapterProgress} of {book.chapterCount} chapters drafted</small></span><ChevronRight size={18}/>
      </button>)}</div>
    </section>}
    <Presence>{createOpen && <div className="novel-modal-backdrop m-scrim" onMouseDown={e => { if (e.target === e.currentTarget && !busy) setCreateOpen(false); }}>
      <section ref={modalRef} className="novel-create-modal m-dialog" role="dialog" aria-modal="true" aria-labelledby="novel-create-title" aria-describedby="novel-create-description">
        <header className="novel-modal-header">
          <div className="novel-modal-top"><span className="novel-overline">REVERIE / NEW MANUSCRIPT</span><button ref={modalCloseRef} type="button" className="btn btn-secondary novel-modal-close" aria-label="Close new manuscript" disabled={!!busy} onClick={() => setCreateOpen(false)}><X size={18}/><span>Close</span></button></div>
          <h2 id="novel-create-title">Begin with a story.</h2>
          <p id="novel-create-description">Choose the conversations behind your book, then give the manuscript its direction.</p>
        </header>
        <div className="novel-modal-body">
          <section className="novel-create-section" aria-labelledby="novel-source-heading">
            <div className="novel-create-section-head"><div><span className="novel-create-step">01</span><div><h3 id="novel-source-heading">Source conversations</h3><p>Select up to five. Each becomes a private, frozen source for this book.</p></div></div><span aria-live="polite">{chosenChats.length >= 5 ? '5 of 5 selected. Deselect one to swap' : `${chosenChats.length} / 5 selected`}</span></div>
            {sources.length ? <div className="novel-source-picker">{sources.map(source => <button key={source.chatId} type="button" aria-pressed={chosenChats.includes(source.chatId)} disabled={chosenChats.length >= 5 && !chosenChats.includes(source.chatId)} className={`novel-source-card${chosenChats.includes(source.chatId) ? ' is-selected' : ''}`} onClick={() => chooseSource(source.chatId)}>
              <span className="novel-source-check">{chosenChats.includes(source.chatId) && <Check size={13}/>}</span>
              <span className="novel-source-card-copy"><span className="novel-source-card-meta">{source.kind === 'group' ? 'GROUP STORY' : source.kind === 'solo' ? 'ONE-ON-ONE' : 'SCENE'}<i/>{formatWords(source.messageCount)} messages</span><strong>{source.title}</strong><small>{source.cast.length ? source.cast.slice(0, 3).join(', ') : 'A story in progress'}{source.cast.length > 3 ? ` +${source.cast.length - 3}` : ''}</small>{source.themes.length > 0 && <span className="novel-tags">{source.themes.map(theme => <i key={theme}>{theme}</i>)}</span>}</span>
            </button>)}</div> : <div className="novel-source-empty"><BookOpen size={22}/><strong>No conversations yet</strong><p>Start a story with a character or a group, then return to shape it into a book.</p><button type="button" className="btn btn-secondary btn-sm" onClick={() => navigate('/')}>Start a story</button></div>}
          </section>
          <section className="novel-create-section" aria-labelledby="novel-shape-heading">
            <div className="novel-create-section-head"><div><span className="novel-create-step">02</span><div><h3 id="novel-shape-heading">The shape of the book</h3><p>These choices guide the outline. You can refine them later.</p></div></div></div>
            <div className="novel-form-grid">
              <label className="field-label">Working title<input className="input" value={form.title} onChange={e => setForm({...form,title:e.target.value})} placeholder={selectedSources[0]?.title || 'Your book title'}/></label>
              <label className="field-label">Author<input className="input" value={form.author} onChange={e => setForm({...form,author:e.target.value})} placeholder="Name on the cover"/></label>
              <label className="field-label">Genre<input className="input" value={form.genre} onChange={e => setForm({...form,genre:e.target.value})} placeholder={suggestedThemes[0] || 'Literary fiction, fantasy...'}/></label>
              <label className="field-label">Themes<input className="input" value={form.themes} onChange={e => setForm({...form,themes:e.target.value})} placeholder={suggestedThemes.join(', ') || 'Trust, belonging, ambition...'}/></label>
              <label className="field-label">Chapters<input className="input" type="number" min="1" max="40" value={form.chapterCount} onChange={e => setForm({...form,chapterCount:Number(e.target.value)})}/></label>
              <label className="field-label">Words per chapter<input className="input" type="number" min="500" max="5000" step="100" value={form.wordsPerChapter} onChange={e => setForm({...form,wordsPerChapter:Number(e.target.value)})}/></label>
            </div>
          </section>
          <section className="novel-create-section" aria-labelledby="novel-voice-heading">
            <div className="novel-create-section-head"><div><span className="novel-create-step">03</span><div><h3 id="novel-voice-heading">Voice and direction</h3><p>Set the atmosphere and tell the writer what matters.</p></div></div></div>
            <div className="novel-form-grid">
              <label className="field-label">Tone<input className="input" value={form.tone} onChange={e => setForm({...form,tone:e.target.value})} placeholder="Intimate, tense, wry..."/></label>
              <label className="field-label">Point of view<select className="input" value={form.pointOfView} onChange={e => setForm({...form,pointOfView:e.target.value})}><option>Third person limited</option><option>First person</option><option>Third person omniscient</option><option>Multiple viewpoints</option></select></label>
              <label className="field-label">Tense<select className="input" value={form.tense} onChange={e => setForm({...form,tense:e.target.value})}><option>Past</option><option>Present</option></select></label>
              <span className="novel-form-hint">A consistent point of view gives the chapters a stronger throughline.</span>
              <label className="field-label novel-span-2">Story direction<textarea className="textarea" value={form.instructions} onChange={e => setForm({...form,instructions:e.target.value})} placeholder="What should the novel keep, reshape, or leave unresolved?" rows={3}/></label>
              <label className="field-label novel-span-2">Prose style<textarea className="textarea" value={form.styleGuide} onChange={e => setForm({...form,styleGuide:e.target.value})} placeholder="Describe rhythm, detail, atmosphere, dialogue, and any boundaries in your own words." rows={2}/></label>
            </div>
            <details className="novel-model-details"><summary>Optional OpenRouter writing model <span>{form.model || (settings?.textConnection.provider === 'openrouter' ? `Use ${settings.textConnection.model}` : 'Choose a model')}</span></summary><ModelPicker provider="openrouter" kind="text" value={form.model} onChange={model => setForm({...form,model})}/></details>
          </section>
        </div>
        <footer className="novel-modal-footer">
          <SoftReveal show={!!error}><div className="novel-error" role="alert">{error}<button type="button" onClick={() => setError('')}>Dismiss</button></div></SoftReveal>
          <div className="novel-modal-actions"><div className="novel-modal-assurance"><span className="novel-assurance-dot"/><span>{chosenChats.length ? `${chosenChats.length} ${chosenChats.length === 1 ? 'story' : 'stories'} selected` : 'Select a story to continue'}<small>Private on this device | OpenRouter ZDR for AI steps</small></span></div><button type="button" className="btn btn-primary novel-primary" disabled={!!busy || !chosenChats.length} onClick={() => void create()}>{busy === 'create' ? 'Creating...' : 'Create manuscript'} <ArrowRight size={17}/></button></div>
        </footer>
      </section>
    </div>}</Presence>
  </div>;

  if (!project) return <div className="novel-page"><div className="novel-error" role="alert">{error || 'This manuscript could not be opened.'}<button type="button" onClick={() => setReload(n => n + 1)}>Try again</button></div><button className="btn btn-ghost novel-text-button" onClick={() => navigate('/novels')}>Back to shelf</button></div>;

  const sourceDone = project.sources.every(s => s.cursor >= s.total);
  const complete = project.chapters.filter(c => c.status === 'complete').length;
  const bookWords = project.chapters.reduce((n, c) => n + novelWordCount(c.text), 0);
  const outlineCurrent = outlineDraft ?? outlineSettings(project);
  const bookCurrent = bookDraft ?? bookSettings(project);
  return <div className="novel-page novel-workspace">
    <header className="novel-workspace-head"><button className="btn btn-ghost novel-back" onClick={async () => { if (await canLeaveEditor()) navigate('/novels'); }}><ArrowLeft size={16}/> Shelf</button><span className="novel-head-divider"/><div className="novel-head-title"><span className="novel-overline">MANUSCRIPT / {project.genre || 'UNTITLED GENRE'}</span><h1>{project.title}</h1></div><div className="novel-head-stats"><strong>{formatWords(bookWords)}</strong><small>WORDS</small></div><button className="icon-btn novel-icon-button" title="Delete manuscript" aria-label="Delete manuscript" onClick={() => void removeBook()}><Trash2 size={17}/></button></header>
    <nav ref={tabsRef} className="novel-tabs m-underline" aria-label="Novel workflow">{([['source','01','Source'],['outline','02','Outline'],['write','03','Write'],['book','04','Book & export']] as const).map(([id,n,label]) => <button key={id} className={tab === id ? 'is-active' : ''} onClick={async () => { if (id !== tab && await canLeaveEditor()) { setError(''); setTab(id); } }}><span>{n}</span>{label}{id === 'source' && sourceDone && <Check size={13}/>}</button>)}</nav>
    <SoftReveal show={!!error}><div className="novel-error" role="alert">{error}<button onClick={() => setError('')}>Dismiss</button></div></SoftReveal>
    <SoftReveal show={!!working}><div className="novel-work-status" role="status"><span className="novel-work-pulse"/>{WORKING_LABEL[working] ?? 'Working…'}{(working === 'read' || working === 'draft') && <button disabled={stopping} onClick={() => { stopRef.current = true; setStopping(true); }}>{stopping ? 'Stopping after this step…' : 'Stop after this step'} <CircleStop size={14}/></button>}</div></SoftReveal>

    {tab === 'source' && <section className="novel-panel novel-source-stage"><div className="novel-stage-intro"><span className="novel-overline">THE LIVED STORY</span><h2>Keep what happened.<br/><em>Find what it means.</em></h2><p>Reverie reads complete messages in small groups and maintains a rolling continuity file. Your full transcript never has to fit into one model request.</p><div className="novel-stage-actions"><button className="btn btn-primary novel-primary" disabled={!!busy || sourceDone} onClick={() => void readSources(true)}>{sourceDone ? <><Check size={16}/> Source ready</> : <><Play size={16}/> Read all source</>}</button><button className="btn btn-secondary novel-secondary" disabled={!!busy || sourceDone} onClick={() => void readSources(false)}>Read one batch</button>{sourceDone && <button className="btn btn-secondary novel-secondary" onClick={() => setTab('outline')}>Continue to outline <ArrowRight size={15}/></button>}</div></div>
      <div className="novel-source-stack">{project.sources.map(source => <div key={source.chatId} className="novel-source-row"><span className="novel-source-kind">{source.kind}</span><strong>{source.title}</strong><small>{source.cursor} / {source.total} messages read</small><div className="novel-progress-track"><i style={{width:`${source.total ? source.cursor/source.total*100 : 100}%`}}/></div></div>)}<div className="novel-canon-card"><span className="novel-overline">CONTINUITY FILE</span><p>{project.sourceCanon || 'As the source is read, this space will hold its cast, choices, world, and unresolved threads.'}</p></div></div>
    </section>}

    {tab === 'outline' && <section className="novel-panel novel-outline-stage"><div className="novel-section-head"><div><span className="novel-overline">THE SHAPE OF THE BOOK</span><h2>Chapter architecture</h2><p>Every chapter needs a change, a reason to exist, and a path into the next.</p></div>{project.chapters.length >= project.chapterCount ? <span className="novel-ready-badge"><Check size={15}/> Outline ready</span> : <button className="btn btn-primary novel-primary" disabled={!!busy || !sourceDone || outlineDirty || project.chapters.some(c => c.text.trim())} onClick={() => void plan()}><AiGlyph size={16} busy={busy === 'plan'}/>{project.chapters.length ? `Continue outline (${project.chapters.length}/${project.chapterCount})` : 'Build outline'}</button>}</div>
      <SoftReveal show={!sourceDone}><p className="novel-callout">Finish reading the selected conversations before outlining the whole book.</p></SoftReveal>
      <div className="novel-outline-workspace"><div className="novel-outline-options novel-form-grid">
        <label className="field-label">Chapters planned<input className="input" type="number" min="1" max="40" disabled={!!project.chapters.length} value={outlineCurrent.chapterCount} onChange={e => setOutlineDraft({...outlineCurrent,chapterCount:Number(e.target.value)})}/></label>
        <label className="field-label">Words per chapter<input className="input" type="number" min="500" max="5000" step="100" value={outlineCurrent.wordsPerChapter} onChange={e => setOutlineDraft({...outlineCurrent,wordsPerChapter:Number(e.target.value)})}/></label>
        <label className="field-label novel-span-2">Story direction<textarea className="textarea" rows={2} value={outlineCurrent.instructions} onChange={e => setOutlineDraft({...outlineCurrent,instructions:e.target.value})}/></label>
        <label className="field-label novel-span-2">Prose style<textarea className="textarea" rows={2} value={outlineCurrent.styleGuide} onChange={e => setOutlineDraft({...outlineCurrent,styleGuide:e.target.value})}/></label>
        <div className="novel-outline-save novel-span-2"><span>{outlineDirty ? 'Unsaved settings' : 'Settings saved'}</span><button className="btn btn-secondary novel-secondary" disabled={!outlineDirty || !!busy} onClick={() => void saveOutlineSettings()}>Save settings <Check size={14}/></button></div>
      </div>
      <div className="novel-outline-list">{!project.chapters.length && <div className="novel-empty"><FileText size={25}/><strong>The chapters will appear here.</strong><p>Choose the number of chapters and the direction of the story in your manuscript settings.</p></div>}{project.chapters.map(c => <ChapterOutline key={c.id} chapter={c} disabled={!!busy || !!c.text.trim()} onSave={patch => void saveChapter(patch,c.number)} onOpen={async () => { if (await canLeaveEditor()) { setSelectedChapter(c.number); setTab('write'); } }}/>)}</div>
      </div>
    </section>}

    {tab === 'write' && <section className="novel-writing-layout"><aside className="novel-spine"><div className="novel-spine-head"><span className="novel-overline">CHAPTERS</span><span>{complete}/{project.chapterCount}</span></div>{project.chapters.map(c => <button key={c.id} className={`novel-spine-row${selectedChapter === c.number ? ' is-active' : ''}`} onClick={async () => { if (c.number !== selectedChapter && await canLeaveEditor()) setSelectedChapter(c.number); }}><span>{String(c.number).padStart(2,'0')}</span><strong>{c.title}</strong><small>{c.status === 'complete' ? <Check size={13}/> : novelWordCount(c.text) ? formatWords(novelWordCount(c.text)) : ''}</small></button>)}<div className="novel-spine-footer"><span>{formatWords(bookWords)} words</span><span>{complete} completed</span></div></aside>
      <div className="novel-editor-zone">{chapter ? <><div className="novel-editor-toolbar"><span className="novel-overline">CHAPTER {String(chapter.number).padStart(2,'0')} / {chapter.status.toUpperCase()}</span><div><button className="btn btn-ghost novel-text-button" disabled={!editorDirty || !!busy} onClick={() => void saveChapter({text:editor})}>{editorDirty ? 'Save changes' : 'Saved'} <Check size={14}/></button><button className="btn btn-primary btn-sm novel-primary novel-small" disabled={!!busy || editorDirty || chapter.status === 'complete'} onClick={() => void draft(false)}><AiGlyph size={14} busy={busy === 'draft'}/>{chapter.status === 'complete' ? 'Chapter complete' : chapter.status === 'summarizing' ? 'Finish chapter' : 'Write next segment'}</button></div></div>
        <div className="novel-editor-paper"><div className="novel-paper-label">REVERIE / {project.title.toUpperCase()}</div><h2>{chapter.title}</h2><textarea ref={editorRef} aria-label="Chapter editor" spellCheck readOnly={busy === 'draft' || busy === 'save-chapter'} value={editor} onChange={e => { setEditor(e.target.value); setEditorDirty(true); setProposal(''); }} onSelect={e => { const el = e.currentTarget; setSelection(el.value.slice(el.selectionStart, el.selectionEnd)); }} placeholder="The first line belongs to you. Write it, or ask Reverie to begin." onKeyDown={e => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); void saveChapter({text:editor}); } }}/><div className="novel-paper-footer"><span>{formatWords(novelWordCount(editor))} words</span><span>{editorDirty ? 'Unsaved changes' : 'Saved to manuscript'}</span></div></div>
        <div className="novel-editor-actions"><button className="btn btn-secondary novel-secondary" disabled={!!busy || editorDirty || chapter.status === 'complete'} onClick={() => void draft(true)}><Play size={15}/> Write full book</button><button className="btn btn-secondary novel-secondary" disabled={!!busy || !editor.trim() || editorDirty || proofDone} onClick={() => void proofread()}><AiGlyph size={15} busy={busy === 'proof'}/>{proofCursor ? 'Proofread next passage' : 'Proofread chapter'}</button><button className="btn btn-secondary novel-secondary" onClick={async () => { if (await canLeaveEditor()) setTab('book'); }}><Download size={15}/> Book design</button></div>
        <SoftReveal show={!edits.length && (proofCursor > 0 || proofDone) && busy !== 'proof'}><p className="novel-muted novel-proof-clear" role="status">{proofDone ? 'Chapter reviewed. Nothing left to apply.' : 'Nothing to change in that passage.'}</p></SoftReveal>
        <SoftReveal show={edits.length > 0}><div className="novel-feedback"><div className="novel-section-head"><div><span className="novel-overline">COPYEDIT</span><h3>{edits.length} suggested edits</h3></div><span>{proofDone ? 'Chapter reviewed' : 'More text to review'}</span></div>{edits.map((edit,i) => <div key={`${i}-${edit.find}`} className="novel-edit-card"><p><del>{edit.find}</del><span>→</span><ins>{edit.replace}</ins></p><small>{edit.reason}</small><button className="btn btn-ghost novel-text-button" onClick={() => applyEdit(edit)}>Apply suggestion <Check size={14}/></button></div>)}</div></SoftReveal>
        <div className="novel-revision"><div className="novel-section-head"><div><span className="novel-overline">LINE EDITOR</span><h3>Shape a passage with AI</h3></div><span>{selection ? `${formatWords(novelWordCount(selection))} words selected` : 'Select text in the chapter'}</span></div><p className="novel-muted">The suggestion stays separate until you accept it. Your original prose is always under your control.</p><div className="novel-revision-row"><input className="input" aria-label="Revision direction" value={revisionPrompt} onChange={e => setRevisionPrompt(e.target.value)} placeholder="Tighten the dialogue, deepen the tension, keep the facts…"/><button className="btn btn-secondary novel-secondary" disabled={!!busy || !selection || !revisionPrompt || editorDirty} onClick={() => void revise()}><AiGlyph size={15} busy={busy === 'revise'}/> Suggest</button></div><SoftReveal show={!!proposal}><div className="novel-proposal"><span className="novel-overline">PROPOSED REVISION</span><p>{proposal}</p><div><button className="btn btn-primary btn-sm novel-primary novel-small" onClick={acceptProposal}>Use this version</button><button className="btn btn-ghost novel-text-button" onClick={() => setProposal('')}>Discard</button></div></div></SoftReveal></div>
      </> : <div className="novel-empty"><PenLine size={24}/><strong>Outline your chapters first.</strong><button className="btn btn-secondary novel-secondary" onClick={() => setTab('outline')}>Open outline</button></div>}</div>
    </section>}

    {tab === 'book' && <section className="novel-panel novel-book-stage">
      <div className="novel-section-head novel-book-head"><div><span className="novel-overline">THE FINISHED OBJECT</span><h2>Make it a book.</h2><p>Choose a cover and set the page. These settings follow the manuscript into every format.</p></div><div className="novel-design-save"><span>{bookDirty ? 'Unsaved design changes' : 'Design saved'}</span><button className="btn btn-secondary novel-secondary" disabled={!bookDirty || !!busy} onClick={() => void saveBookSettings()}>Save design <Check size={14}/></button></div></div>
      <div className="novel-design-grid">
        <div className="novel-cover-design">
          <div className="novel-cover-preview" aria-busy={busy === 'cover' || undefined}>{project.cover ? <img src={`/api/novels/${project.id}/cover?v=${project.cover.updatedAt}`} key={project.cover.updatedAt} className="m-fade" alt="Book cover"/> : <div className="novel-cover-placeholder"><span>REVERIE ORIGINAL</span><strong>{bookCurrent.title}</strong><em>{bookCurrent.author}</em></div>}</div>
          <div className="novel-cover-controls"><div className="novel-cover-presets" aria-label="Cover designs">{coverPresets.map(preset => <button key={preset.name} type="button" disabled={!!busy || bookDirty} title={bookDirty ? 'Save your book settings first' : undefined} className="novel-cover-preset" onClick={() => void chooseCoverPreset(preset)} aria-label={`Use ${preset.name} cover`}><span style={{background:preset.background,color:preset.ink,borderColor:preset.accent}}><i style={{borderColor:preset.accent}}/><strong>Aa</strong></span><small>{preset.name}</small></button>)}</div><label className={`novel-secondary novel-upload${bookDirty ? ' is-disabled' : ''}`}><ImagePlus size={16}/> {project.cover ? 'Replace cover' : 'Choose cover'}<input type="file" accept="image/png,image/jpeg" disabled={!!busy || bookDirty} onChange={e => { const file=e.target.files?.[0]; if (file) void uploadCover(file); e.target.value=''; }}/></label><small>PNG or JPEG | portrait works best | up to 8 MB</small></div>
        </div>
        <div className="novel-design-settings">
          <div className="novel-form-grid"><label className="field-label">Title<input className="input" value={bookCurrent.title} onChange={e => setBookDraft({...bookCurrent,title:e.target.value})}/></label><label className="field-label">Author<input className="input" value={bookCurrent.author} onChange={e => setBookDraft({...bookCurrent,author:e.target.value})}/></label><label className="field-label novel-span-2">Subtitle<input className="input" value={bookCurrent.subtitle} onChange={e => setBookDraft({...bookCurrent,subtitle:e.target.value})}/></label></div>
          <div className="novel-typography"><span className="novel-overline">TYPE & PAGE</span><TypographyEditor value={bookCurrent.typography} onChange={typography => setBookDraft({...bookCurrent,typography})}/></div>
          <details className="novel-model-details"><summary>Writing model <span>{bookCurrent.model || (settings?.textConnection.provider === 'openrouter' ? settings.textConnection.model : 'Choose OpenRouter model')}</span></summary><ModelPicker provider="openrouter" kind="text" value={bookCurrent.model} onChange={model => setBookDraft({...bookCurrent,model})}/></details>
        </div>
      </div>
      <div className="novel-export"><div><span className="novel-overline">TAKE THE STORY WITH YOU</span><h3>{formatWords(bookWords)} words ready to travel.</h3><p>Export the current manuscript, including your edits and cover.</p></div><div>{(['pdf','epub','docx'] as const).map(format => <button key={format} className="btn btn-secondary novel-export-button" disabled={!!busy || !bookWords || docDirty || bookDirty} title={!bookWords ? 'Write a chapter first' : docDirty || bookDirty ? 'Save your changes first' : undefined} onClick={() => void exportBook(format)}><Download size={16}/><strong aria-live="polite">{busy === `export-${format}` ? 'Preparing…' : exported === format ? 'Downloaded' : format.toUpperCase()}</strong><ArrowRight size={15}/></button>)}</div></div>
      <div className="novel-document-section"><div className="novel-section-head"><div><span className="novel-overline">DOCUMENT EDITOR</span><h2>Set every page.</h2><p>Refine chapter typography, emphasis, headings, lists and quotation. Save the document before exporting.</p></div><label className="field-label novel-doc-select">Chapter<select className="input" value={docChapterNumber} disabled={docDirty} onChange={e => setDocChapterNumber(Number(e.target.value))}>{project.chapters.map(c => <option key={c.id} value={c.number}>{String(c.number).padStart(2,'0')} / {c.title}</option>)}</select></label></div>{project.chapters.find(c => c.number === docChapterNumber) ? <NovelDocumentEditor key={project.chapters.find(c => c.number === docChapterNumber)!.id} chapter={project.chapters.find(c => c.number === docChapterNumber)!} busy={!!busy} onDirtyChange={setDocDirty} onSave={saveDocument}/> : <div className="novel-empty">Build an outline to open the document editor.</div>}</div>
    </section>}
  </div>;
}

const WORKING_LABEL: Record<string, string> = {
  read: 'Reading source in small batches…',
  draft: 'Writing a chapter segment…',
  plan: 'Building your chapter outline…',
  proof: 'Proofreading this passage…',
  revise: 'Revising the selection…',
  cover: 'Updating the cover…',
  'export-pdf': 'Preparing your PDF…',
  'export-epub': 'Preparing your EPUB…',
  'export-docx': 'Preparing your DOCX…',
};

function ChapterOutline({ chapter, disabled, onSave, onOpen }: { chapter: NovelChapter; disabled: boolean; onSave: (patch: {title:string;brief:string;pov:string}) => void; onOpen: () => void }) {
  const [draft, setDraft] = useState({title:chapter.title,brief:chapter.brief,pov:chapter.pov});
  useEffect(() => setDraft({title:chapter.title,brief:chapter.brief,pov:chapter.pov}), [chapter.id,chapter.title,chapter.brief,chapter.pov]);
  const dirty = draft.title !== chapter.title || draft.brief !== chapter.brief || draft.pov !== chapter.pov;
  return <article className="novel-outline-card"><div className="novel-outline-number">{String(chapter.number).padStart(2,'0')}</div><div><input className="input novel-outline-title" value={draft.title} onChange={e => setDraft({...draft,title:e.target.value})} disabled={disabled} aria-label={`Chapter ${chapter.number} title`}/><textarea className="textarea" value={draft.brief} onChange={e => setDraft({...draft,brief:e.target.value})} disabled={disabled} rows={3} aria-label={`Chapter ${chapter.number} outline`}/><div className="novel-outline-foot"><input className="input" value={draft.pov} onChange={e => setDraft({...draft,pov:e.target.value})} disabled={disabled} aria-label="Point of view"/><span>{chapter.status}</span><button className="btn btn-ghost novel-text-button" disabled={!dirty || disabled} onClick={() => onSave(draft)}>Save</button><button className="btn btn-ghost novel-text-button" onClick={onOpen}>Open chapter <ArrowRight size={13}/></button></div></div></article>;
}

function TypographyEditor({ value, onChange }: { value: NovelTypography; onChange: (value: NovelTypography) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  function change(patch: Partial<NovelTypography>) { const next = {...draft,...patch}; setDraft(next); onChange(next); }
  return <div className="novel-form-grid"><label className="field-label">Body font<select className="input" value={draft.font} onChange={e => change({font:e.target.value as NovelTypography['font']})}><option value="serif">Classic serif</option><option value="modern">Modern serif</option><option value="sans">Clean sans</option></select></label><label className="field-label">Page size<select className="input" value={draft.pageSize} onChange={e => change({pageSize:e.target.value as NovelTypography['pageSize']})}><option value="a5">A5 book</option><option value="a4">A4</option><option value="letter">US Letter</option></select></label><label className="field-label">Type size, pt<input className="input" type="number" min="8" max="18" value={draft.fontSize} onChange={e => change({fontSize:Number(e.target.value)})}/></label><label className="field-label">Line height<input className="input" type="number" min="1.1" max="2.2" step="0.1" value={draft.lineHeight} onChange={e => change({lineHeight:Number(e.target.value)})}/></label><label className="field-label">Margins, mm<input className="input" type="number" min="10" max="35" value={draft.marginMm} onChange={e => change({marginMm:Number(e.target.value)})}/></label><label className="field-label">Paragraphs<select className="input" value={draft.paragraph} onChange={e => change({paragraph:e.target.value as NovelTypography['paragraph']})}><option value="indent">First line indent</option><option value="spaced">Space between</option></select></label><label className="field-label">Chapter titles<select className="input" value={draft.chapterAlign} onChange={e => change({chapterAlign:e.target.value as NovelTypography['chapterAlign']})}><option value="center">Centered</option><option value="left">Left aligned</option></select></label></div>;
}

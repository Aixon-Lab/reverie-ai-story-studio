import { useEffect, useState } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Underline from '@tiptap/extension-underline';
import TextAlign from '@tiptap/extension-text-align';
import Placeholder from '@tiptap/extension-placeholder';
import { AlignCenter, AlignLeft, AlignRight, Bold, Heading2, Italic, List, ListOrdered, Quote, Redo2, Save, Strikethrough, Underline as UnderlineIcon, Undo2 } from 'lucide-react';
import type { NovelChapter } from '@shared/novel';
import type { NovelDocNode } from '@shared/novelDoc';
import { proseToDoc, sanitizeNovelDoc } from '@shared/novelDoc';

export function NovelDocumentEditor({ chapter, busy, onSave, onDirtyChange }: {
  chapter: NovelChapter;
  busy: boolean;
  onSave: (document: NovelDocNode) => Promise<void>;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const editor = useEditor({
    extensions: [StarterKit, Underline, TextAlign.configure({ types: ['heading', 'paragraph'] }), Placeholder.configure({ placeholder: 'Begin writing…' })],
    content: chapter.document ?? proseToDoc(chapter.text),
    onUpdate: () => { setDirty(true); onDirtyChange(true); },
  });

  useEffect(() => {
    if (!editor || dirty) return;
    editor.commands.setContent(chapter.document ?? proseToDoc(chapter.text), { emitUpdate: false });
  }, [editor, chapter.id, chapter.updatedAt]);

  async function save() {
    if (!editor || !dirty) return;
    setSaving(true);
    try { await onSave(sanitizeNovelDoc(editor.getJSON())); setDirty(false); onDirtyChange(false); }
    catch { /* The workspace displays the save error and keeps this document dirty. */ }
    finally { setSaving(false); }
  }

  if (!editor) return <div className="novel-doc-loading">Opening document editor…</div>;
  const tools = [
    { name: 'Bold', icon: Bold, active: editor.isActive('bold'), run: () => editor.chain().focus().toggleBold().run() },
    { name: 'Italic', icon: Italic, active: editor.isActive('italic'), run: () => editor.chain().focus().toggleItalic().run() },
    { name: 'Underline', icon: UnderlineIcon, active: editor.isActive('underline'), run: () => editor.chain().focus().toggleUnderline().run() },
    { name: 'Strike', icon: Strikethrough, active: editor.isActive('strike'), run: () => editor.chain().focus().toggleStrike().run() },
    { name: 'Heading', icon: Heading2, active: editor.isActive('heading', { level: 2 }), run: () => editor.chain().focus().toggleHeading({ level: 2 }).run() },
    { name: 'Bulleted list', icon: List, active: editor.isActive('bulletList'), run: () => editor.chain().focus().toggleBulletList().run() },
    { name: 'Numbered list', icon: ListOrdered, active: editor.isActive('orderedList'), run: () => editor.chain().focus().toggleOrderedList().run() },
    { name: 'Quote', icon: Quote, active: editor.isActive('blockquote'), run: () => editor.chain().focus().toggleBlockquote().run() },
    { name: 'Align left', icon: AlignLeft, active: editor.isActive({ textAlign: 'left' }), run: () => editor.chain().focus().setTextAlign('left').run() },
    { name: 'Center', icon: AlignCenter, active: editor.isActive({ textAlign: 'center' }), run: () => editor.chain().focus().setTextAlign('center').run() },
    { name: 'Align right', icon: AlignRight, active: editor.isActive({ textAlign: 'right' }), run: () => editor.chain().focus().setTextAlign('right').run() },
  ];
  return <div className="novel-doc-editor" onKeyDown={event => { if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); if (!busy) void save(); } }}>
    <div className="novel-doc-toolbar" role="toolbar" aria-label="Document formatting">
      {tools.map(tool => <button key={tool.name} type="button" title={tool.name} aria-label={tool.name} aria-pressed={tool.active} onClick={tool.run}><tool.icon size={16}/></button>)}
      <span className="novel-doc-toolbar-divider"/>
      <button type="button" title="Undo" aria-label="Undo" onClick={() => editor.chain().focus().undo().run()}><Undo2 size={16}/></button>
      <button type="button" title="Redo" aria-label="Redo" onClick={() => editor.chain().focus().redo().run()}><Redo2 size={16}/></button>
      <button className="novel-doc-save" disabled={!dirty || saving || busy} onClick={() => void save()}><Save size={15}/>{saving ? 'Saving…' : dirty ? 'Save document' : 'Saved'}</button>
    </div>
    <EditorContent editor={editor}/>
    <div className="novel-doc-foot"><span>Rich text is saved with this chapter and carried into EPUB and DOCX.</span><span>{dirty ? 'Unsaved changes' : 'Saved'}</span></div>
  </div>;
}

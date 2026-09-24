import JSZip from 'jszip';
import PDFDocument from 'pdfkit';
import { AlignmentType, Document, HeadingLevel, ImageRun, Packer, Paragraph, TextRun } from 'docx';
import type { NovelChapter, NovelProject, NovelTypography } from '../../shared/novel';
import { normalizeTypography } from '../../shared/novel';
import type { NovelDocNode } from '../../shared/novelDoc';
import { novelDocHtml } from '../../shared/novelDoc';

type Format = 'pdf' | 'epub' | 'docx';
const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const paragraphs = (s: string) => s.trim().split(/\n\s*\n/).map(p => p.trim()).filter(Boolean);
const chapters = (p: NovelProject) => p.chapters.filter(c => c.text.trim()).sort((a, b) => a.number - b.number);
const fontFamily = (t: NovelTypography) => t.font === 'sans' ? 'Arial, Helvetica, sans-serif' : t.font === 'modern' ? 'Palatino, Georgia, serif' : 'Georgia, Times New Roman, serif';
const docxFont = (t: NovelTypography) => t.font === 'sans' ? 'Arial' : t.font === 'modern' ? 'Palatino Linotype' : 'Georgia';
const pdfFont = (t: NovelTypography) => t.font === 'sans' ? 'Helvetica' : 'Times-Roman';

function css(t: NovelTypography): string {
  return `body{font-family:${fontFamily(t)};font-size:${t.fontSize}pt;line-height:${t.lineHeight};color:#24211e;margin:0 auto;max-width:40em;padding:5%;}
h1,h2{font-weight:normal;line-height:1.2;}h1{text-align:center;margin:18% 0 1em;font-size:2.3em;}h2{text-align:${t.chapterAlign};font-size:1.7em;margin:2em 0 1.5em;break-before:page;}
.byline{text-align:center;letter-spacing:.12em;text-transform:uppercase;font-size:.8em}.chapter p{margin:${t.paragraph === 'spaced' ? '0 0 .8em' : '0'};text-indent:${t.paragraph === 'indent' ? '1.4em' : '0'};}
.chapter p:first-child{text-indent:0}.cover{display:block;max-width:100%;max-height:90vh;margin:0 auto;object-fit:contain}.subtitle{text-align:center;font-style:italic}
.chapter h1,.chapter h2,.chapter h3{break-before:auto;text-align:left;margin:1.2em 0 .5em}.chapter blockquote{border-left:2px solid #777;padding-left:1em;font-style:italic}.chapter ul,.chapter ol{padding-left:1.5em}.chapter hr{border:0;border-top:1px solid #888;margin:1.5em auto;width:25%}
@page{margin:${t.marginMm}mm}`;
}

function chapterXhtml(chapter: NovelChapter, t: NovelTypography): string {
  const body = chapter.document ? novelDocHtml(chapter.document) : paragraphs(chapter.text).map(p => `<p>${xml(p).replace(/\n/g, '<br/>')}</p>`).join('\n');
  return `<?xml version="1.0" encoding="utf-8"?>\n<html xmlns="http://www.w3.org/1999/xhtml"><head><title>${xml(chapter.title)}</title><link rel="stylesheet" type="text/css" href="style.css"/></head><body><h2>Chapter ${chapter.number}: ${xml(chapter.title)}</h2><div class="chapter">${body}</div></body></html>`;
}

async function epub(project: NovelProject, cover?: Buffer): Promise<Buffer> {
  const t = normalizeTypography(project.typography);
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  zip.file('META-INF/container.xml', `<?xml version="1.0" encoding="UTF-8"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`);
  zip.file('OEBPS/style.css', css(t));
  const rows = chapters(project);
  const coverExt = project.cover?.mime === 'image/png' ? 'png' : 'jpg';
  if (cover) zip.file(`OEBPS/cover.${coverExt}`, cover);
  zip.file('OEBPS/title.xhtml', `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>${xml(project.title)}</title><link rel="stylesheet" type="text/css" href="style.css"/></head><body>${cover ? `<img class="cover" src="cover.${coverExt}" alt="Cover"/>` : ''}<h1>${xml(project.title)}</h1>${project.subtitle ? `<p class="subtitle">${xml(project.subtitle)}</p>` : ''}<p class="byline">${xml(project.author)}</p></body></html>`);
  rows.forEach(c => zip.file(`OEBPS/chapter-${c.number}.xhtml`, chapterXhtml(c, t)));
  zip.file('OEBPS/nav.xhtml', `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Contents</title></head><body><nav epub:type="toc"><h1>Contents</h1><ol>${rows.map(c => `<li><a href="chapter-${c.number}.xhtml">Chapter ${c.number}: ${xml(c.title)}</a></li>`).join('')}</ol></nav></body></html>`);
  const manifest = rows.map(c => `<item id="chapter-${c.number}" href="chapter-${c.number}.xhtml" media-type="application/xhtml+xml"/>`).join('');
  const spine = rows.map(c => `<itemref idref="chapter-${c.number}"/>`).join('');
  zip.file('OEBPS/content.opf', `<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="bookid">urn:uuid:${project.id}</dc:identifier><dc:title>${xml(project.title)}</dc:title><dc:creator>${xml(project.author)}</dc:creator><dc:language>en</dc:language><meta property="dcterms:modified">${new Date().toISOString().replace(/\.\d+Z$/, 'Z')}</meta></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="css" href="style.css" media-type="text/css"/><item id="title" href="title.xhtml" media-type="application/xhtml+xml"/>${cover ? `<item id="cover" href="cover.${coverExt}" media-type="${project.cover?.mime}" properties="cover-image"/>` : ''}${manifest}</manifest><spine><itemref idref="title"/>${spine}</spine></package>`);
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } });
}

async function docx(project: NovelProject, cover?: Buffer): Promise<Buffer> {
  const t = normalizeTypography(project.typography);
  const children: Paragraph[] = [];
  if (cover) children.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [new ImageRun({ data: cover, type: project.cover?.mime === 'image/png' ? 'png' : 'jpg', transformation: { width: 430, height: 645 } })] }));
  children.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 1000, after: 280 }, children: [new TextRun({ text: project.title, bold: true, size: 44, font: docxFont(t) })] }));
  if (project.subtitle) children.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: project.subtitle, italics: true, size: 26, font: docxFont(t) })] }));
  children.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 800 }, children: [new TextRun({ text: project.author, size: 22, font: docxFont(t) })] }));
  for (const c of chapters(project)) {
    children.push(new Paragraph({ heading: HeadingLevel.HEADING_1, pageBreakBefore: true,
      alignment: t.chapterAlign === 'center' ? AlignmentType.CENTER : AlignmentType.LEFT,
      spacing: { after: 500 }, children: [new TextRun({ text: `Chapter ${c.number}: ${c.title}`, size: 34, font: docxFont(t) })] }));
    if (c.document) {
      let index = 0;
      const runs = (node: NovelDocNode): TextRun[] => {
        if (node.type === 'text') {
          const marks = new Set((node.marks ?? []).map(m => m.type));
          return [new TextRun({ text: node.text ?? '', bold: marks.has('bold'), italics: marks.has('italic'), strike: marks.has('strike'),
            underline: marks.has('underline') ? {} : undefined, size: Math.round(t.fontSize * 2), font: docxFont(t) })];
        }
        if (node.type === 'hardBreak') return [new TextRun({ break: 1 })];
        return (node.content ?? []).flatMap(runs);
      };
      const walk = (node: NovelDocNode, prefix = ''): void => {
        if (node.type === 'paragraph' || node.type === 'heading') {
          children.push(new Paragraph({
            heading: node.type === 'heading' ? HeadingLevel.HEADING_2 : undefined,
            alignment: node.attrs?.textAlign === 'center' ? AlignmentType.CENTER : node.attrs?.textAlign === 'right' ? AlignmentType.RIGHT : AlignmentType.LEFT,
            spacing: { line: Math.round(t.lineHeight * 240), after: node.type === 'heading' || t.paragraph === 'spaced' ? 160 : 0 },
            indent: t.paragraph === 'indent' && index > 0 && node.type === 'paragraph' ? { firstLine: 420 } : undefined,
            children: [...(prefix ? [new TextRun({ text: prefix, size: Math.round(t.fontSize * 2), font: docxFont(t) })] : []), ...runs(node)],
          }));
          index++;
        } else if (node.type === 'horizontalRule') {
          children.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: '* * *', font: docxFont(t) })] }));
        } else if (node.type === 'bulletList' || node.type === 'orderedList') {
          (node.content ?? []).forEach((child, i) => walk(child, node.type === 'bulletList' ? '• ' : `${i + 1}. `));
        } else (node.content ?? []).forEach(child => walk(child, prefix));
      };
      walk(c.document);
    } else {
      paragraphs(c.text).forEach((p, i) => children.push(new Paragraph({
        spacing: { line: Math.round(t.lineHeight * 240), after: t.paragraph === 'spaced' ? 160 : 0 },
        indent: t.paragraph === 'indent' && i > 0 ? { firstLine: 420 } : undefined,
        children: [new TextRun({ text: p.replace(/\n/g, ' '), size: Math.round(t.fontSize * 2), font: docxFont(t) })],
      })));
    }
  }
  const twips = Math.round(t.marginMm * 56.6929);
  const document = new Document({ sections: [{ properties: { page: {
    size: t.pageSize === 'a5' ? { width: 8391, height: 11906 } : t.pageSize === 'a4' ? { width: 11906, height: 16838 } : { width: 12240, height: 15840 },
    margin: { top: twips, bottom: twips, left: twips, right: twips },
  } }, children }] });
  return Packer.toBuffer(document);
}

async function pdf(project: NovelProject, cover?: Buffer): Promise<Buffer> {
  const t = normalizeTypography(project.typography);
  const size = t.pageSize === 'letter' ? 'LETTER' : t.pageSize === 'a4' ? 'A4' : 'A5';
  const margin = t.marginMm * 72 / 25.4;
  const doc = new PDFDocument({ size, margin, bufferPages: true, info: { Title: project.title, Author: project.author } });
  const chunks: Buffer[] = [];
  doc.on('data', c => chunks.push(Buffer.from(c)));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  const width = doc.page.width - 2 * margin;
  if (cover) {
    try { doc.image(cover, margin, margin, { fit: [width, doc.page.height - 2 * margin], align: 'center', valign: 'center' }); }
    catch { /* Corrupt image can still yield a readable manuscript. */ }
    doc.addPage();
  }
  doc.font(pdfFont(t)).fontSize(27).text(project.title, { align: 'center', width });
  if (project.subtitle) doc.moveDown().fontSize(14).text(project.subtitle, { align: 'center', width });
  doc.moveDown(2).fontSize(11).text(project.author, { align: 'center', width });
  for (const c of chapters(project)) {
    doc.addPage();
    doc.font(pdfFont(t)).fontSize(19).text(`Chapter ${c.number}: ${c.title}`, { align: t.chapterAlign, width, lineGap: 3 });
    doc.moveDown(1.5);
    doc.font(pdfFont(t)).fontSize(t.fontSize);
    let paragraphIndex = 0;
    const printParagraph = (text: string, kind: 'body' | 'heading' | 'quote' | 'list' = 'body') => {
      if (!text.trim()) return;
      const heading = kind === 'heading';
      doc.font(heading ? (t.font === 'sans' ? 'Helvetica-Bold' : 'Times-Bold') : kind === 'quote' ? (t.font === 'sans' ? 'Helvetica-Oblique' : 'Times-Italic') : pdfFont(t))
        .fontSize(heading ? t.fontSize * 1.28 : t.fontSize)
        .text(text.replace(/\n/g, ' '), {
          width, align: heading ? 'left' : 'justify',
          lineGap: Math.max(0, Math.round((t.lineHeight - 1) * t.fontSize)),
          indent: kind === 'body' && t.paragraph === 'indent' && paragraphIndex > 0 ? t.fontSize * 1.5 : 0,
          paragraphGap: heading ? t.fontSize : t.paragraph === 'spaced' ? t.fontSize * .8 : t.fontSize * .18,
        });
      doc.font(pdfFont(t)).fontSize(t.fontSize);
      paragraphIndex++;
    };
    if (c.document) {
      const inline = (node: NovelDocNode): string => node.type === 'text' ? node.text ?? '' : node.type === 'hardBreak' ? '\n' : (node.content ?? []).map(inline).join('');
      const walk = (node: NovelDocNode, prefix = '', kind: 'body' | 'heading' | 'quote' | 'list' = 'body'): void => {
        if (node.type === 'paragraph' || node.type === 'heading') printParagraph(prefix + inline(node), node.type === 'heading' ? 'heading' : kind);
        else if (node.type === 'horizontalRule') printParagraph('*  *  *', 'heading');
        else if (node.type === 'bulletList' || node.type === 'orderedList') (node.content ?? []).forEach((child, i) => walk(child, node.type === 'bulletList' ? '•  ' : `${i + 1}.  `, 'list'));
        else if (node.type === 'blockquote') (node.content ?? []).forEach(child => walk(child, '', 'quote'));
        else (node.content ?? []).forEach(child => walk(child, prefix, kind));
      };
      walk(c.document);
    } else paragraphs(c.text).forEach(p => printParagraph(p));
  }
  const range = doc.bufferedPageRange();
  for (let i = 1; i < range.count; i++) {
    doc.switchToPage(i);
    doc.font(pdfFont(t)).fontSize(8).fillColor('#777777')
      .text(String(i), margin, doc.page.height - margin + 8, { width, align: 'center', lineBreak: false });
  }
  doc.end();
  return done;
}

export async function buildNovelExport(project: NovelProject, format: Format, cover?: Buffer): Promise<{ bytes: Buffer; mime: string }> {
  if (format === 'epub') return { bytes: await epub(project, cover), mime: 'application/epub+zip' };
  if (format === 'docx') return { bytes: await docx(project, cover), mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' };
  return { bytes: await pdf(project, cover), mime: 'application/pdf' };
}

import { MarkdownModel, renderHtmlBody } from '@puffinote/markdown';
import { TextDocument } from '@puffinote/text';
import { isPictureToken, pictureRef } from './reveal.ts';

/*
 * What Copy and Cut put on the clipboard besides the Markdown source (PRD §10.1): the selection as formatted
 * text, rendered as Export to HTML renders it.
 */

/** The selection's formatted copy, its pictures still links: the shell swaps in the pictures themselves. */
export function selectionHtml(markdown: string): string {
  return renderHtmlBody(TextDocument.fromString(markdown));
}

/** Whether `markdown` shows a picture: an image link or a wiki embed, outside code. */
export function showsPictures(markdown: string): boolean {
  if (!markdown.includes('![')) return false;
  const model = MarkdownModel.build(TextDocument.fromString(markdown));
  return model.allTokens().some((t) => t.type === 'imageUrl' || t.type === 'embed');
}

/**
 * The picture `markdown` is, when it is one picture and nothing else but blank space: its link as written,
 * or `[[name]]` for a wiki embed. Copy then puts the picture itself on the clipboard too (PRD §10.1).
 */
export function onlyPicture(markdown: string): string | null {
  const text = markdown.trim();
  if (!text.startsWith('![')) return null;
  const doc = TextDocument.fromString(text);
  const tokens = MarkdownModel.build(doc).allTokens();
  const pictures = tokens.filter(isPictureToken);
  if (pictures.length !== 1) return null;
  const node = pictures[0]!.node;
  const mine = tokens.filter((t) => t.node === node);
  const start = Math.min(...mine.map((t) => t.start));
  const end = Math.max(...mine.map((t) => t.start + t.length));
  return start === 0 && end === text.length ? pictureRef(pictures[0]!, doc) : null;
}

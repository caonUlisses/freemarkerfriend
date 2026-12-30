import { TemplateAnalysis } from './parser';

export interface HtmlClassContext {
  /** Start of the class token being edited. */
  replaceStart: number;
  /** End of the class token being edited. */
  replaceEnd: number;
}

export interface HtmlAttributeContext {
  tagName: string;
  attributeName: string;
  valueStart: number;
  valueEnd: number;
  value: string;
  /** Start of the token being edited inside the attribute value. */
  replaceStart: number;
  /** End of the token being edited inside the attribute value. */
  replaceEnd: number;
}

function parseHtmlAttributes(raw: string): Record<string, string> {
  const attributes: Record<string, string> = {};
  let i = 0;
  while (i < raw.length) {
    while (i < raw.length && /[\s/]/.test(raw[i])) i++;
    if (i >= raw.length) break;
    const nameStart = i;
    while (i < raw.length && !/[\s=/>]/.test(raw[i])) i++;
    const name = raw.slice(nameStart, i).toLowerCase();
    if (!name) {
      i++;
      continue;
    }
    while (i < raw.length && /\s/.test(raw[i])) i++;
    let value = '';
    if (raw[i] === '=') {
      i++;
      while (i < raw.length && /\s/.test(raw[i])) i++;
      if (raw[i] === '"' || raw[i] === "'") {
        const quote = raw[i++];
        const valueStart = i;
        while (i < raw.length && raw[i] !== quote) i++;
        value = raw.slice(valueStart, i);
        if (i < raw.length) i++;
      } else {
        const valueStart = i;
        while (i < raw.length && !/[\s>]/.test(raw[i])) i++;
        value = raw.slice(valueStart, i);
      }
    }
    if (!(name in attributes)) attributes[name] = value;
  }
  return attributes;
}

function isCommentStart(text: string, i: number): 'html' | 'ftl' | 'square' | undefined {
  if (text.startsWith('<!--', i)) return 'html';
  if (text.startsWith('<#--', i)) return 'ftl';
  if (text.startsWith('[#--', i)) return 'square';
  return undefined;
}

/** Extracts local or remote stylesheet href values from `<link>` tags. */
export function extractStylesheetHrefs(text: string): string[] {
  const hrefs: string[] = [];
  let i = 0;
  while (i < text.length) {
    const comment = isCommentStart(text, i);
    if (comment) {
      const closer = comment === 'square' ? '--]' : '-->';
      const end = text.indexOf(closer, i + 4);
      i = end === -1 ? text.length : end + closer.length;
      continue;
    }
    if (text[i] !== '<' || !/^<link(?=[\s/>])/i.test(text.slice(i, i + 6))) {
      i++;
      continue;
    }
    let j = i + 5;
    let quote: string | undefined;
    while (j < text.length) {
      const ch = text[j];
      if (quote) {
        if (ch === quote) quote = undefined;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        break;
      }
      j++;
    }
    if (j >= text.length) break;
    const attributes = parseHtmlAttributes(text.slice(i + 5, j));
    const rel = (attributes.rel ?? '').toLowerCase().split(/\s+/).filter(Boolean);
    if (rel.includes('stylesheet') && attributes.href) {
      const href = attributes.href.trim();
      if (href) hrefs.push(href);
    }
    i = j + 1;
  }
  return hrefs;
}

function maskFtlConstructs(text: string, analysis: TemplateAnalysis): string {
  const chars = text.split('');
  const mask = (start: number, end: number): void => {
    for (let i = Math.max(0, start); i < Math.min(end, chars.length); i++) {
      if (chars[i] !== '\n' && chars[i] !== '\r') chars[i] = ' ';
    }
  };
  for (const tag of analysis.tags) mask(tag.start, tag.end);
  for (const interpolation of analysis.interpolations) mask(interpolation.start, interpolation.end);
  return chars.join('');
}

/** Returns the attribute/value context when the cursor is inside an HTML attribute value. */
export function htmlAttributeContextAt(
  text: string,
  offset: number,
  analysis?: TemplateAnalysis
): HtmlAttributeContext | undefined {
  const masked = analysis ? maskFtlConstructs(text, analysis) : text;
  let i = 0;
  while (i < masked.length && i <= offset) {
    if (masked.startsWith('<!--', i)) {
      const end = masked.indexOf('-->', i + 4);
      const after = end === -1 ? masked.length : end + 3;
      if (offset >= i && offset < after) return undefined;
      i = after;
      continue;
    }
    if (masked[i] !== '<') {
      i++;
      continue;
    }
    const next = masked[i + 1];
    if (next === '!' || next === '?' || next === '/') {
      const end = masked.indexOf('>', i + 2);
      const after = end === -1 ? masked.length : end + 1;
      if (offset >= i && offset < after) return undefined;
      i = after;
      continue;
    }
    if (!/[A-Za-z]/.test(next ?? '')) {
      i++;
      continue;
    }

    const tagStart = i;
    let j = i + 1;
    while (j < masked.length && /[\w:-]/.test(masked[j])) j++;
    const tagName = masked.slice(i + 1, j).toLowerCase();
    let selfClosing = false;
    let tagClosed = false;

    while (j < masked.length) {
      while (j < masked.length && /\s/.test(masked[j])) j++;
      if (j >= masked.length) break;
      if (masked[j] === '>') {
        j++;
        tagClosed = true;
        break;
      }
      if (masked[j] === '/' && masked[j + 1] === '>') {
        j += 2;
        selfClosing = true;
        tagClosed = true;
        break;
      }
      if (masked[j] === '/') {
        j++;
        continue;
      }
      const attrStart = j;
      while (j < masked.length && !/[\s=/>]/.test(masked[j])) j++;
      if (j === attrStart) {
        j++;
        continue;
      }
      const attrName = masked.slice(attrStart, j).toLowerCase();
      while (j < masked.length && /\s/.test(masked[j])) j++;
      let valueStart = -1;
      let valueEnd = -1;
      if (masked[j] === '=') {
        j++;
        while (j < masked.length && /\s/.test(masked[j])) j++;
        if (masked[j] === '"' || masked[j] === "'") {
          const quote = masked[j++];
          valueStart = j;
          while (j < masked.length && masked[j] !== quote) j++;
          valueEnd = j;
          if (j < masked.length) j++;
        } else {
          valueStart = j;
          while (j < masked.length && !/[\s>]/.test(masked[j])) j++;
          valueEnd = j;
        }
      }
      if (valueStart !== -1 && offset >= valueStart && offset <= valueEnd) {
        let replaceStart = offset;
        while (replaceStart > valueStart && !/\s/.test(masked[replaceStart - 1])) replaceStart--;
        let replaceEnd = offset;
        while (replaceEnd < valueEnd && !/\s/.test(masked[replaceEnd])) replaceEnd++;
        return {
          tagName,
          attributeName: attrName,
          valueStart,
          valueEnd,
          value: text.slice(valueStart, valueEnd),
          replaceStart,
          replaceEnd
        };
      }
    }

    if (offset >= tagStart && (!tagClosed || offset < j)) {
      return undefined;
    }

    if (tagClosed && !selfClosing && (tagName === 'script' || tagName === 'style')) {
      const close = new RegExp(`</\\s*${tagName}(?=[\\s>])`, 'i');
      const match = close.exec(masked.slice(j));
      if (match) {
        const closeStart = j + match.index;
        const gt = masked.indexOf('>', closeStart);
        const end = gt === -1 ? masked.length : gt + 1;
        if (offset >= j && offset < end) return undefined;
        i = end;
        continue;
      }
      if (offset >= j) return undefined;
    }

    i = Math.max(i + 1, j);
  }
  return undefined;
}

/** Returns the class token context when the cursor is inside an HTML class attribute value. */
export function htmlClassContextAt(
  text: string,
  offset: number,
  analysis?: TemplateAnalysis
): HtmlClassContext | undefined {
  const context = htmlAttributeContextAt(text, offset, analysis);
  if (!context || context.attributeName !== 'class') return undefined;
  return { replaceStart: context.replaceStart, replaceEnd: context.replaceEnd };
}

export interface HtmlAnchorHref {
  tagStart: number;
  tagEnd: number;
  value: string;
  valueStart: number;
  valueEnd: number;
}

/** Finds all `<a href="...">` attributes with their source positions. */
export function findAnchorHrefs(text: string, analysis?: TemplateAnalysis): HtmlAnchorHref[] {
  const masked = analysis ? maskFtlConstructs(text, analysis) : text;
  const anchors: HtmlAnchorHref[] = [];
  let i = 0;
  while (i < masked.length) {
    if (masked.startsWith('<!--', i)) {
      const end = masked.indexOf('-->', i + 4);
      i = end === -1 ? masked.length : end + 3;
      continue;
    }
    if (masked[i] !== '<') {
      i++;
      continue;
    }
    const next = masked[i + 1];
    if (next === '!' || next === '?' || next === '/') {
      const end = masked.indexOf('>', i + 2);
      i = end === -1 ? masked.length : end + 1;
      continue;
    }
    if (!/[A-Za-z]/.test(next ?? '')) {
      i++;
      continue;
    }

    const tagStart = i;
    let j = i + 1;
    while (j < masked.length && /[\w:-]/.test(masked[j])) j++;
    const tagName = masked.slice(i + 1, j).toLowerCase();
    let hrefStart = -1;
    let hrefEnd = -1;
    let selfClosing = false;
    let tagClosed = false;

    while (j < masked.length) {
      while (j < masked.length && /\s/.test(masked[j])) j++;
      if (j >= masked.length) break;
      if (masked[j] === '>') {
        j++;
        tagClosed = true;
        break;
      }
      if (masked[j] === '/' && masked[j + 1] === '>') {
        j += 2;
        selfClosing = true;
        tagClosed = true;
        break;
      }
      if (masked[j] === '/') {
        j++;
        continue;
      }
      const attrStart = j;
      while (j < masked.length && !/[\s=/>]/.test(masked[j])) j++;
      if (j === attrStart) {
        j++;
        continue;
      }
      const attrName = masked.slice(attrStart, j).toLowerCase();
      while (j < masked.length && /\s/.test(masked[j])) j++;
      let valueStart = -1;
      let valueEnd = -1;
      if (masked[j] === '=') {
        j++;
        while (j < masked.length && /\s/.test(masked[j])) j++;
        if (masked[j] === '"' || masked[j] === "'") {
          const quote = masked[j++];
          valueStart = j;
          while (j < masked.length && masked[j] !== quote) j++;
          valueEnd = j;
          if (j < masked.length) j++;
        } else {
          valueStart = j;
          while (j < masked.length && !/[\s>]/.test(masked[j])) j++;
          valueEnd = j;
        }
      }
      if (attrName === 'href' && hrefStart === -1 && valueStart !== -1) {
        hrefStart = valueStart;
        hrefEnd = valueEnd;
      }
    }

    if (tagClosed && tagName === 'a' && hrefStart !== -1) {
      anchors.push({
        tagStart,
        tagEnd: j,
        value: text.slice(hrefStart, hrefEnd),
        valueStart: hrefStart,
        valueEnd: hrefEnd
      });
    }

    if (tagClosed && !selfClosing && (tagName === 'script' || tagName === 'style')) {
      const close = new RegExp(`</\\s*${tagName}(?=[\\s>])`, 'i');
      const match = close.exec(masked.slice(j));
      if (match) {
        const closeStart = j + match.index;
        const gt = masked.indexOf('>', closeStart);
        i = gt === -1 ? masked.length : gt + 1;
        continue;
      }
    }

    i = Math.max(i + 1, j);
  }
  return anchors;
}

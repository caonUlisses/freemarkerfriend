import { SyntaxSettings } from './syntax';
import { NON_BLOCK_DIRECTIVES, TagInfo, parseTemplate } from './parser';

export interface FormatLineRange {
  /** First line to format (0-based, inclusive). */
  startLine: number;
  /** Last line to format (0-based, inclusive). */
  endLine: number;
}

export interface FormatOptions {
  tabSize: number;
  insertSpaces: boolean;
  /** Also indent HTML elements outside FreeMarker directives. Defaults to true. */
  indentHtml?: boolean;
  range?: FormatLineRange;
}

export interface FormatEdit {
  /** Start offset in the original document. */
  start: number;
  /** Exclusive end offset in the original document. */
  end: number;
  newText: string;
}

type EventKind = 'ftlOpen' | 'ftlClose' | 'ftlMiddle' | 'htmlOpen' | 'htmlClose';

interface FormatEvent {
  kind: EventKind;
  name: string;
  start: number;
  end: number;
}

interface HiddenSpan {
  start: number;
  end: number;
}

type PreserveRule =
  | { kind: 'construct'; start: number; end: number }
  | { kind: 'content'; start: number; end: number };

interface StackEntry {
  kind: 'ftl' | 'html';
  name: string;
}

const MIDDLE_DIRECTIVES = new Set([
  'else', 'elseif', 'case', 'default', 'recover', 'fallback'
]);

const SENSITIVE_HTML_TAGS = new Set(['pre', 'textarea', 'script', 'style']);

const VOID_HTML_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta',
  'param', 'source', 'track', 'wbr', 'command', 'keygen'
]);

const P_CLOSING_OPENERS = new Set([
  'address', 'article', 'aside', 'blockquote', 'details', 'div', 'dl', 'fieldset',
  'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'header', 'hr', 'main', 'menu', 'nav', 'ol', 'p', 'pre', 'section', 'table', 'ul'
]);

function maskRange(chars: string[], start: number, end: number): void {
  for (let i = Math.max(0, start); i < Math.min(end, chars.length); i++) {
    if (chars[i] !== '\n' && chars[i] !== '\r') chars[i] = ' ';
  }
}

function lineIndexAt(starts: number[], lineCount: number, offset: number): number {
  if (!lineCount) return 0;
  if (offset <= 0) return 0;
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (starts[mid] <= offset) low = mid;
    else high = mid - 1;
  }
  return Math.min(low, lineCount - 1);
}

function findTagEnd(text: string, from: number): number {
  let quote: string | undefined;
  for (let i = from; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === quote) quote = undefined;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '<') return -1;
    if (ch === '>') return i;
  }
  return -1;
}

function findSensitiveClose(
  text: string,
  from: number,
  tagName: string
): { start: number; end: number } | undefined {
  const pattern = new RegExp(`</\\s*${tagName}(?=[\\s>])`, 'gi');
  pattern.lastIndex = from;
  const match = pattern.exec(text);
  if (!match) return undefined;
  const gt = findTagEnd(text, match.index + match[0].length);
  if (gt === -1) return undefined;
  return { start: match.index, end: gt + 1 };
}

function scanHtml(
  masked: string,
  indentHtml: boolean,
  events: FormatEvent[],
  hiddenSpans: HiddenSpan[],
  preserveRules: PreserveRule[]
): void {
  let i = 0;
  while (i < masked.length) {
    const lt = masked.indexOf('<', i);
    if (lt === -1) break;

    if (masked.startsWith('<!--', lt)) {
      const close = masked.indexOf('-->', lt + 4);
      const end = close === -1 ? masked.length : close + 3;
      hiddenSpans.push({ start: lt, end });
      preserveRules.push({ kind: 'construct', start: lt, end });
      i = end;
      continue;
    }

    if (masked.startsWith('<![CDATA[', lt)) {
      const close = masked.indexOf(']]>', lt + 9);
      i = close === -1 ? masked.length : close + 3;
      continue;
    }

    if (masked.startsWith('<!', lt) || masked.startsWith('<?', lt)) {
      const end = masked.indexOf('>', lt + 2);
      i = end === -1 ? masked.length : end + 1;
      continue;
    }

    if (masked[lt + 1] === '/') {
      const match = /^<\/\s*([A-Za-z][\w:-]*)/.exec(masked.slice(lt, lt + 80));
      if (!match) {
        i = lt + 1;
        continue;
      }
      const name = match[1].toLowerCase();
      const gt = findTagEnd(masked, lt + match[0].length);
      if (gt === -1) {
        i = lt + 1;
        continue;
      }
      const end = gt + 1;
      if (indentHtml && !VOID_HTML_TAGS.has(name)) {
        events.push({ kind: 'htmlClose', name, start: lt, end });
      }
      if (masked.slice(lt, end).includes('\n') || masked.slice(lt, end).includes('\r')) {
        preserveRules.push({ kind: 'construct', start: lt, end });
      }
      i = end;
      continue;
    }

    if (!/[A-Za-z]/.test(masked[lt + 1] ?? '')) {
      i = lt + 1;
      continue;
    }

    const match = /^<([A-Za-z][\w:-]*)/.exec(masked.slice(lt, lt + 80));
    if (!match) {
      i = lt + 1;
      continue;
    }
    const name = match[1].toLowerCase();
    const gt = findTagEnd(masked, lt + match[0].length);
    if (gt === -1) {
      i = lt + 1;
      continue;
    }
    const end = gt + 1;
    let k = gt - 1;
    while (k > lt && /\s/.test(masked[k])) k--;
    const selfClosing = masked[k] === '/';
    const isVoid = selfClosing || VOID_HTML_TAGS.has(name);

    if (!isVoid && SENSITIVE_HTML_TAGS.has(name)) {
      const close = findSensitiveClose(masked, end, name);
      if (close) {
        if (indentHtml) {
          events.push({ kind: 'htmlOpen', name, start: lt, end });
          events.push({ kind: 'htmlClose', name, start: close.start, end: close.end });
        }
        const openText = masked.slice(lt, end);
        if (openText.includes('\n') || openText.includes('\r')) {
          preserveRules.push({ kind: 'construct', start: lt, end });
        }
        const closeText = masked.slice(close.start, close.end);
        if (closeText.includes('\n') || closeText.includes('\r')) {
          preserveRules.push({ kind: 'construct', start: close.start, end: close.end });
        }
        hiddenSpans.push({ start: end, end: close.start });
        preserveRules.push({ kind: 'content', start: end, end: close.start });
        i = close.end;
        continue;
      }
    }

    if (!isVoid && indentHtml) {
      events.push({ kind: 'htmlOpen', name, start: lt, end });
    }
    if (masked.slice(lt, end).includes('\n') || masked.slice(lt, end).includes('\r')) {
      preserveRules.push({ kind: 'construct', start: lt, end });
    }
    i = end;
  }
}

function isInsideSpan(spans: HiddenSpan[], offset: number): boolean {
  return spans.some(span => offset >= span.start && offset < span.end);
}

function pushFtlEvent(events: FormatEvent[], tag: TagInfo): void {
  if (tag.incomplete || tag.kind === 'comment') return;
  if (tag.kind === 'directive' || tag.kind === 'macroCall') {
    if (tag.selfClosing) return;
    if (tag.kind === 'directive') {
      if (MIDDLE_DIRECTIVES.has(tag.name)) {
        events.push({ kind: 'ftlMiddle', name: tag.name, start: tag.start, end: tag.end });
        return;
      }
      if (NON_BLOCK_DIRECTIVES.has(tag.name)) return;
    }
    events.push({ kind: 'ftlOpen', name: tag.name, start: tag.start, end: tag.end });
    return;
  }
  if (tag.kind === 'closingDirective' || tag.kind === 'closingMacro') {
    events.push({ kind: 'ftlClose', name: tag.name, start: tag.start, end: tag.end });
  }
}

function collectNoparseSpans(tags: TagInfo[]): PreserveRule[] {
  const rules: PreserveRule[] = [];
  const openStack: TagInfo[] = [];
  for (const tag of tags) {
    if (tag.incomplete) continue;
    if (tag.kind === 'directive' && tag.name === 'noparse' && !tag.selfClosing) {
      openStack.push(tag);
    } else if (tag.kind === 'closingDirective' && tag.name === 'noparse' && openStack.length) {
      const open = openStack.pop()!;
      rules.push({ kind: 'content', start: open.end, end: tag.start });
    }
  }
  return rules;
}

function popOptional(stack: StackEntry[], names: string[]): void {
  while (stack.length) {
    const top = stack[stack.length - 1];
    if (top.kind !== 'html' || !names.includes(top.name)) break;
    stack.pop();
  }
}

function autoCloseForOpen(stack: StackEntry[], tagName: string): void {
  if (tagName === 'li') {
    popOptional(stack, ['li']);
  } else if (tagName === 'p' || P_CLOSING_OPENERS.has(tagName)) {
    popOptional(stack, ['p']);
  }
  if (tagName === 'dt' || tagName === 'dd') {
    popOptional(stack, ['dt', 'dd']);
  } else if (tagName === 'tr') {
    popOptional(stack, ['td', 'th', 'tr']);
  } else if (tagName === 'td' || tagName === 'th') {
    popOptional(stack, ['td', 'th']);
  } else if (tagName === 'option') {
    popOptional(stack, ['option']);
  } else if (tagName === 'optgroup') {
    popOptional(stack, ['option', 'optgroup']);
  } else if (tagName === 'thead' || tagName === 'tbody' || tagName === 'tfoot') {
    popOptional(stack, ['td', 'th', 'tr', 'thead', 'tbody', 'tfoot']);
  }
}

function closeInStack(stack: StackEntry[], kind: 'ftl' | 'html', name: string): boolean {
  for (let i = stack.length - 1; i >= 0; i--) {
    if (stack[i].kind === kind && stack[i].name === name) {
      stack.length = i;
      return true;
    }
  }
  return false;
}

function applyEvent(event: FormatEvent, stack: StackEntry[]): void {
  if (event.kind === 'ftlOpen') {
    stack.push({ kind: 'ftl', name: event.name });
    return;
  }
  if (event.kind === 'htmlOpen') {
    autoCloseForOpen(stack, event.name);
    stack.push({ kind: 'html', name: event.name });
    return;
  }
  if (event.kind === 'ftlMiddle') return;
  closeInStack(stack, event.kind === 'ftlClose' ? 'ftl' : 'html', event.name);
}

/**
 * Computes the indentation depth of a line, considering leading closing tags,
 * middle directives and optional HTML end tags omitted by the author.
 */
function indentationDepth(
  stack: StackEntry[],
  lineEvents: FormatEvent[],
  text: string,
  lineStart: number
): number {
  const virtual = stack.slice();
  let cursor = lineStart;
  for (const event of lineEvents) {
    if (text.slice(cursor, event.start).trim() !== '') break;
    if (event.kind === 'ftlClose') {
      closeInStack(virtual, 'ftl', event.name);
    } else if (event.kind === 'htmlClose') {
      closeInStack(virtual, 'html', event.name);
    } else if (event.kind === 'ftlMiddle') {
      for (let i = virtual.length - 1; i >= 0; i--) {
        if (virtual[i].kind === 'ftl') return i;
      }
      return 0;
    } else if (event.kind === 'htmlOpen') {
      autoCloseForOpen(virtual, event.name);
      break;
    } else {
      break;
    }
    cursor = event.end;
  }
  return virtual.length;
}

/**
 * Formats a FreeMarker template by reindenting FreeMarker blocks and HTML
 * elements. Contents and expressions are preserved; sensitive regions such as
 * `<pre>`, `<textarea>`, `<script>`, `<style>`, comments and `<#noparse>` keep
 * their original whitespace.
 */
export function formatTemplate(
  text: string,
  syntaxSettings: SyntaxSettings,
  options: FormatOptions
): FormatEdit | undefined {
  if (!text) return undefined;

  const rawLines = text.split(/\r\n|\r|\n/);
  const finalNewline = /\r\n$|\r$|\n$/.test(text);
  if (finalNewline) rawLines.pop();
  const lineCount = rawLines.length;
  if (!lineCount) return undefined;

  const lineStarts: number[] = [0];
  const breakPattern = /\r\n|\r|\n/g;
  let breakMatch: RegExpExecArray | null;
  while ((breakMatch = breakPattern.exec(text))) {
    lineStarts.push(breakMatch.index + breakMatch[0].length);
  }
  const eolMatch = /\r\n|\r|\n/.exec(text);
  const eol = eolMatch ? eolMatch[0] : '\n';

  const indentHtml = options.indentHtml !== false;
  const analysis = parseTemplate(text, syntaxSettings);
  const chars = text.split('');
  const hiddenSpans: HiddenSpan[] = [];
  const preserveRules: PreserveRule[] = [];
  const events: FormatEvent[] = [];

  for (const tag of analysis.tags) {
    if (!tag.incomplete) {
      maskRange(chars, tag.start, tag.end);
    } else if (tag.kind === 'comment') {
      // An unterminated FTL comment still hides the rest of the template.
      hiddenSpans.push({ start: tag.start, end: tag.end });
      maskRange(chars, tag.start, tag.end);
    }
  }
  for (const interpolation of analysis.interpolations) {
    if (!interpolation.incomplete) maskRange(chars, interpolation.start, interpolation.end);
  }

  for (const rule of collectNoparseSpans(analysis.tags)) {
    hiddenSpans.push({ start: rule.start, end: rule.end });
    preserveRules.push(rule);
    maskRange(chars, rule.start, rule.end);
  }

  const masked = chars.join('');
  scanHtml(masked, indentHtml, events, hiddenSpans, preserveRules);

  for (const tag of analysis.tags) {
    if (tag.kind === 'comment') {
      preserveRules.push({ kind: 'construct', start: tag.start, end: tag.end });
      continue;
    }
    if (isInsideSpan(hiddenSpans, tag.start)) continue;
    pushFtlEvent(events, tag);
    if (!tag.incomplete && (text.slice(tag.start, tag.end).includes('\n') || text.slice(tag.start, tag.end).includes('\r'))) {
      preserveRules.push({ kind: 'construct', start: tag.start, end: tag.end });
    }
  }

  events.sort((a, b) => a.start - b.start);
  const eventsByLine: FormatEvent[][] = Array.from({ length: lineCount }, () => []);
  for (const event of events) {
    const line = lineIndexAt(lineStarts, lineCount, event.start);
    eventsByLine[line].push(event);
  }

  const preservedLines = new Set<number>();
  for (const rule of preserveRules) {
    const firstLine = lineIndexAt(lineStarts, lineCount, rule.start);
    if (rule.kind === 'construct') {
      const lastLine = lineIndexAt(lineStarts, lineCount, Math.max(rule.start, rule.end - 1));
      for (let line = firstLine + 1; line <= lastLine; line++) preservedLines.add(line);
    } else {
      const closeLine = lineIndexAt(lineStarts, lineCount, rule.end);
      const closePrefix = text.slice(lineStarts[closeLine] ?? 0, rule.end);
      const lastLine = closePrefix.trim() === '' ? closeLine - 1 : closeLine;
      for (let line = firstLine + 1; line <= lastLine; line++) preservedLines.add(line);
    }
  }

  let startLine = 0;
  let endLine = lineCount - 1;
  if (options.range) {
    startLine = Math.max(0, Math.min(options.range.startLine, lineCount - 1));
    endLine = Math.max(startLine, Math.min(options.range.endLine, lineCount - 1));
  }

  const tabSize = Math.max(1, Math.floor(options.tabSize) || 1);
  const indentUnit = options.insertSpaces ? ' '.repeat(tabSize) : '\t';
  const formatted: string[] = [];
  const stack: StackEntry[] = [];

  for (let line = 0; line < lineCount; line++) {
    const original = rawLines[line];
    const lineEvents = eventsByLine[line];
    let output = original;

    if (line >= startLine && line <= endLine && !preservedLines.has(line)) {
      const content = original.replace(/^[ \t]+/, '').replace(/[ \t]+$/, '');
      const depth = content === ''
        ? 0
        : indentationDepth(stack, lineEvents, text, lineStarts[line]);
      output = content === ''
        ? ''
        : indentUnit.repeat(Math.max(0, depth)) + content;
    }

    formatted.push(output);
    for (const event of lineEvents) applyEvent(event, stack);
  }

  if (formatted.length === rawLines.length && formatted.every((line, index) => line === rawLines[index])) {
    return undefined;
  }

  const start = lineStarts[startLine] ?? 0;
  const end = endLine < lineCount - 1 ? lineStarts[endLine + 1] : text.length;
  const hasTrailingBreak = endLine < lineCount - 1 || finalNewline;
  const newText = formatted.slice(startLine, endLine + 1).join(eol) + (hasTrailingBreak ? eol : '');
  if (start === 0 && end === text.length && newText === text) return undefined;
  return { start, end, newText };
}

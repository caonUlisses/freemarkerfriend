import { SyntaxSettings } from './syntax';
import {
  MacroDef,
  TemplateAnalysis,
  parseAssignNames,
  parseTemplate
} from './parser';

export interface ExtractSelection {
  start: number;
  end: number;
}

export interface ExtractMacroOptions {
  tabSize: number;
  insertSpaces: boolean;
}

export interface ExtractMacroTextEdit {
  start: number;
  end: number;
  newText: string;
}

export type ExtractMacroResult =
  | { ok: true; edits: ExtractMacroTextEdit[]; parameters: string[] }
  | { ok: false; error: string };

export type CanExtractResult = { ok: true } | { ok: false; error: string };

interface PreparedExtraction {
  text: string;
  analysis: TemplateAnalysis;
  selectionStart: number;
  selectionEnd: number;
  bodyStart: number;
  bodyEnd: number;
  fullLines: boolean;
  replaceStart: number;
  replaceEnd: number;
  insertAt: number;
  eol: string;
  finalNewline: boolean;
  bodyLines: string[];
  commonIndent: string;
}

const FORBIDDEN_DIRECTIVES = new Set(['nested', 'return', 'break', 'continue']);
const DEFINITION_DIRECTIVES = new Set(['macro', 'function']);
const HEADER_DIRECTIVES = new Set(['ftl', 'import']);

function lineContentEnd(text: string, offset: number): number {
  const nl = text.indexOf('\n', offset);
  if (nl === -1) return text.length;
  return nl > 0 && text[nl - 1] === '\r' ? nl - 1 : nl;
}

function leadingWhitespace(line: string): string {
  return /^[ \t]*/.exec(line)?.[0] ?? '';
}

function commonPrefix(a: string, b: string): string {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return a.slice(0, i);
}

function dedentBlock(raw: string): { lines: string[]; commonIndent: string } {
  const lines = raw.split(/\r\n|\r|\n/);
  while (lines.length && lines[0].trim() === '') lines.shift();
  while (lines.length && lines[lines.length - 1].trim() === '') lines.pop();
  const nonEmpty = lines.filter(line => line.trim() !== '');
  if (!nonEmpty.length) return { lines: [], commonIndent: '' };
  let commonIndent = leadingWhitespace(nonEmpty[0]);
  for (const line of nonEmpty.slice(1)) {
    commonIndent = commonPrefix(commonIndent, leadingWhitespace(line));
  }
  const dedented = lines.map(line => {
    if (line.trim() === '') return '';
    return line.startsWith(commonIndent) ? line.slice(commonIndent.length) : line;
  });
  return { lines: dedented, commonIndent };
}

function isInsidePairedBlock(analysis: TemplateAnalysis, tagIndex: number): boolean {
  for (const [open, close] of analysis.pairs) {
    if (tagIndex > open && tagIndex < close) return true;
  }
  return false;
}

function prepareExtraction(
  text: string,
  syntaxSettings: SyntaxSettings,
  selection: ExtractSelection
): { ok: true; value: PreparedExtraction } | { ok: false; error: string } {
  const selectionStart = Math.max(0, Math.min(selection.start, text.length));
  let selectionEnd = Math.max(selectionStart, Math.min(selection.end, text.length));
  if (selectionEnd > selectionStart && text[selectionEnd - 1] === '\n') {
    selectionEnd--;
    if (selectionEnd > selectionStart && text[selectionEnd - 1] === '\r') selectionEnd--;
  }
  if (selectionEnd <= selectionStart || text.slice(selectionStart, selectionEnd).trim() === '') {
    return { ok: false, error: 'Select a non-empty block to extract.' };
  }

  const analysis = parseTemplate(text, syntaxSettings);
  const selectionTags = analysis.tags.filter(tag => tag.start >= selectionStart && tag.end <= selectionEnd);

  for (const tag of analysis.tags) {
    if ((selectionStart > tag.start && selectionStart < tag.end) ||
        (selectionEnd > tag.start && selectionEnd < tag.end)) {
      return { ok: false, error: 'Selection cannot start or end inside a FreeMarker tag.' };
    }
  }
  for (const interpolation of analysis.interpolations) {
    if ((selectionStart > interpolation.start && selectionStart < interpolation.end) ||
        (selectionEnd > interpolation.start && selectionEnd < interpolation.end)) {
      return { ok: false, error: 'Selection cannot start or end inside an interpolation.' };
    }
  }

  for (const [open, close] of analysis.pairs) {
    const openTag = analysis.tags[open];
    const closeTag = analysis.tags[close];
    if (!openTag || !closeTag) continue;
    const openInside = openTag.start >= selectionStart && openTag.end <= selectionEnd;
    const closeInside = closeTag.start >= selectionStart && closeTag.end <= selectionEnd;
    if (openInside !== closeInside) {
      return { ok: false, error: 'Selection cuts through a FreeMarker block.' };
    }
  }

  const reversePairs = new Map<number, number>();
  for (const [open, close] of analysis.pairs) reversePairs.set(close, open);
  for (let i = 0; i < analysis.tags.length; i++) {
    const tag = analysis.tags[i];
    if (tag.start < selectionStart || tag.end > selectionEnd) continue;
    if (tag.kind === 'closingDirective' || tag.kind === 'closingMacro') {
      const open = reversePairs.get(i);
      if (open === undefined) {
        return { ok: false, error: 'Selection contains an unmatched closing tag.' };
      }
      const openTag = analysis.tags[open];
      if (!openTag || openTag.start < selectionStart || openTag.end > selectionEnd) {
        return { ok: false, error: 'Selection cuts through a FreeMarker block.' };
      }
    }
  }

  for (const tag of selectionTags) {
    if (tag.kind === 'directive') {
      if (FORBIDDEN_DIRECTIVES.has(tag.name)) {
        return { ok: false, error: `Cannot extract a block containing #${tag.name}.` };
      }
      if (DEFINITION_DIRECTIVES.has(tag.name)) {
        return { ok: false, error: 'Selection cannot contain macro or function definitions.' };
      }
      if (HEADER_DIRECTIVES.has(tag.name)) {
        return { ok: false, error: 'Selection cannot contain the template header or imports.' };
      }
    } else if ((tag.kind === 'closingDirective' || tag.kind === 'closingMacro') &&
               DEFINITION_DIRECTIVES.has(tag.name)) {
      return { ok: false, error: 'Selection cannot contain macro or function definitions.' };
    }
  }

  const startLineStart = (() => {
    const newline = text.lastIndexOf('\n', selectionStart - 1);
    return newline === -1 ? 0 : newline + 1;
  })();
  const startLinePrefix = text.slice(startLineStart, selectionStart);
  const endContent = lineContentEnd(text, selectionEnd);
  const endSuffix = text.slice(selectionEnd, endContent);
  const fullLines = startLinePrefix.trim() === '' && endSuffix.trim() === '';
  const replaceStart = fullLines ? startLineStart : selectionStart;
  const replaceEnd = fullLines ? endContent : selectionEnd;
  const bodyRaw = text.slice(replaceStart, replaceEnd);
  const { lines: bodyLines, commonIndent } = dedentBlock(bodyRaw);
  if (!bodyLines.length) {
    return { ok: false, error: 'Select a non-empty block to extract.' };
  }

  let lastImportEnd = -1;
  for (let i = 0; i < analysis.tags.length; i++) {
    const tag = analysis.tags[i];
    if (tag.incomplete || tag.kind !== 'directive' || !HEADER_DIRECTIVES.has(tag.name)) continue;
    if (tag.end > selectionStart) continue;
    if (isInsidePairedBlock(analysis, i)) continue;
    if (tag.end > lastImportEnd) lastImportEnd = tag.end;
  }

  let insertAt = 0;
  if (lastImportEnd >= 0) {
    const newline = text.indexOf('\n', lastImportEnd);
    insertAt = newline === -1 ? text.length : newline + 1;
    while (insertAt < replaceStart) {
      const match = /^[ \t]*(?:\r\n|\r|\n)/.exec(text.slice(insertAt));
      if (!match || insertAt + match[0].length > replaceStart) break;
      insertAt += match[0].length;
    }
  }
  if (insertAt > replaceStart) {
    return { ok: false, error: 'Selection cannot include the template header or imports.' };
  }

  const newlineMatch = /\r\n|\r|\n/.exec(text);
  const eol = newlineMatch ? newlineMatch[0] : '\n';
  const finalNewline = /(?:\r\n|\r|\n)$/.test(text);

  return {
    ok: true,
    value: {
      text,
      analysis,
      selectionStart,
      selectionEnd,
      bodyStart: replaceStart,
      bodyEnd: replaceEnd,
      fullLines,
      replaceStart,
      replaceEnd,
      insertAt,
      eol,
      finalNewline,
      bodyLines,
      commonIndent
    }
  };
}

export function canExtractMacro(
  text: string,
  syntaxSettings: SyntaxSettings,
  selection: ExtractSelection
): CanExtractResult {
  const prepared = prepareExtraction(text, syntaxSettings, selection);
  return prepared.ok ? { ok: true } : { ok: false, error: prepared.error };
}

function collectIdentifiers(raw: string): string[] {
  const identifiers: string[] = [];
  let i = 0;
  let lastWord = '';
  while (i < raw.length) {
    const ch = raw[i];
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i++;
      while (i < raw.length) {
        if (raw[i] === '\\' && i + 1 < raw.length) {
          i += 2;
          continue;
        }
        if (raw[i] === quote) {
          i++;
          break;
        }
        i++;
      }
      continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      const start = i;
      i++;
      while (i < raw.length && /[\w$]/.test(raw[i])) i++;
      const ident = raw.slice(start, i);
      let next = i;
      while (next < raw.length && /\s/.test(raw[next])) next++;
      const after = raw[next];
      let prev = start - 1;
      while (prev >= 0 && /\s/.test(raw[prev])) prev--;
      const prevChar = prev >= 0 ? raw[prev] : '';
      const namedArgument = after === '=' && raw[next + 1] !== '=';
      if (prevChar !== '.' && prevChar !== '?' && lastWord !== 'as' && !namedArgument) {
        identifiers.push(ident);
      }
      lastWord = ident;
      continue;
    }
    if (!/\s/.test(ch)) lastWord = '';
    i++;
  }
  return identifiers;
}

function enclosingMacro(analysis: TemplateAnalysis, start: number, end: number): MacroDef | undefined {
  let best: MacroDef | undefined;
  for (const macro of analysis.macros) {
    if (macro.bodyStart <= start && end <= macro.bodyEnd) {
      if (!best || (macro.bodyEnd - macro.bodyStart) < (best.bodyEnd - best.bodyStart)) {
        best = macro;
      }
    }
  }
  return best;
}

function inferParameters(prep: PreparedExtraction): string[] {
  const candidates = new Set<string>();
  const { analysis, bodyStart, bodyEnd } = prep;

  for (const variable of analysis.variables) {
    if (variable.kind !== 'loop' && variable.kind !== 'param') continue;
    if (variable.scopeStart <= bodyStart && variable.scopeEnd >= bodyEnd) {
      candidates.add(variable.name);
    }
  }

  const macro = enclosingMacro(analysis, bodyStart, bodyEnd);
  if (macro) {
    for (const tag of analysis.tags) {
      if (tag.incomplete || tag.kind !== 'directive') continue;
      if (tag.name !== 'local' && tag.name !== 'assign') continue;
      if (tag.start < macro.bodyStart || tag.end > bodyStart) continue;
      for (const name of parseAssignNames(prep.text.slice(tag.argsStart, tag.argsEnd))) {
        candidates.add(name);
      }
    }
  }

  if (!candidates.size) return [];

  const ranges: { start: number; end: number }[] = [];
  for (const tag of analysis.tags) {
    if (tag.incomplete) continue;
    if (tag.kind !== 'directive' && tag.kind !== 'macroCall') continue;
    const start = Math.max(tag.argsStart, bodyStart);
    const end = Math.min(tag.argsEnd, bodyEnd);
    if (start < end) ranges.push({ start, end });
  }
  for (const interpolation of analysis.interpolations) {
    if (interpolation.incomplete) continue;
    const start = Math.max(interpolation.exprStart, bodyStart);
    const end = Math.min(interpolation.exprEnd, bodyEnd);
    if (start < end) ranges.push({ start, end });
  }
  ranges.sort((a, b) => a.start - b.start);

  const parameters: string[] = [];
  const seen = new Set<string>();
  for (const range of ranges) {
    for (const ident of collectIdentifiers(prep.text.slice(range.start, range.end))) {
      if (!candidates.has(ident) || seen.has(ident)) continue;
      seen.add(ident);
      parameters.push(ident);
    }
  }
  return parameters;
}

function leadingSpacingFor(prefix: string, eol: string): string {
  if (!prefix) return '';
  const newlines = prefix.match(/(?:\r\n|\r|\n)+$/)?.[0];
  if (!newlines) return eol + eol;
  const count = (newlines.match(/\r\n|\r|\n/g) ?? []).length;
  return count >= 2 ? '' : eol;
}

export function extractMacro(
  text: string,
  syntaxSettings: SyntaxSettings,
  selection: ExtractSelection,
  macroName: string,
  options: ExtractMacroOptions
): ExtractMacroResult {
  if (!/^[A-Za-z_$][\w$]*$/.test(macroName)) {
    return { ok: false, error: 'Invalid macro name. Use letters, digits, _ or $, and do not start with a digit.' };
  }
  const prepared = prepareExtraction(text, syntaxSettings, selection);
  if (!prepared.ok) return prepared;
  const prep = prepared.value;

  if (prep.analysis.macros.some(macro => macro.name === macroName)) {
    return { ok: false, error: `A macro or function named "${macroName}" already exists in this template.` };
  }

  const parameters = inferParameters(prep);
  const eol = prep.eol;
  const square = prep.analysis.syntax.tag === 'square';
  const tabSize = Math.max(1, Math.floor(options.tabSize) || 2);
  const indentUnit = options.insertSpaces ? ' '.repeat(tabSize) : '\t';
  const paramList = parameters.length ? ` ${parameters.join(' ')}` : '';
  const callArgs = parameters.length ? ` ${parameters.map(name => `${name}=${name}`).join(' ')}` : '';
  const macroOpen = square ? `[#macro ${macroName}${paramList}]` : `<#macro ${macroName}${paramList}>`;
  const macroClose = square ? '[/#macro]' : '</#macro>';
  const call = square ? `[@${macroName}${callArgs}/]` : `<@${macroName}${callArgs}/>`;
  const bodyIndented = prep.bodyLines.map(line => line === '' ? '' : `${indentUnit}${line}`);
  const macroDefinition = [macroOpen, ...bodyIndented, macroClose].join(eol);
  const callText = prep.fullLines ? `${prep.commonIndent}${call}` : call;

  if (prep.insertAt < prep.replaceStart) {
    const prefix = text.slice(0, prep.insertAt);
    const suffix = text.slice(prep.insertAt);
    const leading = leadingSpacingFor(prefix, eol);
    const trailing = suffix.length > 0 ? `${eol}${eol}` : prep.finalNewline ? eol : '';
    return {
      ok: true,
      parameters,
      edits: [
        { start: prep.insertAt, end: prep.insertAt, newText: `${leading}${macroDefinition}${trailing}` },
        { start: prep.replaceStart, end: prep.replaceEnd, newText: callText }
      ]
    };
  }

  if (prep.insertAt === prep.replaceStart) {
    const prefix = text.slice(0, prep.insertAt);
    const leading = leadingSpacingFor(prefix, eol);
    return {
      ok: true,
      parameters,
      edits: [{
        start: prep.replaceStart,
        end: prep.replaceEnd,
        newText: `${leading}${macroDefinition}${eol}${eol}${callText}`
      }]
    };
  }

  return { ok: false, error: 'Selection cannot include the template header or imports.' };
}

import {
  DEFAULT_SYNTAX_SETTINGS,
  ResolvedSyntax,
  SyntaxSettings,
  resolveSyntax
} from './syntax';

export interface TagInfo {
  kind: 'comment' | 'directive' | 'macroCall' | 'closingDirective' | 'closingMacro';
  name: string;
  /** Start of the construct, including the opening delimiter. */
  start: number;
  /** Exclusive end of the construct. For incomplete constructs it runs to the end of the text. */
  end: number;
  nameStart: number;
  nameEnd: number;
  argsStart: number;
  argsEnd: number;
  selfClosing: boolean;
  incomplete: boolean;
  openChar: '<' | '[';
  closeChar: '>' | ']';
}

export interface InterpolationInfo {
  kind: 'dollar' | 'hash' | 'square';
  start: number;
  end: number;
  exprStart: number;
  exprEnd: number;
  incomplete: boolean;
}

export interface MacroParam {
  name: string;
  defaultValue?: string;
  variadic?: boolean;
  /** Absolute position of the name in the source template, when known. */
  nameStart?: number;
  nameEnd?: number;
}

export interface MacroDef {
  name: string;
  kind: 'macro' | 'function';
  params: MacroParam[];
  hasNested: boolean;
  start: number;
  end: number;
  nameStart: number;
  nameEnd: number;
  argsStart: number;
  argsEnd: number;
  bodyStart: number;
  bodyEnd: number;
}

export interface ImportDecl {
  path: string;
  alias: string;
  pathStart: number;
  pathEnd: number;
  aliasStart: number;
  aliasEnd: number;
  tagStart: number;
  tagEnd: number;
  incomplete: boolean;
}

export type VariableKind = 'assign' | 'global' | 'local' | 'loop' | 'param';

export interface VariableDef {
  name: string;
  kind: VariableKind;
  scopeStart: number;
  scopeEnd: number;
  /** Iterated expression, for loop variables. */
  sourceExpr?: string;
  /** Variable index in the loop (0 = item/key, 1 = value). */
  loopIndex?: number;
}

export interface TemplateAnalysis {
  syntax: ResolvedSyntax;
  tags: TagInfo[];
  interpolations: InterpolationInfo[];
  macros: MacroDef[];
  imports: ImportDecl[];
  variables: VariableDef[];
  /** Directive opening/closing pairs, indexed by `tags` position. */
  pairs: Map<number, number>;
}

export const NON_BLOCK_DIRECTIVES = new Set([
  'assign', 'global', 'local', 'import', 'include', 'return', 'break', 'continue',
  'nested', 'setting', 'outputformat', 'flush', 'stop', 'ftl', 't', 'lt', 'rt', 'nt',
  'visit', 'recurse', 'sep', 'items', 'elseif', 'else', 'case', 'default', 'recover',
  'fallback'
]);

const NAME_RE = /[A-Za-z_$@][\w$@]*/y;
const PATH_NAME_RE = /[A-Za-z_$@][\w$@]*(?:\.[A-Za-z_$@][\w$@]*)*/y;

function isIdentStart(ch: string | undefined): boolean {
  return !!ch && /[A-Za-z_$@]/.test(ch);
}

function isIdentChar(ch: string | undefined): boolean {
  return !!ch && /[\w$@]/.test(ch);
}

type Candidate =
  | { type: 'comment'; index: number }
  | { type: 'interpolation'; index: number; kind: InterpolationInfo['kind'] }
  | { type: 'tag'; index: number; prefix: string; kind: TagInfo['kind'] };

function findNextCandidate(text: string, from: number, syntax: ResolvedSyntax): Candidate | undefined {
  const tag = syntax.tag;
  const interp = syntax.interpolation;
  for (let i = from; i < text.length; i++) {
    const ch = text[i];
    if (ch === '$' && (interp === 'legacy' || interp === 'dollar') && text[i + 1] === '{') {
      return { type: 'interpolation', index: i, kind: 'dollar' };
    }
    if (ch === '#' && interp === 'legacy' && text[i + 1] === '{') {
      return { type: 'interpolation', index: i, kind: 'hash' };
    }
    if (ch === '[' && interp === 'square' && text[i + 1] === '=') {
      return { type: 'interpolation', index: i, kind: 'square' };
    }

    if (tag === 'angle' && ch === '<') {
      if (text.startsWith('<#--', i)) return { type: 'comment', index: i };
      if (text.startsWith('</#', i)) return { type: 'tag', index: i, prefix: '</#', kind: 'closingDirective' };
      if (text.startsWith('</@', i)) return { type: 'tag', index: i, prefix: '</@', kind: 'closingMacro' };
      if (text.startsWith('<#', i)) return { type: 'tag', index: i, prefix: '<#', kind: 'directive' };
      if (text.startsWith('<@', i)) return { type: 'tag', index: i, prefix: '<@', kind: 'macroCall' };
      continue;
    }

    if (tag === 'square' && ch === '[') {
      if (text.startsWith('[#--', i)) return { type: 'comment', index: i };
      if (text.startsWith('[/#', i)) return { type: 'tag', index: i, prefix: '[/#', kind: 'closingDirective' };
      if (text.startsWith('[/@', i)) return { type: 'tag', index: i, prefix: '[/@', kind: 'closingMacro' };
      if (text.startsWith('[#', i)) return { type: 'tag', index: i, prefix: '[#', kind: 'directive' };
      if (text.startsWith('[@', i)) return { type: 'tag', index: i, prefix: '[@', kind: 'macroCall' };
      continue;
    }
  }
  return undefined;
}

interface ScanStringState {
  quote?: string;
  raw: boolean;
  escaped: boolean;
}

function scanExpressionChar(ch: string, prev: string | undefined, state: ScanStringState): boolean {
  // Returns true if the character belongs to a string and must not be
  // interpreted as a structural delimiter.
  if (state.quote) {
    if (state.escaped) {
      state.escaped = false;
      return true;
    }
    if (!state.raw && ch === '\\') {
      state.escaped = true;
      return true;
    }
    if (ch === state.quote) {
      state.quote = undefined;
    }
    return true;
  }
  if (ch === '"' || ch === "'") {
    state.quote = ch;
    state.raw = (prev === 'r' || prev === 'R');
    state.escaped = false;
    return true;
  }
  return false;
}

/** Finds the closing delimiter of an interpolation, respecting strings and nesting. */
function findInterpolationEnd(text: string, from: number, closer: '}' | ']'): number {
  let depth = 0;
  const state: ScanStringState = { raw: false, escaped: false };
  for (let i = from; i < text.length; i++) {
    const ch = text[i];
    if (scanExpressionChar(ch, text[i - 1], state)) continue;
    if (ch === '(' || ch === '[' || ch === '{') {
      depth++;
      continue;
    }
    if (ch === ')' || ch === ']' || ch === '}') {
      if (ch === closer && depth === 0) return i;
      if (depth > 0) depth--;
    }
  }
  return -1;
}

/**
 * Finds the end of an opening tag. The delimiter only closes outside strings
 * and with balanced parentheses/brackets/braces, supporting arguments such as
 * `<#if (x > 0)>` and sequence literals.
 */
function findTagEnd(text: string, from: number, style: 'angle' | 'square'): number {
  let depth = 0;
  const closer = style === 'angle' ? '>' : ']';
  const state: ScanStringState = { raw: false, escaped: false };
  for (let i = from; i < text.length; i++) {
    const ch = text[i];
    if (scanExpressionChar(ch, text[i - 1], state)) continue;
    if (style === 'angle' && ch === '-' && text[i + 1] === '>') {
      // Lambda `x -> ...`: the `>` does not close the tag.
      i++;
      continue;
    }
    if (ch === '(' || ch === '[' || ch === '{') {
      depth++;
      continue;
    }
    if (ch === ')' || ch === ']' || ch === '}') {
      if (ch === closer && depth === 0) return i;
      if (depth > 0) depth--;
      continue;
    }
    if (ch === closer && depth === 0) {
      if (style === 'angle' && text[i + 1] === '=') continue; // operador >=
      return i;
    }
  }
  return -1;
}

function parseNameWithRegex(text: string, from: number, regex: RegExp): { name: string; end: number } {
  regex.lastIndex = from;
  const match = regex.exec(text);
  if (!match || match.index !== from) return { name: '', end: from };
  return { name: match[0], end: from + match[0].length };
}

function scanTemplate(text: string, syntax: ResolvedSyntax): { tags: TagInfo[]; interpolations: InterpolationInfo[] } {
  const tags: TagInfo[] = [];
  const interpolations: InterpolationInfo[] = [];
  const openChar = syntax.tag === 'angle' ? '<' : '[';
  const closeChar = syntax.tag === 'angle' ? '>' : ']';

  let i = 0;
  while (i < text.length) {
    const candidate = findNextCandidate(text, i, syntax);
    if (!candidate) break;
    i = candidate.index;

    if (candidate.type === 'comment') {
      const opener = syntax.tag === 'angle' ? '<#--' : '[#--';
      const closer = syntax.tag === 'angle' ? '-->' : '--]';
      const closeIndex = text.indexOf(closer, i + opener.length);
      const end = closeIndex === -1 ? text.length : closeIndex + closer.length;
      tags.push({
        kind: 'comment', name: '', start: i, end,
        nameStart: i + opener.length, nameEnd: i + opener.length,
        argsStart: i + opener.length, argsEnd: closeIndex === -1 ? text.length : closeIndex,
        selfClosing: false, incomplete: closeIndex === -1,
        openChar, closeChar
      });
      i = end;
      continue;
    }

    if (candidate.type === 'interpolation') {
      const opener = candidate.kind === 'square' ? '[=' : candidate.kind === 'hash' ? '#{' : '${';
      const closer = candidate.kind === 'square' ? ']' : '}';
      const closeIndex = findInterpolationEnd(text, i + opener.length, closer);
      const incomplete = closeIndex === -1;
      const end = incomplete ? text.length : closeIndex + 1;
      interpolations.push({
        kind: candidate.kind,
        start: i,
        end,
        exprStart: i + opener.length,
        exprEnd: closeIndex === -1 ? text.length : closeIndex,
        incomplete
      });
      i = end;
      continue;
    }

    // FTL tag
    const { kind, prefix } = candidate;
    const isOpening = kind === 'directive' || kind === 'macroCall';
    const p = i + prefix.length;
    const nameStart = p;
    const nameRegex = kind === 'directive' || kind === 'closingDirective'
      ? new RegExp(NAME_RE.source, 'y')
      : new RegExp(PATH_NAME_RE.source, 'y');
    const parsedName = parseNameWithRegex(text, p, nameRegex);
    const name = parsedName.name;
    const nameEnd = parsedName.end;

    if (!isOpening) {
      const closeIndex = text.indexOf(closeChar, nameEnd);
      const incomplete = closeIndex === -1;
      const end = incomplete ? text.length : closeIndex + 1;
      tags.push({
        kind, name, start: i, end, nameStart, nameEnd,
        argsStart: nameEnd, argsEnd: closeIndex === -1 ? text.length : closeIndex,
        selfClosing: false, incomplete, openChar, closeChar
      });
      i = end;
      continue;
    }

    const closeIndex = findTagEnd(text, nameEnd, syntax.tag);
    const incomplete = closeIndex === -1;
    let end = incomplete ? text.length : closeIndex + 1;
    let argsEnd = closeIndex === -1 ? text.length : closeIndex;
    let selfClosing = false;
    if (!incomplete) {
      let k = argsEnd - 1;
      while (k >= nameEnd && /\s/.test(text[k])) k--;
      if (k >= nameEnd && text[k] === '/') {
        selfClosing = true;
        argsEnd = k;
      }
    }
    tags.push({
      kind, name, start: i, end, nameStart, nameEnd,
      argsStart: nameEnd, argsEnd,
      selfClosing, incomplete, openChar, closeChar
    });
    i = end;
  }

  return { tags, interpolations };
}

/** The closing `>`/`]` index is searched without interpreting strings in closing tags. */

function pairBlocks(tags: TagInfo[]): Map<number, number> {
  const pairs = new Map<number, number>();
  const stack: { index: number; name: string }[] = [];

  for (let i = 0; i < tags.length; i++) {
    const tag = tags[i];
    if (tag.kind === 'directive' && tag.name) {
      if (NON_BLOCK_DIRECTIVES.has(tag.name) || tag.selfClosing) continue;
      stack.push({ index: i, name: tag.name });
    } else if (tag.kind === 'closingDirective' && tag.name) {
      for (let s = stack.length - 1; s >= 0; s--) {
        if (stack[s].name === tag.name) {
          pairs.set(stack[s].index, i);
          stack.length = s;
          break;
        }
      }
    }
  }
  return pairs;
}

function stripWhitespaceWithOffsets(raw: string): { text: string; offset: number } {
  const match = /^\s*/.exec(raw);
  const offset = match ? match[0].length : 0;
  return { text: raw.slice(offset).replace(/\s+$/, ''), offset };
}

export function parseMacroParams(raw: string, baseOffset = 0): MacroParam[] {
  const params: MacroParam[] = [];
  // Tokenizes while respecting strings and parentheses; parameters are separated
  // by whitespace or commas. Simple defaults (`name="x"`) are preserved.
  const tokens: { text: string; start: number }[] = [];
  let current = '';
  let currentStart = 0;
  let quote: string | undefined;
  let escaped = false;
  let parens = 0;
  const append = (ch: string, index: number): void => {
    if (!current) currentStart = index;
    current += ch;
  };
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (quote) {
      append(ch, i);
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === quote) quote = undefined;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      append(ch, i);
      continue;
    }
    if (ch === '(' || ch === '[' || ch === '{') {
      parens++;
      append(ch, i);
      continue;
    }
    if (ch === ')' || ch === ']' || ch === '}') {
      if (parens > 0) parens--;
      append(ch, i);
      continue;
    }
    if (parens === 0 && (ch === ',' || /\s/.test(ch))) {
      if (current) tokens.push({ text: current, start: currentStart });
      current = '';
      continue;
    }
    append(ch, i);
  }
  if (current) tokens.push({ text: current, start: currentStart });

  let pendingDefault = false;
  for (const token of tokens) {
    if (pendingDefault) {
      const last = params[params.length - 1];
      if (last) {
        last.defaultValue = last.defaultValue ? `${last.defaultValue} ${token.text}` : token.text;
      }
      // A default inside parentheses/strings is a single token; defaults with
      // spaces are approximated until a new `name=` appears.
      if (/^[A-Za-z_$][\w$]*(?:=.*)?$/.test(token.text)) pendingDefault = false;
      continue;
    }
    const match = /^([A-Za-z_$][\w$]*)(\.\.\.)?(?:=(.*))?$/.exec(token.text);
    if (!match) continue;
    const nameStart = baseOffset + token.start;
    const param: MacroParam = {
      name: match[1],
      nameStart,
      nameEnd: nameStart + match[1].length
    };
    if (match[2]) param.variadic = true;
    if (match[3] !== undefined) {
      param.defaultValue = match[3];
      if (match[3] === '' || /\s/.test(match[3])) pendingDefault = true;
    }
    params.push(param);
  }
  return params;
}

export interface ParsedImportArgs {
  path: string;
  alias: string;
  pathStart: number;
  pathEnd: number;
  aliasStart: number;
  aliasEnd: number;
  hasPathQuote: boolean;
  pathClosed: boolean;
  aliasPresent: boolean;
}

/**
 * Parses `#import` arguments. Returns offsets relative to the start of
 * `raw` so highlighting/completion works even with incomplete strings.
 */
export function parseImportArgs(raw: string): ParsedImportArgs {
  const result: ParsedImportArgs = {
    path: '', alias: '',
    pathStart: 0, pathEnd: 0, aliasStart: 0, aliasEnd: 0,
    hasPathQuote: false, pathClosed: false, aliasPresent: false
  };
  let i = 0;
  while (i < raw.length && /\s/.test(raw[i])) i++;
  if (i >= raw.length || (raw[i] !== '"' && raw[i] !== "'")) {
    return result;
  }
  result.hasPathQuote = true;
  const quote = raw[i];
  i++;
  const contentStart = i;
  let path = '';
  let closed = false;
  while (i < raw.length) {
    const ch = raw[i];
    if (ch === '\\' && i + 1 < raw.length) {
      path += raw[i + 1];
      i += 2;
      continue;
    }
    if (ch === quote) {
      closed = true;
      break;
    }
    path += ch;
    i++;
  }
  result.path = path;
  result.pathStart = contentStart;
  result.pathEnd = i;
  result.pathClosed = closed;
  if (!closed) return result;

  // Closes the string and looks for `as alias`.
  i++;
  const rest = raw.slice(i);
  const asMatch = /\bas\s+([A-Za-z_$][\w$]*)?/.exec(rest);
  if (asMatch) {
    result.aliasPresent = true;
    const alias = asMatch[1] ?? '';
    result.alias = alias;
    result.aliasStart = i + asMatch.index + asMatch[0].length - alias.length;
    result.aliasEnd = result.aliasStart + alias.length;
  }
  return result;
}

export function parseAssignNames(raw: string): string[] {
  const names: string[] = [];
  const eqRe = /(?:^|[\s,;])([A-Za-z_$][\w$]*)\s*=(?!=)/g;
  let match: RegExpExecArray | null;
  let foundEq = false;
  while ((match = eqRe.exec(raw))) {
    foundEq = true;
    if (!names.includes(match[1])) names.push(match[1]);
  }
  if (!foundEq) {
    const first = /^\s*([A-Za-z_$][\w$]*)/.exec(raw);
    if (first) names.push(first[1]);
  }
  return names;
}

interface LoopVars {
  vars: string[];
  sourceExpr: string;
}

function parseListVars(raw: string): LoopVars | undefined {
  // Looks for ` as ` outside strings.
  let quote: string | undefined;
  let escaped = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (quote) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === quote) quote = undefined;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch) && raw.slice(i).match(/^\s+as\s+/)) {
      const asMatch = /^\s+as\s+/.exec(raw.slice(i))!;
      const sourceExpr = raw.slice(0, i).trim();
      const after = raw.slice(i + asMatch[0].length);
      const vars: string[] = [];
      let rest = after;
      for (let n = 0; n < 2; n++) {
        const m = /^\s*([A-Za-z_$][\w$]*)/.exec(rest);
        if (!m) break;
        vars.push(m[1]);
        rest = rest.slice(m[0].length);
        const comma = /^\s*,\s*/.exec(rest);
        if (!comma) break;
        rest = rest.slice(comma[0].length);
      }
      if (vars.length) return { vars, sourceExpr };
    }
  }
  return undefined;
}

export function parseTemplate(text: string, settings: SyntaxSettings = DEFAULT_SYNTAX_SETTINGS): TemplateAnalysis {
  const syntax = resolveSyntax(text, settings);
  const { tags, interpolations } = scanTemplate(text, syntax);
  const pairs = pairBlocks(tags);
  const macros: MacroDef[] = [];
  const imports: ImportDecl[] = [];
  const variables: VariableDef[] = [];

  const closingTagOf = (index: number): TagInfo | undefined => {
    const closeIndex = pairs.get(index);
    return closeIndex === undefined ? undefined : tags[closeIndex];
  };

  for (let i = 0; i < tags.length; i++) {
    const tag = tags[i];
    if (tag.kind !== 'directive') continue;
    const rawArgs = text.slice(tag.argsStart, tag.argsEnd);

    if (tag.name === 'macro' || tag.name === 'function') {
      const close = closingTagOf(i);
      const bodyStart = tag.end;
      const bodyEnd = close ? close.start : text.length;
      const hasNested = tags.some(t =>
        t.kind === 'directive' && t.name === 'nested' && t.start >= bodyStart && t.end <= bodyEnd
      );
      const macroName = parseMacroName(rawArgs);
      const nameOffset = rawArgs.indexOf(macroName);
      macros.push({
        name: macroName,
        kind: tag.name,
        params: parseMacroParams(rawArgs, tag.argsStart),
        hasNested,
        start: tag.start,
        end: close ? close.end : text.length,
        nameStart: tag.argsStart + Math.max(0, nameOffset),
        nameEnd: tag.argsStart + Math.max(0, nameOffset) + macroName.length,
        argsStart: tag.argsStart,
        argsEnd: tag.argsEnd,
        bodyStart,
        bodyEnd
      });
      // The macro name is not an argument; remove the first token from params.
      const macro = macros[macros.length - 1];
      macro.params = macro.params.slice(1);
      for (const param of macro.params) {
        variables.push({
          name: param.name, kind: 'param',
          scopeStart: bodyStart, scopeEnd: bodyEnd
        });
      }
    } else if (tag.name === 'import' || tag.name === 'include') {
      const parsed = parseImportArgs(rawArgs);
      if (tag.name === 'import' && parsed.pathClosed) {
        // An import is recorded even without an alias so analysis knows the
        // path exists; an empty alias does not create a namespace.
        imports.push({
          path: parsed.path,
          alias: parsed.alias,
          pathStart: tag.argsStart + parsed.pathStart,
          pathEnd: tag.argsStart + parsed.pathEnd,
          aliasStart: tag.argsStart + parsed.aliasStart,
          aliasEnd: tag.argsStart + parsed.aliasEnd,
          tagStart: tag.start,
          tagEnd: tag.end,
          incomplete: !parsed.aliasPresent || !parsed.alias
        });
      }
    } else if (tag.name === 'assign' || tag.name === 'global' || tag.name === 'local') {
      for (const name of parseAssignNames(rawArgs)) {
        variables.push({
          name, kind: tag.name,
          scopeStart: 0, scopeEnd: text.length
        });
      }
    } else if (tag.name === 'list') {
      const loopVars = parseListVars(rawArgs);
      if (loopVars) {
        const close = closingTagOf(i);
        // The variable only exists in the loop body; the iterated expression
        // is evaluated in the outer scope.
        const scopeStart = tag.end;
        const scopeEnd = close ? close.start : text.length;
        loopVars.vars.forEach((name, loopIndex) => {
          variables.push({
            name, kind: 'loop', scopeStart, scopeEnd,
            sourceExpr: loopVars.sourceExpr, loopIndex
          });
        });
      }
    }
  }

  return { syntax, tags, interpolations, macros, imports, variables, pairs };
}

function parseMacroName(rawArgs: string): string {
  const match = /^\s*([A-Za-z_$@][\w$@]*)/.exec(rawArgs);
  return match ? match[1] : '';
}

function containingConstruct<T extends { start: number; end: number; incomplete?: boolean }>(
  items: T[],
  offset: number
): T | undefined {
  let low = 0;
  let high = items.length - 1;
  let candidate = -1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (items[mid].start <= offset) {
      candidate = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  if (candidate < 0) return undefined;
  const item = items[candidate];
  const inside = item.incomplete
    ? offset >= item.start && offset <= item.end
    : offset >= item.start && offset < item.end;
  return inside ? item : undefined;
}

/** FTL construct (tag or interpolation) containing the given position. */
export function constructAt(
  analysis: TemplateAnalysis,
  offset: number
): { tag?: TagInfo; interpolation?: InterpolationInfo } | undefined {
  const tag = containingConstruct(analysis.tags, offset);
  if (tag) return { tag };
  const interpolation = containingConstruct(analysis.interpolations, offset);
  if (interpolation) return { interpolation };
  return undefined;
}

/** Is the cursor position inside a set of tags/expressions? */
export function isInTag(analysis: TemplateAnalysis, offset: number): boolean {
  return analysis.tags.some(t => offset > t.start && offset <= t.end) ||
    analysis.interpolations.some(t => offset > t.start && offset <= t.end);
}

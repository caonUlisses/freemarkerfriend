import {
  MacroDef,
  MacroParam,
  TagInfo,
  TemplateAnalysis,
  constructAt,
  parseImportArgs,
  parseTemplate
} from './parser';
import { TemplateRepository, NamespaceMember, Namespace } from './repository';

export interface OffsetRange {
  start: number;
  end: number;
}

export type DefinitionKind = 'macro' | 'function' | 'import' | 'alias' | 'param';

export interface DefinitionResult {
  /** Target file (absolute). */
  filePath: string;
  /** Range of the target construct (opening tag or import directive). */
  targetRange: OffsetRange;
  /** Precise range to select in the target. */
  targetSelectionRange: OffsetRange;
  /** Range of the symbol under the cursor, used to underline it on Ctrl+Click. */
  originSelectionRange: OffsetRange;
  kind: DefinitionKind;
}

export interface DefinitionOptions {
  repository: TemplateRepository;
}

interface NameSegment {
  value: string;
  /** Relative to the start of the full name (tag.nameStart). */
  start: number;
  end: number;
}

function splitName(name: string): NameSegment[] {
  const segments: NameSegment[] = [];
  let start = 0;
  for (let i = 0; i <= name.length; i++) {
    if (i === name.length || name[i] === '.') {
      if (i > start) segments.push({ value: name.slice(start, i), start, end: i });
      start = i + 1;
    }
  }
  return segments;
}

function segmentAt(segments: NameSegment[], relativeOffset: number): { segment: NameSegment; index: number } | undefined {
  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i];
    // Include the end boundary so F12 with the cursor right after the name works.
    if (relativeOffset >= segment.start && relativeOffset <= segment.end) {
      return { segment, index: i };
    }
  }
  return undefined;
}

function effectiveImport(analysis: TemplateAnalysis, alias: string, offset: number) {
  let found: TemplateAnalysis['imports'][number] | undefined;
  for (const imp of analysis.imports) {
    if (imp.tagStart > offset) continue;
    if (imp.alias === alias) found = imp;
  }
  return found;
}

function macroResult(
  target: Pick<MacroDef, 'start' | 'bodyStart' | 'nameStart' | 'nameEnd'>,
  filePath: string,
  origin: OffsetRange
): DefinitionResult {
  return {
    filePath,
    targetRange: { start: target.start, end: target.bodyStart },
    targetSelectionRange: { start: target.nameStart, end: target.nameEnd },
    originSelectionRange: origin,
    kind: 'macro'
  };
}

function localSymbol(analysis: TemplateAnalysis, name: string, kind: 'macro' | 'function'): MacroDef | undefined {
  // In FreeMarker, the last definition with the same name wins in the namespace.
  let found: MacroDef | undefined;
  for (const macro of analysis.macros) {
    if (macro.kind === kind && macro.name === name) found = macro;
  }
  return found;
}

function aliasImportResult(
  imp: { tagStart: number; tagEnd: number; aliasStart: number; aliasEnd: number },
  filePath: string,
  origin: OffsetRange
): DefinitionResult {
  return {
    filePath,
    targetRange: { start: imp.tagStart, end: imp.tagEnd },
    targetSelectionRange: { start: imp.aliasStart, end: imp.aliasEnd },
    originSelectionRange: origin,
    kind: 'alias'
  };
}

function fileStartResult(targetPath: string, origin: OffsetRange, kind: DefinitionKind): DefinitionResult {
  return {
    filePath: targetPath,
    targetRange: { start: 0, end: 0 },
    targetSelectionRange: { start: 0, end: 0 },
    originSelectionRange: origin,
    kind
  };
}

interface ResolvedMacroTarget {
  filePath: string;
  targetRange: OffsetRange;
  targetSelectionRange: OffsetRange;
  params: MacroParam[];
}

function resolveCalledSymbol(
  analysis: TemplateAnalysis,
  name: string,
  kind: 'macro' | 'function',
  offset: number,
  filePath: string,
  repository: TemplateRepository
): ResolvedMacroTarget | undefined {
  const segments = splitName(name).map(s => s.value);
  if (!segments.length) return undefined;

  if (segments.length === 1) {
    const macro = localSymbol(analysis, segments[0], kind);
    if (!macro) return undefined;
    return {
      filePath,
      targetRange: { start: macro.start, end: macro.bodyStart },
      targetSelectionRange: { start: macro.nameStart, end: macro.nameEnd },
      params: macro.params
    };
  }

  const initial: Namespace | undefined = repository.getAliasNamespace(segments[0], filePath, offset);
  if (!initial) return undefined;
  let namespace: Namespace = initial;
  for (let i = 1; i < segments.length - 1; i++) {
    const member: NamespaceMember | undefined = namespace.get(segments[i]);
    if (!member || member.kind !== 'namespace' || !member.namespace) return undefined;
    namespace = member.namespace;
  }
  const target: NamespaceMember | undefined = namespace.get(segments[segments.length - 1]);
  if (!target || target.kind !== kind || !target.definition) return undefined;
  const def = target.definition;
  return {
    filePath: def.filePath,
    targetRange: { start: def.start, end: def.end },
    targetSelectionRange: { start: def.nameStart, end: def.nameEnd },
    params: target.params ?? []
  };
}

function macroCallDefinition(
  analysis: TemplateAnalysis,
  tag: TagInfo,
  offset: number,
  filePath: string,
  repository: TemplateRepository
): DefinitionResult | undefined {
  if (!tag.name) return undefined;
  const relative = offset - tag.nameStart;
  if (relative < 0 || relative > tag.name.length) return undefined;

  const segments = splitName(tag.name);
  const hit = segmentAt(segments, relative);
  if (!hit) return undefined;

  const origin: OffsetRange = {
    start: tag.nameStart + hit.segment.start,
    end: tag.nameStart + hit.segment.end
  };

  const lastIndex = segments.length - 1;

  // Cursor on the called macro name (local or at the end of a namespace).
  if (hit.index === lastIndex) {
    const resolved = resolveCalledSymbol(analysis, tag.name, 'macro', offset, filePath, repository);
    if (!resolved) return undefined;
    return {
      filePath: resolved.filePath,
      targetRange: resolved.targetRange,
      targetSelectionRange: resolved.targetSelectionRange,
      originSelectionRange: origin,
      kind: 'macro'
    };
  }

  // Cursor on an alias/namespace segment.
  if (hit.index === 0) {
    const firstImport = effectiveImport(analysis, segments[0].value, offset);
    if (!firstImport) return undefined;
    return aliasImportResult(firstImport, filePath, origin);
  }

  // Nested alias: walk namespaces up to the clicked segment and use the
  // #import directive recorded in the template that declared the alias.
  const initial: Namespace | undefined = repository.getAliasNamespace(segments[0].value, filePath, offset);
  if (!initial) return undefined;
  let namespace: Namespace = initial;
  for (let i = 1; i <= hit.index; i++) {
    const member: NamespaceMember | undefined = namespace.get(segments[i].value);
    if (!member) return undefined;
    if (i === hit.index) {
      if (member.kind !== 'namespace' || !member.importDeclaration) return undefined;
      const imp = member.importDeclaration;
      return aliasImportResult(imp, imp.filePath, origin);
    }
    if (member.kind !== 'namespace' || !member.namespace) return undefined;
    namespace = member.namespace;
  }
  return undefined;
}

interface NamedArgumentHit {
  name: string;
  start: number;
  end: number;
}

/**
 * Finds a named argument (`name=`) at the top level of a macro call's
 * arguments when the cursor is over the argument name.
 */
function namedArgumentAt(raw: string, relativeOffset: number): NamedArgumentHit | undefined {
  let quote: string | undefined;
  let escaped = false;
  let parens = 0;
  let brackets = 0;
  let braces = 0;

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
    if (ch === '(') { parens++; continue; }
    if (ch === ')') { parens = Math.max(0, parens - 1); continue; }
    if (ch === '[') { brackets++; continue; }
    if (ch === ']') { brackets = Math.max(0, brackets - 1); continue; }
    if (ch === '{') { braces++; continue; }
    if (ch === '}') { braces = Math.max(0, braces - 1); continue; }
    if (parens !== 0 || brackets !== 0 || braces !== 0) continue;

    if (/[A-Za-z_$]/.test(ch)) {
      const match = /^[A-Za-z_$][\w$]*/.exec(raw.slice(i));
      if (!match) continue;
      const name = match[0];
      const nameStart = i;
      const nameEnd = i + name.length;
      let j = nameEnd;
      while (j < raw.length && /\s/.test(raw[j])) j++;
      const isNamed = raw[j] === '=' && raw[j + 1] !== '=';
      if (isNamed && relativeOffset >= nameStart && relativeOffset <= nameEnd) {
        return { name, start: nameStart, end: nameEnd };
      }
      i = nameEnd - 1;
      continue;
    }
  }
  return undefined;
}

function macroNamedArgumentDefinition(
  analysis: TemplateAnalysis,
  tag: TagInfo,
  text: string,
  offset: number,
  filePath: string,
  repository: TemplateRepository
): DefinitionResult | undefined {
  if (offset < tag.argsStart || offset > tag.argsEnd) return undefined;
  const raw = text.slice(tag.argsStart, tag.argsEnd);
  const hit = namedArgumentAt(raw, offset - tag.argsStart);
  if (!hit) return undefined;

  const called = resolveCalledSymbol(analysis, tag.name, 'macro', tag.start, filePath, repository);
  if (!called) return undefined;
  const param = called.params.find(p => p.name === hit.name);
  if (!param || param.nameStart === undefined || param.nameEnd === undefined) return undefined;

  return {
    filePath: called.filePath,
    targetRange: { start: param.nameStart, end: param.nameEnd },
    targetSelectionRange: { start: param.nameStart, end: param.nameEnd },
    originSelectionRange: { start: tag.argsStart + hit.start, end: tag.argsStart + hit.end },
    kind: 'param'
  };
}

function insideString(text: string, from: number, to: number): boolean {
  let quote: string | undefined;
  let escaped = false;
  for (let i = from; i < to; i++) {
    const ch = text[i];
    if (quote) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === quote) quote = undefined;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
  }
  return quote !== undefined;
}

interface FunctionCallHit {
  start: number;
  end: number;
  raw: string;
  segments: NameSegment[];
  relative: number;
}

/**
 * If the cursor is over the name (or alias) of a function call in an
 * expression — `foo(...)` or `alias.foo(...)` — returns the token and segments.
 */
function functionCallAt(text: string, from: number, to: number, offset: number): FunctionCallHit | undefined {
  if (offset < from || offset > to) return undefined;
  if (insideString(text, from, offset)) return undefined;

  const isTokenChar = (ch: string | undefined): boolean => !!ch && /[\w$.]/.test(ch);
  let start = offset;
  while (start > from && isTokenChar(text[start - 1])) start--;
  let end = offset;
  while (end < to && isTokenChar(text[end])) end++;
  while (start < end && text[start] === '.') start++;
  while (end > start && text[end - 1] === '.') end--;
  if (offset < start || offset > end) return undefined;

  const raw = text.slice(start, end);
  if (!/^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/.test(raw)) return undefined;
  if (text[start - 1] === '?') return undefined; // built-in, not user-defined

  let p = end;
  while (p < to && /\s/.test(text[p])) p++;
  if (text[p] !== '(') return undefined;

  return {
    start,
    end,
    raw,
    segments: splitName(raw),
    relative: offset - start
  };
}

function functionDefinitionInExpression(
  analysis: TemplateAnalysis,
  text: string,
  from: number,
  to: number,
  offset: number,
  filePath: string,
  repository: TemplateRepository
): DefinitionResult | undefined {
  const hit = functionCallAt(text, from, to, offset);
  if (!hit || !hit.segments.length) return undefined;
  const segment = segmentAt(hit.segments, hit.relative);
  if (!segment) return undefined;

  const origin: OffsetRange = {
    start: hit.start + segment.segment.start,
    end: hit.start + segment.segment.end
  };
  const lastIndex = hit.segments.length - 1;

  if (segment.index === lastIndex) {
    const resolved = resolveCalledSymbol(analysis, hit.raw, 'function', offset, filePath, repository);
    if (!resolved) return undefined;
    return {
      filePath: resolved.filePath,
      targetRange: resolved.targetRange,
      targetSelectionRange: resolved.targetSelectionRange,
      originSelectionRange: origin,
      kind: 'function'
    };
  }

  if (segment.index === 0) {
    const firstImport = effectiveImport(analysis, hit.segments[0].value, offset);
    if (!firstImport) return undefined;
    return aliasImportResult(firstImport, filePath, origin);
  }

  const initial: Namespace | undefined = repository.getAliasNamespace(hit.segments[0].value, filePath, offset);
  if (!initial) return undefined;
  let namespace: Namespace = initial;
  for (let i = 1; i <= segment.index; i++) {
    const member: NamespaceMember | undefined = namespace.get(hit.segments[i].value);
    if (!member) return undefined;
    if (i === segment.index) {
      if (member.kind !== 'namespace' || !member.importDeclaration) return undefined;
      const imp = member.importDeclaration;
      return aliasImportResult(imp, imp.filePath, origin);
    }
    if (member.kind !== 'namespace' || !member.namespace) return undefined;
    namespace = member.namespace;
  }
  return undefined;
}

function importTagDefinition(
  tag: TagInfo,
  text: string,
  offset: number,
  filePath: string,
  repository: TemplateRepository
): DefinitionResult | undefined {
  if (offset < tag.argsStart || offset > tag.argsEnd) return undefined;
  const raw = text.slice(tag.argsStart, tag.argsEnd);
  const parsed = parseImportArgs(raw);

  const pathStart = tag.argsStart + parsed.pathStart;
  const pathEnd = tag.argsStart + parsed.pathEnd;
  const aliasStart = tag.argsStart + parsed.aliasStart;
  const aliasEnd = tag.argsStart + parsed.aliasEnd;

  const inPath = parsed.hasPathQuote && offset >= pathStart && offset <= pathEnd;
  const inAlias = tag.name === 'import' && parsed.aliasPresent && parsed.alias !== '' &&
    offset >= aliasStart && offset <= aliasEnd;

  if (!inPath && !inAlias) return undefined;

  const resolved = repository.resolveImport(parsed.path, filePath);
  if (!resolved?.path) {
    // Built-in imports (/spring.ftl) have no physical file to open.
    return undefined;
  }
  const origin = inPath ? { start: pathStart, end: pathEnd } : { start: aliasStart, end: aliasEnd };
  return fileStartResult(resolved.path, origin, 'import');
}

/**
 * Resolves "Go to definition" for macro calls (`<@alias.macro>`,
 * `[@alias.macro]`, closing tags and local calls), namespace aliases and
 * `#import`/`#include` paths.
 *
 * Returns `undefined` when the cursor is not on a navigable symbol or when the
 * target does not exist in the workspace (for example, embedded spring.ftl).
 */
export function getDefinitions(
  text: string,
  offset: number,
  filePath: string,
  options: DefinitionOptions
): DefinitionResult | undefined {
  const { repository } = options;
  const analysis = parseTemplate(text, repository.settingsFor(filePath));
  const found = constructAt(analysis, offset);
  if (!found) return undefined;

  if (found.interpolation) {
    return functionDefinitionInExpression(
      analysis, text, found.interpolation.exprStart, found.interpolation.exprEnd,
      offset, filePath, repository
    );
  }

  if (!found.tag) return undefined;
  const tag = found.tag;

  if (tag.kind === 'macroCall' || tag.kind === 'closingMacro') {
    const definition = macroCallDefinition(analysis, tag, offset, filePath, repository);
    if (definition) return definition;
    if (tag.kind === 'macroCall') {
      const named = macroNamedArgumentDefinition(analysis, tag, text, offset, filePath, repository);
      if (named) return named;
      // An argument value may contain a function call: title=components.fn(...)
      if (offset >= tag.argsStart && offset <= tag.argsEnd) {
        return functionDefinitionInExpression(
          analysis, text, tag.argsStart, tag.argsEnd, offset, filePath, repository
        );
      }
    }
    return undefined;
  }

  if (tag.kind === 'directive' && (tag.name === 'import' || tag.name === 'include')) {
    return importTagDefinition(tag, text, offset, filePath, repository);
  }

  if (tag.kind === 'directive' && offset >= tag.argsStart && offset <= tag.argsEnd) {
    // Expressions in directive arguments: <#if components.isActive(user)>
    return functionDefinitionInExpression(
      analysis, text, tag.argsStart, tag.argsEnd, offset, filePath, repository
    );
  }

  return undefined;
}

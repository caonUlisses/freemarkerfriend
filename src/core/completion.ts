import { TemplateRepository, Namespace, NamespaceMember } from './repository';
import {
  BUILTINS,
  DIRECTIVE_CATALOG,
  SPECIAL_VARIABLES,
  directiveSnippet,
  BuiltinDoc
} from './catalog';
import {
  MacroDef,
  MacroParam,
  TagInfo,
  TemplateAnalysis,
  VariableDef,
  constructAt,
  parseTemplate
} from './parser';
import { ModelAttribute } from './spring/bindings';
import { JavaTypeIndex, ResolvedType } from './spring/types';

export type CompletionKind =
  | 'directive'
  | 'function'
  | 'variable'
  | 'property'
  | 'module'
  | 'file'
  | 'keyword'
  | 'snippet'
  | 'constant';

export interface CompletionCandidate {
  label: string;
  kind: CompletionKind;
  insertText: string;
  insertTextFormat: 'plain' | 'snippet';
  detail?: string;
  documentation?: string;
  sortText?: string;
  filterText?: string;
  replaceStart: number;
  replaceEnd: number;
}

export interface SpringGlobalVariable {
  name: string;
  detail: string;
  documentation?: string;
}

export interface CompletionOptions {
  repository: TemplateRepository;
  javaTypes?: JavaTypeIndex;
  /** Attributes do modelo disponíveis para um caminho de template. */
  modelAttributesForTemplate?: (templatePath: string) => ModelAttribute[];
  /** Variáveis globais expostas pelo Spring (Request, Session etc.). */
  springGlobals?: SpringGlobalVariable[] | ((templatePath: string) => SpringGlobalVariable[]);
}

class CompletionBuilder {
  readonly items: CompletionCandidate[] = [];

  add(item: CompletionCandidate): void {
    if (this.items.some(existing => existing.label === item.label && existing.replaceStart === item.replaceStart)) return;
    this.items.push(item);
  }
}

interface VariableInfo {
  name: string;
  type?: ResolvedType;
  detail?: string;
  documentation?: string;
  sortGroup: number;
  source: 'spring' | 'local' | 'loop' | 'param' | 'assign' | 'alias' | 'global';
}

export function getCompletions(
  text: string,
  offset: number,
  filePath: string,
  options: CompletionOptions
): CompletionCandidate[] {
  const { repository } = options;
  const analysis = parseTemplate(text, repository.settingsFor(filePath));
  const found = constructAt(analysis, offset);
  if (!found) return [];
  if (found.tag) return completeTag(analysis, found.tag, text, offset, filePath, options);
  if (found.interpolation) {
    return completeExpression(analysis, text, found.interpolation.exprStart, offset, filePath, options);
  }
  return [];
}

function completeTag(
  analysis: TemplateAnalysis,
  tag: TagInfo,
  text: string,
  offset: number,
  filePath: string,
  options: CompletionOptions
): CompletionCandidate[] {
  if (tag.kind === 'comment') return [];
  if (tag.kind === 'closingDirective' || tag.kind === 'closingMacro') {
    return [];
  }
  if (tag.kind !== 'directive' && tag.kind !== 'macroCall') return [];
  if (offset < tag.nameStart) return [];

  const style = analysis.syntax.tag;
  const nameRegion = text.slice(tag.nameStart, offset);
  // Após `<# ` (sem nome) ainda estamos preenchendo o nome; o espaço é
  // substituído junto com o texto digitado.
  if (!tag.name && /^\s*$/.test(nameRegion)) {
    if (tag.kind === 'directive') {
      return completeDirectiveName('', tag.nameStart, offset, style);
    }
    return completeMacroName(analysis, '', tag, offset, filePath, options);
  }
  // Região do nome: sem espaços e apenas caracteres válidos de nome/caminho.
  const inNameRegion = offset <= tag.nameEnd || /^[\w$@.]*$/.test(nameRegion);
  if (inNameRegion && /^[\w$@.]*$/.test(nameRegion)) {
    if (tag.kind === 'directive') {
      return completeDirectiveName(nameRegion, tag.nameStart, offset, style);
    }
    return completeMacroName(analysis, nameRegion, tag, offset, filePath, options);
  }

  // Argumentos de tags.
  if (tag.kind === 'directive' && (tag.name === 'import' || tag.name === 'include')) {
    return completeImportPath(tag, text, offset, filePath, options);
  }
  return completeExpression(analysis, text, tag.argsStart, offset, filePath, options);
}

function completeDirectiveName(
  typed: string,
  replaceStart: number,
  offset: number,
  style: 'angle' | 'square'
): CompletionCandidate[] {
  const builder = new CompletionBuilder();
  const prefixLength = typed.length;
  for (const doc of DIRECTIVE_CATALOG) {
    builder.add({
      label: doc.name,
      kind: 'directive',
      insertText: directiveSnippet(doc, style),
      insertTextFormat: 'snippet',
      detail: doc.category,
      documentation: doc.description,
      sortText: `0_${doc.name}`,
      replaceStart: offset - prefixLength,
      replaceEnd: offset
    });
  }
  return builder.items;
}

function macroCallSnippet(
  member: NamespaceMember,
  fullCallName: string,
  style: 'angle' | 'square'
): string {
  const params = member.params ?? [];
  const required = params.filter(p => p.defaultValue === undefined && !p.variadic);
  let args = '';
  let index = 1;
  for (const param of required) {
    args += ` ${param.name}="\${${index}:${param.name}}"`;
    index++;
  }
  const bodyTab = index;
  const open = style === 'angle' ? '<@' : '[@';
  const closeOpen = style === 'angle' ? '</@' : '[/@';
  if (member.kind === 'macro' && member.hasNested) {
    return `${member.name}${args}${style === 'angle' ? '>' : ']'}\${${bodyTab}:}${closeOpen}${fullCallName}${style === 'angle' ? '>' : ']'}`;
  }
  return `${member.name}${args}${style === 'angle' ? '/>' : '/]'}`;
}

function completeMacroName(
  analysis: TemplateAnalysis,
  nameRegion: string,
  tag: TagInfo,
  offset: number,
  filePath: string,
  options: CompletionOptions
): CompletionCandidate[] {
  const { repository } = options;
  const style = analysis.syntax.tag;
  const builder = new CompletionBuilder();

  const lastDot = nameRegion.lastIndexOf('.');
  if (lastDot !== -1) {
    const ownerPath = nameRegion.slice(0, lastDot);
    const typed = nameRegion.slice(lastDot + 1);
    const segments = ownerPath.split('.').filter(Boolean);
    if (!segments.length) return [];
    const namespace = resolveNamespaceChain(segments, filePath, repository, offset);
    if (!namespace) return [];
    const fullPrefix = `${segments.join('.')}.`;
    for (const member of namespace.values()) {
      if (member.kind !== 'macro') continue;
      const fullName = fullPrefix + member.name;
      builder.add({
        label: member.name,
        kind: 'function',
        insertText: macroCallSnippet(member, fullName, style),
        insertTextFormat: 'snippet',
        detail: `macro · ${namespaceDetail(member, segments.join('.'))}`,
        documentation: macroDocumentation(member),
        sortText: `1_${member.name}`,
        replaceStart: offset - typed.length,
        replaceEnd: offset
      });
    }
    return builder.items;
  }

  const typed = nameRegion;
  // Macros locais.
  for (const macro of analysis.macros) {
    if (macro.kind !== 'macro' || !macro.name) continue;
    const member: NamespaceMember = {
      name: macro.name,
      kind: 'macro',
      params: macro.params,
      hasNested: macro.hasNested,
      sourcePath: filePath
    };
    builder.add({
      label: macro.name,
      kind: 'function',
      insertText: macroCallSnippet(member, macro.name, style),
      insertTextFormat: 'snippet',
      detail: 'macro local',
      documentation: macroDocumentation(member),
      sortText: `0_${macro.name}`,
      replaceStart: offset - typed.length,
      replaceEnd: offset
    });
  }

  // Macros de namespaces importados, ofertadas já com o alias.
  for (const { alias, namespace } of repository.getAliases(filePath, offset)) {
    for (const member of namespace.values()) {
      if (member.kind !== 'macro') continue;
      const fullName = `${alias}.${member.name}`;
      builder.add({
        label: fullName,
        kind: 'function',
        insertText: macroCallSnippet(member, fullName, style),
        insertTextFormat: 'snippet',
        detail: `macro importada · ${alias}`,
        documentation: macroDocumentation(member),
        sortText: `2_${fullName}`,
        filterText: fullName,
        replaceStart: offset - typed.length,
        replaceEnd: offset
      });
    }
  }

  return builder.items;
}

function namespaceDetail(member: NamespaceMember, prefix: string): string {
  return member.sourcePath ? prefix : 'namespace';
}

function macroDocumentation(member: NamespaceMember): string {
  const params = (member.params ?? []).map(p => {
    if (p.variadic) return `${p.name}...`;
    return p.defaultValue !== undefined ? `${p.name}=${p.defaultValue}` : p.name;
  });
  const lines: string[] = [];
  if (member.description) lines.push(member.description, '');
  lines.push(`${member.kind} ${member.name}(${params.join(', ')})`);
  if (member.sourcePath) lines.push('', `Origem: ${member.sourcePath}`);
  return lines.join('\n');
}

function resolveNamespaceChain(segments: string[], filePath: string, repository: TemplateRepository, offset: number): Namespace | undefined {
  if (!segments.length) return undefined;
  const initial: Namespace | undefined = repository.getAliasNamespace(segments[0], filePath, offset);
  if (!initial) return undefined;
  let current: Namespace = initial;
  for (let i = 1; i < segments.length; i++) {
    const member: NamespaceMember | undefined = current.get(segments[i]);
    if (!member || member.kind !== 'namespace' || !member.namespace) return undefined;
    current = member.namespace;
  }
  return current;
}

function completeImportPath(
  tag: TagInfo,
  text: string,
  offset: number,
  filePath: string,
  options: CompletionOptions
): CompletionCandidate[] {
  if (offset < tag.argsStart) return [];
  const raw = text.slice(tag.argsStart, offset);
  let i = 0;
  while (i < raw.length && /\s/.test(raw[i])) i++;
  if (i >= raw.length || (raw[i] !== '"' && raw[i] !== "'")) return [];
  const quote = raw[i];
  const pathStart = tag.argsStart + i + 1;
  let escaped = false;
  for (let k = i + 1; k < raw.length; k++) {
    const ch = raw[k];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      continue;
    }
    if (ch === quote) {
      // A string já foi fechada antes do cursor: não é mais caminho.
      return [];
    }
  }
  const typed = text.slice(pathStart, offset);
  const builder = new CompletionBuilder();
  for (const suggestion of options.repository.templateSuggestions(filePath)) {
    builder.add({
      label: suggestion,
      kind: 'file',
      insertText: suggestion,
      insertTextFormat: 'plain',
      detail: 'template',
      sortText: suggestion.startsWith('/') ? `1_${suggestion}` : `0_${suggestion}`,
      replaceStart: pathStart,
      replaceEnd: offset
    });
  }
  // Evita variável não usada; mantém o typed apenas para clareza.
  void typed;
  return builder.items;
}

interface StringState {
  inString: boolean;
}

function stringStateAt(text: string, from: number, to: number): StringState {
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
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
  }
  return { inString: quote !== undefined };
}

function completeExpression(
  analysis: TemplateAnalysis,
  text: string,
  exprStart: number,
  offset: number,
  filePath: string,
  options: CompletionOptions
): CompletionCandidate[] {
  if (offset < exprStart) return [];
  const prefix = text.slice(exprStart, offset);
  if (stringStateAt(text, exprStart, offset).inString) return [];

  // Built-ins: `valor?`
  const builtinMatch = /\?([A-Za-z_][\w]*)?$/.exec(prefix);
  if (builtinMatch) {
    const typed = builtinMatch[1] ?? '';
    return builtinCandidates(typed, offset, BUILTINS);
  }

  // Variáveis especiais: `.` no início de expressão/operador.
  const specialMatch = /(^|[\s(,=+\-*/%!&|?:])\.\s*([A-Za-z_][\w]*)?$/.exec(prefix);
  if (specialMatch) {
    const typed = specialMatch[2] ?? '';
    const builder = new CompletionBuilder();
    for (const special of SPECIAL_VARIABLES) {
      builder.add({
        label: `.${special.name.slice(1)}`,
        kind: 'variable',
        insertText: special.name.slice(1),
        insertTextFormat: 'plain',
        detail: 'variável especial',
        documentation: special.description,
        sortText: `3_${special.name}`,
        filterText: `.${special.name.slice(1)}`,
        replaceStart: offset - typed.length,
        replaceEnd: offset
      });
    }
    return builder.items;
  }

  // Cadeia `alias.membro`, `var.propriedade`.
  const memberMatch = /([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\.\s*([A-Za-z_$][\w$]*)?$/.exec(prefix);
  if (memberMatch) {
    const ownerSegments = memberMatch[1].split('.');
    const typed = memberMatch[2] ?? '';
    return completeMemberChain(analysis, ownerSegments, typed, offset, filePath, options);
  }

  // Não sugere variáveis onde o parser espera um nome, como `list xs as |`.
  if (/\bas\s+[A-Za-z_$][\w$]*$/.test(prefix) || /\bas\s+$/.test(prefix)) {
    return [];
  }

  const typedMatch = /([A-Za-z_$][\w$]*)$/.exec(prefix);
  const typed = typedMatch ? typedMatch[1] : '';
  const builder = new CompletionBuilder();
  const variables = collectVisibleVariables(analysis, offset, filePath, options);
  for (const variable of variables) {
    if (variable.name.startsWith('.')) continue;
    let detail = variable.detail;
    let documentation = variable.documentation;
    if (variable.type) {
      const typeText = variable.type.display;
      detail = detail ? `${typeText} · ${detail}` : typeText;
    }
    builder.add({
      label: variable.name,
      kind: variable.source === 'spring' ? 'property' : 'variable',
      insertText: variable.name,
      insertTextFormat: 'plain',
      detail,
      documentation,
      sortText: `${variable.sortGroup}_${variable.name}`,
      replaceStart: offset - typed.length,
      replaceEnd: offset
    });
  }

  // Namespaces importados também são valores utilizáveis em expressões.
  for (const { alias } of options.repository.getAliases(filePath, offset)) {
    builder.add({
      label: alias,
      kind: 'module',
      insertText: alias,
      insertTextFormat: 'plain',
      detail: 'namespace importado',
      sortText: `2_${alias}`,
      replaceStart: offset - typed.length,
      replaceEnd: offset
    });
  }
  return builder.items;
}

function functionCallSnippet(member: NamespaceMember): string {
  const params = member.params ?? [];
  if (!params.length) return `${member.name}()`;
  let index = 1;
  const args = params.map(param => {
    if (param.variadic) return `\${${index}:${param.name}...}`;
    return `\${${index++}:${param.name}}`;
  });
  return `${member.name}(${args.join(', ')})`;
}

function builtinCandidates(typed: string, offset: number, catalog: BuiltinDoc[]): CompletionCandidate[] {
  const builder = new CompletionBuilder();
  for (const builtin of catalog) {
    builder.add({
      label: builtin.name,
      kind: 'function',
      insertText: builtin.snippet ?? builtin.name,
      insertTextFormat: builtin.snippet ? 'snippet' : 'plain',
      detail: builtin.category,
      documentation: builtin.description,
      sortText: `0_${builtin.name}`,
      replaceStart: offset - typed.length,
      replaceEnd: offset
    });
  }
  return builder.items;
}

function completeMemberChain(
  analysis: TemplateAnalysis,
  ownerSegments: string[],
  typed: string,
  offset: number,
  filePath: string,
  options: CompletionOptions
): CompletionCandidate[] {
  const { repository, javaTypes } = options;
  const builder = new CompletionBuilder();
  const base = ownerSegments[0];

  // 1) Namespace importado: alias.membro[.membro]
  if (repository.getAliasNamespace(base, filePath, offset)) {
    const namespace = resolveNamespaceChain(ownerSegments, filePath, repository, offset);
    if (!namespace) return [];
    for (const member of namespace.values()) {
      if (member.kind === 'macro') continue;
      if (member.kind === 'namespace') {
        builder.add({
          label: member.name,
          kind: 'module',
          insertText: `${member.name}.`,
          insertTextFormat: 'plain',
          detail: 'namespace importado',
          sortText: `2_${member.name}`,
          replaceStart: offset - typed.length,
          replaceEnd: offset
        });
        continue;
      }
      const isFunction = member.kind === 'function';
      builder.add({
        label: member.name,
        kind: isFunction ? 'function' : 'variable',
        insertText: isFunction ? functionCallSnippet(member) : member.name,
        insertTextFormat: isFunction ? 'snippet' : 'plain',
        detail: isFunction ? 'função importada' : 'valor importado',
        documentation: macroDocumentation(member),
        sortText: `1_${member.name}`,
        replaceStart: offset - typed.length,
        replaceEnd: offset
      });
    }
    return builder.items;
  }

  // 2) Propriedades de um tipo Java conhecido.
  if (!javaTypes) return [];
  let type = resolveVariableType(ownerSegments[0], analysis, offset, filePath, options, new Set());
  if (!type) return [];
  for (let i = 1; i < ownerSegments.length; i++) {
    type = javaTypes.propertyType(type, ownerSegments[i]);
    if (!type) return [];
  }
  for (const prop of javaTypes.propertiesOf(type)) {
    const doc = prop.kind === 'getter' ? 'getter' : prop.kind === 'component' ? 'componente de record' : 'campo';
    builder.add({
      label: prop.name,
      kind: 'property',
      insertText: prop.name,
      insertTextFormat: 'plain',
      detail: `${prop.type.display} · ${doc}`,
      documentation: `Propriedade \`${prop.name}\` de ${type.display} (${doc}).`,
      sortText: `1_${prop.name}`,
      replaceStart: offset - typed.length,
      replaceEnd: offset
    });
  }
  return builder.items;
}

function collectVisibleVariables(
  analysis: TemplateAnalysis,
  offset: number,
  filePath: string,
  options: CompletionOptions
): VariableInfo[] {
  const result: VariableInfo[] = [];
  const seen = new Set<string>();

  const add = (info: VariableInfo): void => {
    if (seen.has(info.name)) return;
    seen.add(info.name);
    result.push(info);
  };

  // Locais: parâmetros, loops, assigns.
  const locals = analysis.variables
    .filter(v => offset >= v.scopeStart && offset <= v.scopeEnd)
    .sort((a, b) => {
      // Escopos menores (mais internos) primeiro.
      const sizeA = a.scopeEnd - a.scopeStart;
      const sizeB = b.scopeEnd - b.scopeStart;
      return sizeA - sizeB;
    });
  for (const v of locals) {
    const type = resolveVariableType(v.name, analysis, offset, filePath, options, new Set());
    const detail = v.kind === 'loop' ? 'variável de loop' : v.kind === 'param' ? 'parâmetro' : 'variável';
    add({
      name: v.name,
      type,
      detail,
      sortGroup: v.kind === 'param' || v.kind === 'loop' ? 0 : 1,
      source: v.kind
    });
  }

  // Globais do Spring (podem depender do projeto do template).
  const globals = typeof options.springGlobals === 'function'
    ? options.springGlobals(filePath)
    : options.springGlobals ?? [];
  for (const global of globals) {
    add({
      name: global.name,
      detail: global.detail,
      documentation: global.documentation,
      sortGroup: 3,
      source: 'global'
    });
  }

  // Attributes do modelo Spring.
  for (const attr of getModelAttributes(filePath, options)) {
    add({
      name: attr.name,
      type: attr.type,
      detail: attr.origin,
      documentation: modelAttributeDocumentation(attr),
      sortGroup: 2,
      source: 'spring'
    });
  }

  return result;
}

function getModelAttributes(filePath: string, options: CompletionOptions): ModelAttribute[] {
  return options.modelAttributesForTemplate?.(filePath) ?? [];
}

function modelAttributeDocumentation(attr: ModelAttribute): string {
  const lines: string[] = [];
  if (attr.type) lines.push(`Tipo: \`${attr.type.display}\``);
  lines.push(`Origem: ${attr.origin}`);
  return lines.join('\n');
}

function resolveVariableType(
  name: string,
  analysis: TemplateAnalysis,
  offset: number,
  filePath: string,
  options: CompletionOptions,
  visiting: Set<string>
): ResolvedType | undefined {
  if (!options.javaTypes) return undefined;
  const { javaTypes } = options;

  // Variável de loop mais interna que contém a posição. Ela sombreia um
  // attribute Spring com o mesmo nome.
  const loops = analysis.variables
    .filter(v => v.name === name && v.kind === 'loop' &&
      offset >= v.scopeStart && offset <= v.scopeEnd)
    .sort((a, b) => (a.scopeEnd - a.scopeStart) - (b.scopeEnd - b.scopeStart));
  const loop = loops[0];
  if (loop) {
    if (!loop.sourceExpr) return undefined;
    const key = `${loop.name}@${loop.scopeStart}`;
    if (visiting.has(key)) return undefined;
    visiting.add(key);
    try {
      // A expressão iterada é avaliada antes de a variável de loop existir.
      const sourceType = resolveExpressionChainType(
        loop.sourceExpr, analysis, Math.max(0, loop.scopeStart - 1), filePath, options, visiting
      );
      if (!sourceType) return undefined;
      if (loop.loopIndex === 1) return javaTypes.mapValueType(sourceType);
      return javaTypes.elementType(sourceType);
    } finally {
      visiting.delete(key);
    }
  }

  const springAttr = getModelAttributes(filePath, options).find(a => a.name === name);
  if (springAttr?.type) return springAttr.type;
  return undefined;
}

function resolveExpressionChainType(
  expr: string,
  analysis: TemplateAnalysis,
  offset: number,
  filePath: string,
  options: CompletionOptions,
  visiting: Set<string>
): ResolvedType | undefined {
  const match = /^\s*([A-Za-z_$][\w$]*)((?:\.[A-Za-z_$][\w$]*)*)\s*$/.exec(expr);
  if (!match || !options.javaTypes) return undefined;
  let type = resolveVariableType(match[1], analysis, offset, filePath, options, visiting);
  if (!type) return undefined;
  if (match[2]) {
    const props = match[2].slice(1).split('.');
    for (const prop of props) {
      type = options.javaTypes.propertyType(type, prop);
      if (!type) return undefined;
    }
  }
  return type;
}

/** Usado em testes e pelo servidor para validar um caminho de template. */
export function completionDebugInfo(text: string, offset: number, filePath: string, options: CompletionOptions): object {
  const analysis = parseTemplate(text, options.repository.settingsFor(filePath));
  return { syntax: analysis.syntax, macros: analysis.macros, imports: analysis.imports, found: constructAt(analysis, offset) };
}

// Mantém o tipo importado usado para clareza de API em chamadas externas.
export type { MacroDef, MacroParam, VariableDef };

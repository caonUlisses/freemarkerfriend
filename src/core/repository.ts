import * as path from 'node:path';
import { MacroParam, TemplateAnalysis, parseTemplate } from './parser';
import { SyntaxSettings, DEFAULT_SYNTAX_SETTINGS } from './syntax';
import { SPRING_FTL_ENTRIES } from './springFtl';

export type NamespaceMemberKind = 'macro' | 'function' | 'variable' | 'namespace';

export interface DefinitionLocation {
  filePath: string;
  /** Faixa do construct completo (por exemplo, o tag de abertura da macro). */
  start: number;
  end: number;
  /** Faixa precisa do nome do símbolo. */
  nameStart: number;
  nameEnd: number;
}

export interface ImportDeclarationLocation {
  /** Arquivo que contém a diretiva #import. */
  filePath: string;
  tagStart: number;
  tagEnd: number;
  aliasStart: number;
  aliasEnd: number;
  pathStart: number;
  pathEnd: number;
  /** Arquivo de destino resolvido, quando houver. */
  targetPath?: string;
}

export interface NamespaceMember {
  name: string;
  kind: NamespaceMemberKind;
  params?: MacroParam[];
  hasNested?: boolean;
  description?: string;
  sourcePath?: string;
  /** Localização da definição, para macros/funções de arquivos do workspace. */
  definition?: DefinitionLocation;
  /** Onde este namespace foi importado (presente em kind === 'namespace'). */
  importDeclaration?: ImportDeclarationLocation;
  /** Presente quando kind === 'namespace'. */
  namespace?: Namespace;
}

export type Namespace = Map<string, NamespaceMember>;

export interface ResolvedImport {
  /** Caminho absoluto do template, quando encontrado no workspace. */
  path?: string;
  /** Nome de um namespace embutido, como `/spring.ftl`. */
  builtin?: string;
}

export interface RepositoryOptions {
  /** Diretórios que funcionam como raiz de classpath para imports absolutos. */
  templateRoots: string[];
  syntaxSettings?: SyntaxSettings;
  /** Configuração de sintaxe por arquivo; sobrepõe syntaxSettings. */
  syntaxSettingsForPath?: (filePath: string) => SyntaxSettings | undefined;
}

export function buildBuiltinNamespaces(): Map<string, Namespace> {
  const spring: Namespace = new Map();
  for (const entry of SPRING_FTL_ENTRIES) {
    spring.set(entry.name, {
      name: entry.name,
      kind: entry.kind,
      params: entry.params,
      hasNested: false,
      description: entry.description,
      sourcePath: '/spring.ftl'
    });
  }
  return new Map([['/spring.ftl', spring]]);
}

function normalizeImportPath(p: string): string {
  return p.replace(/\\/g, '/');
}

/**
 * Repositório em memória de templates, responsável por analisar arquivos e
 * resolver namespaces de import. Não toca no disco: o servidor LSP fornece o
 * mapa de caminhos absolutos para conteúdo.
 */
export class TemplateRepository {
  private analyses = new Map<string, { text: string; analysis: TemplateAnalysis }>();
  private builtinNamespaces: Map<string, Namespace>;

  constructor(
    public templates: Map<string, string>,
    private options: RepositoryOptions,
    builtins?: Map<string, Namespace>
  ) {
    this.builtinNamespaces = builtins ?? buildBuiltinNamespaces();
  }

  setTemplates(templates: Map<string, string>): void {
    this.templates = templates;
    this.analyses.clear();
  }

  get templateRoots(): string[] {
    return this.options.templateRoots;
  }

  settingsFor(filePath: string): SyntaxSettings {
    return this.options.syntaxSettingsForPath?.(filePath) ?? this.options.syntaxSettings ?? DEFAULT_SYNTAX_SETTINGS;
  }

  setText(filePath: string, text: string): void {
    this.templates.set(filePath, text);
    this.analyses.delete(filePath);
  }

  deleteText(filePath: string): void {
    this.templates.delete(filePath);
    this.analyses.delete(filePath);
  }

  getText(filePath: string): string | undefined {
    return this.templates.get(filePath);
  }

  getAnalysis(filePath: string): TemplateAnalysis | undefined {
    const text = this.templates.get(filePath);
    if (text === undefined) return undefined;
    const cached = this.analyses.get(filePath);
    if (cached && cached.text === text) return cached.analysis;
    const analysis = parseTemplate(text, this.settingsFor(filePath));
    this.analyses.set(filePath, { text, analysis });
    return analysis;
  }

  /**
   * Resolve o caminho de um import. Imports relativos partem do diretório do
   * template atual; imports iniciados por `/` partem das raízes de classpath.
   */
  resolveImport(importPath: string, fromPath: string): ResolvedImport | undefined {
    if (!importPath) return undefined;
    const normalized = normalizeImportPath(importPath);

    if (normalized.startsWith('/')) {
      for (const root of this.options.templateRoots) {
        const rootAbs = path.resolve(root);
        const candidate = path.resolve(rootAbs, `.${normalized}`);
        if (!isInside(rootAbs, candidate)) continue;
        if (this.templates.has(candidate)) return { path: candidate };
      }
    } else {
      const candidate = path.resolve(path.dirname(fromPath), normalized);
      if (this.templates.has(candidate)) return { path: candidate };
    }

    const builtinKey = normalized.startsWith('/') ? normalized : `/${normalized}`;
    if (this.builtinNamespaces.has(builtinKey) && normalized === '/spring.ftl') {
      return { builtin: builtinKey };
    }
    if (normalized === 'spring.ftl') {
      // spring.ftl normalmente é importado como `/spring.ftl`; aceitamos a
      // forma relativa quando não existe arquivo local com esse nome.
      return { builtin: '/spring.ftl' };
    }
    return undefined;
  }

  /**
   * Namespace exportado por um template: macros, funções, variáveis de
   * namespace e imports (recursivamente, com proteção contra ciclos).
   */
  getTemplateNamespace(filePath: string, stack: Set<string> = new Set()): Namespace | undefined {
    if (stack.has(filePath)) return new Map();
    const analysis = this.getAnalysis(filePath);
    if (!analysis) return undefined;
    const nextStack = new Set(stack);
    nextStack.add(filePath);
    const namespace: Namespace = new Map();

    for (const macro of analysis.macros) {
      if (!macro.name) continue;
      namespace.set(macro.name, {
        name: macro.name,
        kind: macro.kind,
        params: macro.params,
        hasNested: macro.hasNested,
        sourcePath: filePath,
        definition: {
          filePath,
          start: macro.start,
          // O tag de abertura da macro/função, não o corpo inteiro.
          end: macro.bodyStart,
          nameStart: macro.nameStart,
          nameEnd: macro.nameEnd
        }
      });
    }

    for (const variable of analysis.variables) {
      if (variable.kind !== 'assign' && variable.kind !== 'global') continue;
      if (namespace.has(variable.name)) continue;
      namespace.set(variable.name, {
        name: variable.name,
        kind: 'variable',
        sourcePath: filePath
      });
    }

    for (const imp of analysis.imports) {
      if (!imp.alias) continue;
      const resolved = this.resolveImport(imp.path, filePath);
      if (!resolved) continue;
      const nested = resolved.path
        ? this.getTemplateNamespace(resolved.path, nextStack)
        : resolved.builtin
          ? this.builtinNamespaces.get(resolved.builtin)
          : undefined;
      if (!nested) continue;
      namespace.set(imp.alias, {
        name: imp.alias,
        kind: 'namespace',
        namespace: nested,
        sourcePath: resolved.path ?? resolved.builtin,
        importDeclaration: {
          filePath,
          tagStart: imp.tagStart,
          tagEnd: imp.tagEnd,
          aliasStart: imp.aliasStart,
          aliasEnd: imp.aliasEnd,
          pathStart: imp.pathStart,
          pathEnd: imp.pathEnd,
          targetPath: resolved.path
        }
      });
    }

    return namespace;
  }

  /** Namespace referenciado por um import a partir de um template. */
  getImportedNamespace(importPath: string, fromPath: string, stack: Set<string> = new Set()): Namespace | undefined {
    const resolved = this.resolveImport(importPath, fromPath);
    if (!resolved) return undefined;
    if (resolved.builtin) return this.builtinNamespaces.get(resolved.builtin);
    if (resolved.path) return this.getTemplateNamespace(resolved.path, stack);
    return undefined;
  }

  /**
   * Namespace de um alias de import declarado no template atual. Quando
   * `offset` é informado, considera apenas imports executados antes da
   * posição (o último antes do cursor vence).
   */
  getAliasNamespace(alias: string, fromPath: string, offset?: number): Namespace | undefined {
    const analysis = this.getAnalysis(fromPath);
    if (!analysis) return undefined;
    let found: string | undefined;
    for (const imp of analysis.imports) {
      if (offset !== undefined && imp.tagStart > offset) continue;
      if (imp.alias === alias) found = imp.path;
    }
    if (found === undefined) return undefined;
    return this.getImportedNamespace(found, fromPath);
  }

  /** Caminhos relativos de todos os templates disponíveis para completion. */
  templateSuggestions(fromPath: string): string[] {
    const suggestions = new Set<string>();
    const fromDir = path.dirname(fromPath);
    for (const file of this.templates.keys()) {
      if (!isTemplateFile(file)) continue;
      if (path.resolve(file) === path.resolve(fromPath)) continue;
      const relative = normalizeImportPath(path.relative(fromDir, file));
      if (relative) suggestions.add(relative);
      for (const root of this.options.templateRoots) {
        const rootAbs = path.resolve(root);
        if (isInside(rootAbs, file)) {
          const abs = normalizeImportPath(path.relative(rootAbs, file));
          if (abs) suggestions.add(`/${abs}`);
        }
      }
    }
    if (!this.templates.has(path.resolve(path.dirname(fromPath), 'spring.ftl'))) {
      suggestions.add('/spring.ftl');
    }
    return [...suggestions].sort((a, b) => a.localeCompare(b));
  }

  getAliases(fromPath: string, offset?: number): { alias: string; namespace: Namespace }[] {
    const analysis = this.getAnalysis(fromPath);
    if (!analysis) return [];
    const result: { alias: string; namespace: Namespace }[] = [];
    // Último alias executado antes do cursor vence.
    const byAlias = new Map<string, string>();
    for (const imp of analysis.imports) {
      if (offset !== undefined && imp.tagStart > offset) continue;
      if (imp.alias) byAlias.set(imp.alias, imp.path);
    }
    for (const [alias, importPath] of byAlias) {
      const namespace = this.getImportedNamespace(importPath, fromPath);
      if (!namespace) continue;
      result.push({ alias, namespace });
    }
    return result;
  }
}

export function isTemplateFile(filePath: string): boolean {
  return /\.(ftl|ftlh|ftlx)$/i.test(filePath);
}

export function isInside(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative) || relative === '';
}

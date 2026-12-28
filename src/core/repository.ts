import * as path from 'node:path';
import { MacroParam, TemplateAnalysis, parseTemplate } from './parser';
import { SyntaxSettings, DEFAULT_SYNTAX_SETTINGS } from './syntax';
import { SPRING_FTL_ENTRIES } from './springFtl';

export type NamespaceMemberKind = 'macro' | 'function' | 'variable' | 'namespace';

export interface DefinitionLocation {
  filePath: string;
  /** Range of the full construct (for example, the macro opening tag). */
  start: number;
  end: number;
  /** Precise range of the symbol name. */
  nameStart: number;
  nameEnd: number;
}

export interface ImportDeclarationLocation {
  /** File containing the #import directive. */
  filePath: string;
  tagStart: number;
  tagEnd: number;
  aliasStart: number;
  aliasEnd: number;
  pathStart: number;
  pathEnd: number;
  /** Resolved target file, when available. */
  targetPath?: string;
}

export interface NamespaceMember {
  name: string;
  kind: NamespaceMemberKind;
  params?: MacroParam[];
  hasNested?: boolean;
  description?: string;
  sourcePath?: string;
  /** Definition location for macros/functions from workspace files. */
  definition?: DefinitionLocation;
  /** Where this namespace was imported (present when kind === 'namespace'). */
  importDeclaration?: ImportDeclarationLocation;
  /** Present when kind === 'namespace'. */
  namespace?: Namespace;
}

export type Namespace = Map<string, NamespaceMember>;

export interface ResolvedImport {
  /** Absolute template path, when found in the workspace. */
  path?: string;
  /** Name of a built-in namespace, such as `/spring.ftl`. */
  builtin?: string;
}

export interface RepositoryOptions {
  /** Directories acting as classpath roots for absolute imports. */
  templateRoots: string[];
  syntaxSettings?: SyntaxSettings;
  /** Per-file syntax settings; overrides syntaxSettings. */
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
 * In-memory template repository responsible for analyzing files and
 * resolving import namespaces. It does not touch disk: the LSP server provides
 * the map of absolute paths to content.
 */
export class TemplateRepository {
  private analyses = new Map<string, { text: string; analysis: TemplateAnalysis }>();
  private builtinNamespaces: Map<string, Namespace>;
  private namespaceCache = new Map<string, { namespace: Namespace; dependencies: Set<string> }>();
  private importCache = new Map<string, ResolvedImport | undefined>();
  private suggestionsCache = new Map<string, string[]>();

  constructor(
    public templates: Map<string, string>,
    private options: RepositoryOptions,
    builtins?: Map<string, Namespace>
  ) {
    this.builtinNamespaces = builtins ?? buildBuiltinNamespaces();
  }

  private clearResolutionCaches(): void {
    this.namespaceCache.clear();
    this.importCache.clear();
    this.suggestionsCache.clear();
  }

  private invalidateNamespaceFor(filePath: string): void {
    const stale: string[] = [];
    for (const [key, entry] of this.namespaceCache) {
      if (key === filePath || entry.dependencies.has(filePath)) stale.push(key);
    }
    for (const key of stale) this.namespaceCache.delete(key);
  }

  setTemplates(templates: Map<string, string>): void {
    this.templates = templates;
    this.analyses.clear();
    this.clearResolutionCaches();
  }

  setTemplateRoots(templateRoots: string[]): void {
    const current = this.options.templateRoots;
    if (current.length === templateRoots.length &&
        current.every((root, index) => root === templateRoots[index])) {
      return;
    }
    this.options.templateRoots = templateRoots;
    this.clearResolutionCaches();
  }

  get templateRoots(): string[] {
    return this.options.templateRoots;
  }

  settingsFor(filePath: string): SyntaxSettings {
    return this.options.syntaxSettingsForPath?.(filePath) ?? this.options.syntaxSettings ?? DEFAULT_SYNTAX_SETTINGS;
  }

  setText(filePath: string, text: string): void {
    if (this.templates.get(filePath) === text) return;
    const existed = this.templates.has(filePath);
    this.templates.set(filePath, text);
    this.analyses.delete(filePath);
    if (!existed) {
      this.clearResolutionCaches();
    } else {
      this.invalidateNamespaceFor(filePath);
    }
  }

  deleteText(filePath: string): void {
    this.templates.delete(filePath);
    this.analyses.delete(filePath);
    this.clearResolutionCaches();
  }

  getText(filePath: string): string | undefined {
    return this.templates.get(filePath);
  }

  getAnalysis(filePath: string): TemplateAnalysis | undefined {
    const text = this.templates.get(filePath);
    if (text === undefined) return undefined;
    return this.getAnalysisFor(filePath, text);
  }

  /** Analyzes the given text, reusing the cache when it is unchanged. */
  getAnalysisFor(filePath: string, text: string): TemplateAnalysis {
    const cached = this.analyses.get(filePath);
    if (cached && cached.text === text) return cached.analysis;
    const analysis = parseTemplate(text, this.settingsFor(filePath));
    this.analyses.set(filePath, { text, analysis });
    return analysis;
  }

  /**
   * Resolves an import path. Relative imports start from the current template
   * directory; imports starting with `/` start from the classpath roots.
   */
  resolveImport(importPath: string, fromPath: string): ResolvedImport | undefined {
    if (!importPath) return undefined;
    const cacheKey = `${fromPath}\u0000${importPath}`;
    if (this.importCache.has(cacheKey)) return this.importCache.get(cacheKey);
    const resolved = this.resolveImportUncached(importPath, fromPath);
    this.importCache.set(cacheKey, resolved);
    return resolved;
  }

  private resolveImportUncached(importPath: string, fromPath: string): ResolvedImport | undefined {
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
      // spring.ftl is usually imported as `/spring.ftl`; accept the relative
      // form when no local file with that name exists.
      return { builtin: '/spring.ftl' };
    }
    return undefined;
  }

  /**
   * Namespace exported by a template: macros, functions, namespace variables
   * and imports (recursively, with cycle protection).
   */
  getTemplateNamespace(
    filePath: string,
    stack: Set<string> = new Set(),
    dependencies?: Set<string>
  ): Namespace | undefined {
    if (stack.has(filePath)) return new Map();
    const topLevel = stack.size === 0 && dependencies === undefined;
    if (topLevel) {
      const cached = this.namespaceCache.get(filePath);
      if (cached) return cached.namespace;
    }
    const analysis = this.getAnalysis(filePath);
    if (!analysis) return undefined;
    const nextStack = new Set(stack);
    nextStack.add(filePath);
    const trackedDependencies = dependencies ?? new Set<string>();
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
          // The macro/function opening tag, not the entire body.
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
      if (resolved.path) trackedDependencies.add(resolved.path);
      const nested = resolved.path
        ? this.getTemplateNamespace(resolved.path, nextStack, trackedDependencies)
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

    if (topLevel) {
      this.namespaceCache.set(filePath, { namespace, dependencies: trackedDependencies });
    }
    return namespace;
  }

  /** Namespace referenced by an import from a template. */
  getImportedNamespace(importPath: string, fromPath: string, stack: Set<string> = new Set()): Namespace | undefined {
    const resolved = this.resolveImport(importPath, fromPath);
    if (!resolved) return undefined;
    if (resolved.builtin) return this.builtinNamespaces.get(resolved.builtin);
    if (resolved.path) return this.getTemplateNamespace(resolved.path, stack);
    return undefined;
  }

  /**
   * Namespace of an import alias declared in the current template. When
   * `offset` is provided, only imports executed before that position are
   * considered (the last one before the cursor wins).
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

  /** Relative paths of all templates available for completion. */
  templateSuggestions(fromPath: string): string[] {
    const cacheKey = `${fromPath}\u0000${this.options.templateRoots.join('\u0000')}`;
    const cached = this.suggestionsCache.get(cacheKey);
    if (cached) return cached;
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
    const result = [...suggestions].sort((a, b) => a.localeCompare(b));
    this.suggestionsCache.set(cacheKey, result);
    return result;
  }

  getAliases(fromPath: string, offset?: number): { alias: string; namespace: Namespace }[] {
    const analysis = this.getAnalysis(fromPath);
    if (!analysis) return [];
    const result: { alias: string; namespace: Namespace }[] = [];
    // The last alias executed before the cursor wins.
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

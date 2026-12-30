import * as fs from 'node:fs';
import * as path from 'node:path';
import { ClientSettings } from '../protocol';
import { CssClassInfo, extractCssClasses, extractCssImports } from '../core/css';
import { extractStylesheetHrefs, findAnchorHrefs } from '../core/html';
import { TemplateRepository, isTemplateFile } from '../core/repository';
import { TemplateAnalysis, parseTemplate } from '../core/parser';
import { SyntaxSettings, DEFAULT_SYNTAX_SETTINGS } from '../core/syntax';
import { JavaFileInfo, parseJavaFile } from '../core/spring/java';
import { SpringRouteInfo, findSpringRouteForHref } from '../core/spring/routes';
import { JavaTypeIndex } from '../core/spring/types';
import {
  ModelAttribute,
  buildTemplateBindings,
  groupBindingsByTemplate,
  resolveViewTemplate
} from '../core/spring/bindings';
import {
  DEFAULT_FREEMARKER_CONFIG,
  RawConfig,
  SpringFreemarkerConfig,
  extractSpringFreemarkerConfig,
  mergeConfigs,
  parseProperties,
  parseYamlConfig,
  resolveTemplateRoots
} from '../core/spring/config';
import { SpringGlobalVariable } from '../core/completion';

const IGNORED_DIRS = new Set([
  'node_modules', '.git', 'target', 'build', 'dist', 'out', '.gradle', '.idea',
  '.vscode-test', 'bin', 'obj', 'coverage', '.mvn', '.settings'
]);

const BUILD_FILES = new Set(['pom.xml', 'build.gradle', 'build.gradle.kts']);

const STATIC_RESOURCE_DIRS = [
  path.join('src', 'main', 'resources', 'static'),
  path.join('src', 'main', 'resources', 'public'),
  path.join('src', 'main', 'resources', 'resources'),
  path.join('src', 'main', 'resources', 'META-INF', 'resources'),
  path.join('src', 'main', 'resources'),
  'static',
  'public'
];

function hasStylesheetLink(text: string): boolean {
  return /<link(?=[\s/>])/i.test(text);
}

export interface ProjectInfo {
  root: string;
  config: SpringFreemarkerConfig;
  templateRoots: string[];
}

export interface ControllerViewLens {
  viewName: string;
  relativePath: string;
  templatePath: string;
  exists: boolean;
  start: number;
  end: number;
}

export interface ImportLens {
  importPath: string;
  displayPath: string;
  targetPath: string;
  exists: boolean;
  start: number;
  end: number;
}

export interface RouteLinkLens {
  href: string;
  route: SpringRouteInfo;
  start: number;
  end: number;
}

interface ScanResult {
  templatePaths: string[];
  javaPaths: string[];
  configPaths: string[];
  candidateProjectRoots: string[];
}

function safeRead(filePath: string): string | undefined {
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return undefined;
  }
}

function safeStat(filePath: string): fs.Stats | undefined {
  try {
    return fs.statSync(filePath);
  } catch {
    return undefined;
  }
}

function walk(root: string, scan: ScanResult, options: { templatesOnly?: boolean } = {}): void {
  const visited = new Set<string>();
  const visit = (dir: string): void => {
    let real: string;
    try {
      real = fs.realpathSync(dir);
    } catch {
      return;
    }
    if (visited.has(real)) return;
    visited.add(real);
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) continue;
        visit(full);
        continue;
      }
      if (!entry.isFile()) continue;
      if (isTemplateFile(entry.name)) {
        scan.templatePaths.push(full);
      } else if (!options.templatesOnly && entry.name.endsWith('.java')) {
        scan.javaPaths.push(full);
      } else if (!options.templatesOnly && /^application(-.*)?\.(properties|ya?ml)$/i.test(entry.name)) {
        scan.configPaths.push(full);
      } else if (!options.templatesOnly && BUILD_FILES.has(entry.name)) {
        scan.candidateProjectRoots.push(dir);
      }
    }
  };
  visit(root);
}

function normalizePathKey(p: string): string {
  return path.resolve(p);
}

/** Normalized configuration keys (lowercase, without separators). */
function configLookup(entries: Map<string, string | string[]>, wanted: string): string | string[] | undefined {
  const target = wanted.toLowerCase().replace(/[^a-z0-9]/g, '');
  for (const [key, value] of entries) {
    if (key.toLowerCase().replace(/[^a-z0-9]/g, '') === target) return value;
  }
  return undefined;
}

function readConfigFiles(files: string[]): RawConfig {
  let merged: RawConfig = { entries: new Map() };
  for (const file of files) {
    const text = safeRead(file);
    if (text === undefined) continue;
    const parsed = /\.ya?ml$/i.test(file) ? parseYamlConfig(text) : parseProperties(text);
    merged = mergeConfigs(merged, parsed);
  }
  return merged;
}

function resourcesDir(projectRoot: string): string {
  return path.join(projectRoot, 'src', 'main', 'resources');
}

function isApplicationConfig(filePath: string, resources: string): boolean {
  const rel = path.relative(resources, filePath);
  if (rel.startsWith('..') || path.isAbsolute(rel)) return false;
  // Only files at the root of resources (application.properties etc.).
  return !rel.includes(path.sep) && /^application(-.*)?\.(properties|ya?ml)$/i.test(rel);
}

function loadProjectConfig(projectRoot: string, allConfigPaths: string[]): RawConfig {
  const resources = resourcesDir(projectRoot);
  const own = allConfigPaths.filter(f => isApplicationConfig(f, resources)).sort();
  const baseFiles = own.filter(f => !/^application-/.test(path.basename(f)));
  const base = readConfigFiles(baseFiles);
  const activeRaw = configLookup(base.entries, 'spring.profiles.active');
  const profiles = (Array.isArray(activeRaw) ? activeRaw.join(',') : activeRaw ?? '')
    .split(',').map(p => p.trim()).filter(Boolean);
  let merged = base;
  for (const profile of profiles) {
    const profileFiles = own.filter(f => path.basename(f).startsWith(`application-${profile}.`)).sort();
    merged = mergeConfigs(merged, readConfigFiles(profileFiles));
  }
  return merged;
}

function hasSpringFreemarkerStarter(projectRoot: string): boolean {
  const candidates = [
    'pom.xml', 'build.gradle', 'build.gradle.kts', path.join('gradle', 'libs.versions.toml')
  ];
  let text = '';
  for (const rel of candidates) {
    text += `\n${safeRead(path.join(projectRoot, rel)) ?? ''}`;
  }
  if (/spring-boot-starter-freemarker/i.test(text)) return true;
  return /spring-boot/i.test(text) && /freemarker/i.test(text);
}

function configMentionsFreemarker(raw: RawConfig): boolean {
  for (const key of raw.entries.keys()) {
    const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (normalized.startsWith('springfreemarker')) return true;
  }
  return false;
}

function globToRegExp(glob: string): RegExp {
  let out = '^';
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i];
    if (ch === '*') {
      if (glob[i + 1] === '*') {
        i++;
        if (glob[i + 1] === '/') {
          i++;
          out += '(?:.*/)?';
        } else {
          out += '.*';
        }
      } else {
        out += '[^/]*';
      }
    } else if (ch === '?') {
      out += '[^/]';
    } else if ('\\^$.|+()[]{}'.includes(ch)) {
      out += `\\${ch}`;
    } else {
      out += ch;
    }
  }
  return new RegExp(`${out}$`);
}

function matchesExtraGlob(regex: RegExp, templatePath: string, roots: string[]): boolean {
  for (const root of roots) {
    const rel = path.relative(root, templatePath).replace(/\\/g, '/');
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) continue;
    if (regex.test(rel)) return true;
    const withoutExt = rel.replace(/\.(ftl|ftlh|ftlx)$/i, '');
    if (regex.test(withoutExt)) return true;
  }
  // Also accepts a glob against the full path relative to the project.
  if (regex.test(templatePath.replace(/\\/g, '/'))) return true;
  return false;
}

export function isBuildOrConfigFile(filePath: string): boolean {
  const base = path.basename(filePath);
  return /^application(-.*)?\.(properties|ya?ml)$/i.test(base) ||
    BUILD_FILES.has(base) ||
    base === 'settings.gradle' || base === 'settings.gradle.kts' ||
    base === 'libs.versions.toml';
}

/**
 * Workspace state: template/Java indexes, Spring projects and
 * controller → template bindings. The LSP server keeps one instance per
 * workspace folder and delegates file events to it.
 */
export class WorkspaceIndex {
  templates = new Map<string, string>();
  javaFiles = new Map<string, JavaFileInfo>();
  projects: ProjectInfo[] = [];
  templateRoots: string[] = [];
  javaTypes = new JavaTypeIndex([]);
  bindingsByTemplate = new Map<string, ModelAttribute[]>();
  repository: TemplateRepository;
  private bindingsByProject = new Map<string, Map<string, ModelAttribute[]>>();
  private routesByProject = new Map<string, SpringRouteInfo[]>();
  private lensCache = new Map<string, { text: string; lenses: ControllerViewLens[] }>();
  private importLensCache = new Map<string, { text: string; lenses: ImportLens[] }>();
  private routeLensCache = new Map<string, { text: string; lenses: RouteLinkLens[] }>();
  private styleRevision = 0;
  private templateStylesheets = new Map<string, { text: string; hrefs: string[] }>();
  private cssFileCache = new Map<string, {
    mtimeMs: number;
    size: number;
    classes: CssClassInfo[];
    imports: string[];
  }>();
  private scopeStylesCache = new Map<string, { revision: number; classes: CssClassInfo[] }>();

  constructor(
    public readonly root: string,
    public settings: ClientSettings
  ) {
    this.repository = new TemplateRepository(this.templates, {
      templateRoots: [],
      syntaxSettingsForPath: p => this.syntaxSettingsFor(p)
    });
    this.reload();
  }

  private scanAll(): { scan: ScanResult; templates: Map<string, string>; java: Map<string, JavaFileInfo> } {
    const scan: ScanResult = {
      templatePaths: [], javaPaths: [], configPaths: [], candidateProjectRoots: []
    };
    walk(this.root, scan);
    // Additional roots may point to another templates directory.
    for (const extraRoot of this.resolveAdditionalRoots()) {
      if (safeStat(extraRoot)?.isDirectory()) {
        walk(extraRoot, scan, { templatesOnly: true });
      }
    }
    const templates = new Map<string, string>();
    for (const file of scan.templatePaths) {
      const text = safeRead(file);
      if (text !== undefined) templates.set(normalizePathKey(file), text);
    }
    const java = new Map<string, JavaFileInfo>();
    for (const file of scan.javaPaths) {
      const text = safeRead(file);
      if (text !== undefined) java.set(normalizePathKey(file), parseJavaFile(text, file));
    }
    return { scan, templates, java };
  }

  private resolveAdditionalRoots(): string[] {
    const roots: string[] = [];
    for (const raw of this.settings.additionalTemplateRoots ?? []) {
      if (!raw || !raw.trim()) continue;
      roots.push(path.isAbsolute(raw) ? path.normalize(raw) : path.resolve(this.root, raw));
    }
    return roots;
  }

  private discoverProjects(scan: ScanResult): ProjectInfo[] {
    if (!this.settings.springEnabled) return [];
    const candidates = new Set<string>();
    for (const dir of scan.candidateProjectRoots) candidates.add(path.resolve(dir));
    // A Spring project may have no build file in the workspace (for example,
    // only application.properties was copied into a test).
    const rootResources = resourcesDir(this.root);
    if (scan.configPaths.some(f => isApplicationConfig(f, rootResources))) candidates.add(path.resolve(this.root));
    candidates.add(path.resolve(this.root));

    const projects: ProjectInfo[] = [];
    const seenRoots = new Set<string>();
    const sorted = [...candidates].sort((a, b) => a.length - b.length);
    for (const candidate of sorted) {
      if (seenRoots.has(candidate)) continue;
      const raw = loadProjectConfig(candidate, scan.configPaths);
      const hasConfig = configMentionsFreemarker(raw);
      const hasStarter = hasSpringFreemarkerStarter(candidate);
      if (!hasStarter && !hasConfig) continue;
      const config = extractSpringFreemarkerConfig(raw);
      if (!config.enabled) continue;
      const templateRoots = resolveTemplateRoots(candidate, config.templateLoaderPaths);
      if (!templateRoots.length) templateRoots.push(resolveTemplateRoots(candidate, DEFAULT_FREEMARKER_CONFIG.templateLoaderPaths)[0]);
      projects.push({ root: candidate, config, templateRoots });
      seenRoots.add(candidate);
    }
    return projects;
  }

  reload(): void {
    const { scan, templates, java } = this.scanAll();
    this.templates = templates;
    this.javaFiles = java;
    this.projects = this.discoverProjects(scan);
    this.templateRoots = this.computeTemplateRoots();
    this.repository = new TemplateRepository(this.templates, {
      templateRoots: this.templateRoots,
      syntaxSettingsForPath: p => this.syntaxSettingsFor(p)
    });
    this.bindingsByProject.clear();
    this.lensCache.clear();
    this.importLensCache.clear();
    this.styleRevision++;
    this.templateStylesheets.clear();
    this.cssFileCache.clear();
    this.scopeStylesCache.clear();
    this.recomputeDerived();
  }

  private refreshTemplateRoots(): void {
    this.templateRoots = this.computeTemplateRoots();
    this.repository.setTemplateRoots(this.templateRoots);
    this.importLensCache.clear();
  }

  updateSettings(settings: ClientSettings): void {
    this.settings = settings;
    this.lensCache.clear();
    this.importLensCache.clear();
  }

  private computeTemplateRoots(): string[] {
    const roots = new Set<string>();
    for (const project of this.projects) {
      for (const root of project.templateRoots) roots.add(normalizePathKey(root));
    }
    for (const file of this.templates.keys()) {
      const idx = file.replace(/\\/g, '/').indexOf('/src/main/resources/templates/');
      if (idx !== -1) {
        roots.add(normalizePathKey(file.slice(0, idx + '/src/main/resources/templates'.length)));
      }
    }
    const defaultRoot = path.join(this.root, 'src', 'main', 'resources', 'templates');
    if (safeStat(defaultRoot)?.isDirectory()) roots.add(normalizePathKey(defaultRoot));
    for (const extra of this.resolveAdditionalRoots()) roots.add(normalizePathKey(extra));
    return [...roots];
  }

  private projectForPath(filePath: string): ProjectInfo | undefined {
    const abs = path.resolve(filePath);
    let best: ProjectInfo | undefined;
    for (const project of this.projects) {
      if (isInside(project.root, abs)) {
        if (!best || project.root.length > best.root.length) best = project;
      }
    }
    return best;
  }

  syntaxSettingsFor(filePath: string): SyntaxSettings {
    const abs = path.resolve(filePath);
    // 1) Project whose template roots contain the file (most specific).
    let bestRoot: string | undefined;
    let bestSettings: SyntaxSettings | undefined;
    for (const project of this.projects) {
      const containing = project.templateRoots.some(root => isInside(root, abs));
      if (containing && (!bestRoot || project.root.length > bestRoot.length)) {
        bestRoot = project.root;
        bestSettings = project.config.syntax;
      }
    }
    if (bestSettings) return bestSettings;
    // 2) Project containing the file.
    const project = this.projectForPath(abs);
    if (project) return project.config.syntax;
    return DEFAULT_SYNTAX_SETTINGS;
  }

  private rebuildJavaTypes(): void {
    this.javaTypes = new JavaTypeIndex([...this.javaFiles.values()]);
  }

  private javaFilesByProject(): Map<string, JavaFileInfo[]> {
    const byProject = new Map<string, JavaFileInfo[]>();
    for (const [file, info] of this.javaFiles) {
      const root = this.projectForPath(file)?.root ?? '';
      const list = byProject.get(root) ?? [];
      list.push(info);
      byProject.set(root, list);
    }
    return byProject;
  }

  private buildRoutes(javaFiles: JavaFileInfo[]): SpringRouteInfo[] {
    const routes: SpringRouteInfo[] = [];
    for (const file of javaFiles) {
      for (const cls of file.classes) {
        for (const route of cls.routes) {
          for (const routePath of route.paths) {
            routes.push({
              path: routePath,
              httpMethods: route.httpMethods,
              controllerFqn: cls.fqn,
              methodName: route.methodName,
              filePath: file.path,
              line: route.methodLine,
              character: route.methodCharacter
            });
          }
        }
      }
    }
    return routes;
  }

  private updateProjectRoutes(
    javaByProject: Map<string, JavaFileInfo[]>,
    affectedProjectRoot?: string
  ): void {
    this.routeLensCache.clear();
    if (affectedProjectRoot === undefined) {
      this.routesByProject.clear();
      for (const [root, files] of javaByProject) {
        this.routesByProject.set(root, this.buildRoutes(files));
      }
      return;
    }
    this.routesByProject.set(affectedProjectRoot, this.buildRoutes(javaByProject.get(affectedProjectRoot) ?? []));
  }

  private recomputeDerived(affectedProjectRoot?: string): void {
    this.rebuildJavaTypes();
    this.recomputeBindings(affectedProjectRoot);
  }

  getRoutesForTemplate(templatePath: string): SpringRouteInfo[] {
    const project = this.projectForPath(templatePath);
    return this.routesByProject.get(project?.root ?? '') ?? [];
  }

  /** CodeLens targets linking `<a href>` values to their Spring controller methods. */
  getRouteLinkLenses(filePath: string, text: string): RouteLinkLens[] {
    const key = normalizePathKey(filePath);
    const cached = this.routeLensCache.get(key);
    if (cached && cached.text === text) return cached.lenses;

    const analysis = this.repository.getAnalysisFor(key, text);
    const routes = this.getRoutesForTemplate(key);
    const lenses: RouteLinkLens[] = [];
    if (routes.length) {
      for (const anchor of findAnchorHrefs(text, analysis)) {
        const route = findSpringRouteForHref(anchor.value, routes);
        if (!route || !route.filePath) continue;
        lenses.push({
          href: anchor.value,
          route,
          start: anchor.tagStart,
          end: anchor.tagEnd
        });
      }
    }
    if (this.routeLensCache.size >= 64) this.routeLensCache.clear();
    this.routeLensCache.set(key, { text, lenses });
    return lenses;
  }

  private rebuildProjectBindings(
    project: ProjectInfo,
    javaFiles: JavaFileInfo[],
    knownTemplates: Set<string>
  ): Map<string, ModelAttribute[]> {
    const bindings = buildTemplateBindings({
      templateRoots: project.templateRoots,
      suffix: project.config.suffix,
      javaFiles,
      knownTemplatePaths: knownTemplates
    });
    const map = new Map<string, ModelAttribute[]>();
    for (const [templatePath, list] of groupBindingsByTemplate(bindings)) {
      const attributes = map.get(templatePath) ?? [];
      for (const binding of list) attributes.push(...binding.attributes);
      map.set(templatePath, attributes);
    }
    return map;
  }

  private recomputeBindings(affectedProjectRoot?: string): void {
    const knownTemplates = new Set(this.templates.keys());
    const javaByProject = this.javaFilesByProject();
    this.updateProjectRoutes(javaByProject, affectedProjectRoot);
    const full = affectedProjectRoot === undefined;

    if (full) {
      this.bindingsByProject.clear();
      for (const project of this.projects) {
        this.bindingsByProject.set(
          project.root,
          this.rebuildProjectBindings(project, javaByProject.get(project.root) ?? [], knownTemplates)
        );
      }
    } else {
      const activeRoots = new Set(this.projects.map(project => project.root));
      for (const root of [...this.bindingsByProject.keys()]) {
        if (!activeRoots.has(root)) this.bindingsByProject.delete(root);
      }
      const affected = this.projects.find(project => project.root === affectedProjectRoot);
      if (affected) {
        this.bindingsByProject.set(
          affected.root,
          this.rebuildProjectBindings(affected, javaByProject.get(affected.root) ?? [], knownTemplates)
        );
      }
      for (const project of this.projects) {
        if (this.bindingsByProject.has(project.root)) continue;
        this.bindingsByProject.set(
          project.root,
          this.rebuildProjectBindings(project, javaByProject.get(project.root) ?? [], knownTemplates)
        );
      }
    }

    const merged = new Map<string, ModelAttribute[]>();
    for (const project of this.projects) {
      const projectBindings = this.bindingsByProject.get(project.root);
      if (!projectBindings) continue;
      for (const [templatePath, list] of projectBindings) {
        const existing = merged.get(templatePath) ?? [];
        for (const attribute of list) existing.push(attribute);
        merged.set(templatePath, existing);
      }
    }

    // Deduplicates attributes from different controllers pointing to the
    // same view; the first one with a defined type wins.
    for (const [templatePath, list] of merged) {
      merged.set(templatePath, dedupeAttributes(list));
    }

    // Manually configured extra attributes.
    const configuredExtras = (this.settings.extraModelAttributes ?? [])
      .filter(extra => extra && typeof extra.name === 'string' && extra.name.trim());
    if (configuredExtras.length) {
      const extraRoots = this.resolveAdditionalRoots();
      const compiledExtras = configuredExtras.map(extra => ({
        extra,
        regex: globToRegExp(((extra.views && extra.views.trim()) || '**/*').replace(/\\/g, '/'))
      }));
      for (const templatePath of knownTemplates) {
        const project = this.projectForPath(templatePath);
        const roots = [
          ...(project?.templateRoots ?? []),
          ...this.templateRoots,
          ...extraRoots
        ];
        const extras: ModelAttribute[] = [];
        for (const { extra, regex } of compiledExtras) {
          if (!matchesExtraGlob(regex, templatePath, roots)) continue;
          extras.push({
            name: extra.name,
            type: extra.type
              ? this.javaTypes.resolveType(extra.type, { packageName: '', imports: [] })
              : undefined,
            origin: 'freeMarkerFriend.spring.extraModelAttributes',
            source: 'extra'
          });
        }
        if (extras.length) {
          merged.set(templatePath, dedupeAttributes([...(merged.get(templatePath) ?? []), ...extras]));
        }
      }
    }
    this.bindingsByTemplate = merged;
  }

  getModelAttributes(templatePath: string): ModelAttribute[] {
    return this.bindingsByTemplate.get(path.resolve(templatePath)) ?? [];
  }

  private bumpStyleRevision(): void {
    this.styleRevision++;
  }

  private resolveStylesheetPath(href: string, templatePath: string, projectRoot: string): string | undefined {
    let raw = href.trim();
    if (!raw) return undefined;
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(raw)) return undefined;
    if (/\$\{|#\{|\[=|<\/?[#@]/.test(raw)) return undefined;
    raw = raw.split(/[?#]/, 1)[0];
    if (!raw) return undefined;
    try {
      raw = decodeURIComponent(raw);
    } catch {
      // Keep the raw href when it is not valid percent-encoding.
    }

    const candidates: string[] = [];
    if (raw.startsWith('/')) {
      const rel = raw.replace(/^\/+/, '');
      for (const dir of STATIC_RESOURCE_DIRS) {
        candidates.push(path.resolve(projectRoot, dir, rel));
      }
    } else {
      const rel = raw.replace(/^\.\//, '');
      candidates.push(path.resolve(path.dirname(templatePath), rel));
      for (const dir of STATIC_RESOURCE_DIRS) {
        candidates.push(path.resolve(projectRoot, dir, rel));
      }
    }

    const seen = new Set<string>();
    for (const candidate of candidates) {
      const normalized = path.resolve(candidate);
      if (seen.has(normalized)) continue;
      seen.add(normalized);
      if (!isInside(this.root, normalized) && !isInside(projectRoot, normalized)) continue;
      if (safeStat(normalized)?.isFile()) return normalized;
    }
    return undefined;
  }

  private loadCssFile(filePath: string): { classes: CssClassInfo[]; imports: string[] } {
    const stat = safeStat(filePath);
    if (!stat?.isFile()) {
      this.cssFileCache.delete(filePath);
      return { classes: [], imports: [] };
    }
    const cached = this.cssFileCache.get(filePath);
    if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
      return cached;
    }
    const text = safeRead(filePath);
    if (text === undefined) return { classes: [], imports: [] };
    const entry = {
      mtimeMs: stat.mtimeMs,
      size: stat.size,
      classes: extractCssClasses(text, filePath),
      imports: extractCssImports(text)
    };
    this.cssFileCache.set(filePath, entry);
    return entry;
  }

  private collectCssClasses(
    cssPath: string,
    projectRoot: string,
    visited: Set<string>,
    classes: Map<string, CssClassInfo>
  ): void {
    const normalized = path.resolve(cssPath);
    if (visited.has(normalized)) return;
    visited.add(normalized);
    const info = this.loadCssFile(normalized);
    for (const cls of info.classes) {
      if (!classes.has(cls.name)) classes.set(cls.name, cls);
    }
    for (const importPath of info.imports) {
      const resolved = this.resolveStylesheetPath(importPath, normalized, projectRoot);
      if (resolved) this.collectCssClasses(resolved, projectRoot, visited, classes);
    }
  }

  /** CSS classes from local stylesheets linked in the current project's templates. */
  getCssClassesForTemplate(templatePath: string): CssClassInfo[] {
    const project = this.projectForPath(templatePath);
    const scopeRoot = project?.root ?? this.root;
    const cached = this.scopeStylesCache.get(scopeRoot);
    if (cached && cached.revision === this.styleRevision) return cached.classes;

    const cssPaths = new Set<string>();
    for (const [file, text] of this.templates) {
      if (project) {
        if (this.projectForPath(file)?.root !== project.root) continue;
      } else if (!isInside(this.root, file)) {
        continue;
      }
      let entry = this.templateStylesheets.get(file);
      if (!entry || entry.text !== text) {
        if (!hasStylesheetLink(text)) {
          if (entry) this.templateStylesheets.delete(file);
          continue;
        }
        entry = { text, hrefs: extractStylesheetHrefs(text) };
        this.templateStylesheets.set(file, entry);
      }
      if (!entry.hrefs.length) continue;
      const fileProjectRoot = this.projectForPath(file)?.root ?? this.root;
      for (const href of entry.hrefs) {
        const resolved = this.resolveStylesheetPath(href, file, fileProjectRoot);
        if (resolved) cssPaths.add(resolved);
      }
    }

    const byName = new Map<string, CssClassInfo>();
    const visited = new Set<string>();
    for (const cssPath of [...cssPaths].sort()) {
      this.collectCssClasses(cssPath, scopeRoot, visited, byName);
    }
    const classes = [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
    this.scopeStylesCache.set(scopeRoot, { revision: this.styleRevision, classes });
    return classes;
  }

  private resolveImportLensTarget(
    filePath: string,
    importPath: string
  ): { targetPath: string; exists: boolean; displayPath: string } | undefined {
    let raw = importPath.trim();
    if (!raw) return undefined;
    if (/\$\{|#\{|\[=|<\/?[#@]/.test(raw)) return undefined;
    raw = raw.replace(/\\/g, '/');

    const project = this.projectForPath(filePath);
    const configuredRoots = project?.templateRoots?.length ? project.templateRoots : this.templateRoots;
    const roots = (configuredRoots.length ? configuredRoots : [this.root]).map(root => path.resolve(root));
    const existsAt = (candidate: string): boolean =>
      this.templates.has(candidate) || safeStat(candidate)?.isFile() === true;
    const isAllowed = (candidate: string): boolean =>
      roots.some(root => isInside(root, candidate));

    if (raw.startsWith('/')) {
      const relative = raw.replace(/^\/+/, '');
      if (!relative) return undefined;
      for (const root of roots) {
        const candidate = path.resolve(root, relative);
        if (!isInside(root, candidate)) continue;
        if (existsAt(candidate)) {
          return {
            targetPath: candidate,
            exists: true,
            displayPath: path.relative(root, candidate).replace(/\\/g, '/')
          };
        }
      }
      if (/^\/?spring\.ftl$/i.test(raw)) return undefined;
      const root = roots[0];
      const candidate = path.resolve(root, relative);
      if (!isInside(root, candidate)) return undefined;
      return {
        targetPath: candidate,
        exists: false,
        displayPath: path.relative(root, candidate).replace(/\\/g, '/')
      };
    }

    const candidate = path.resolve(path.dirname(filePath), raw);
    if (!isAllowed(candidate)) return undefined;
    const exists = existsAt(candidate);
    if (!exists && /^spring\.ftl$/i.test(raw)) return undefined;
    const root = roots.find(item => isInside(item, candidate));
    return {
      targetPath: candidate,
      exists,
      displayPath: root
        ? path.relative(root, candidate).replace(/\\/g, '/')
        : path.basename(candidate)
    };
  }

  /** CodeLens targets for `#import` paths in a template document. */
  getImportLenses(filePath: string, text: string): ImportLens[] {
    const key = normalizePathKey(filePath);
    const cached = this.importLensCache.get(key);
    if (cached && cached.text === text) return cached.lenses;

    const analysis = this.repository.getAnalysisFor(key, text);
    const lenses: ImportLens[] = [];
    for (const imp of analysis.imports) {
      const target = this.resolveImportLensTarget(key, imp.path);
      if (!target) continue;
      lenses.push({
        importPath: imp.path,
        displayPath: target.displayPath,
        targetPath: target.targetPath,
        exists: target.exists,
        start: imp.tagStart,
        end: imp.tagEnd
      });
    }
    if (this.importLensCache.size >= 64) this.importLensCache.clear();
    this.importLensCache.set(key, { text, lenses });
    return lenses;
  }

  /** CodeLens targets for views returned by controllers in a Java document. */
  getControllerViewLenses(filePath: string, text: string): ControllerViewLens[] {
    if (!this.settings.springEnabled || this.settings.controllerCodeLens === false) return [];
    const key = normalizePathKey(filePath);
    const cached = this.lensCache.get(key);
    if (cached && cached.text === text) return cached.lenses;
    const project = this.projectForPath(filePath);
    const templateRoots = project?.templateRoots ?? this.templateRoots;
    if (!templateRoots.length) return [];
    const suffix = project?.config.suffix ?? DEFAULT_FREEMARKER_CONFIG.suffix;
    const file = parseJavaFile(text, filePath);
    const lenses: ControllerViewLens[] = [];
    for (const cls of file.classes) {
      if (!cls.isController) continue;
      for (const handler of cls.handlers) {
        for (const view of handler.views) {
          const resolved = resolveViewTemplate(view.name, templateRoots, suffix, this.templates);
          if (!resolved) continue;
          lenses.push({
            viewName: view.name,
            relativePath: resolved.relativePath,
            templatePath: resolved.templatePath,
            exists: resolved.exists,
            start: view.start,
            end: view.end
          });
        }
      }
    }
    if (this.lensCache.size >= 64) this.lensCache.clear();
    this.lensCache.set(key, { text, lenses });
    return lenses;
  }

  getSpringGlobals(templatePath: string): SpringGlobalVariable[] {
    const project = this.projectForPath(templatePath);
    if (!project) return [];
    const config = project.config;
    const globals: SpringGlobalVariable[] = [];
    if (config.exposeRequestAttributes) {
      globals.push({
        name: 'Request',
        detail: 'Spring · request attributes',
        documentation: 'HTTP request attributes (spring.freemarker.expose-request-attributes=true).'
      });
    }
    if (config.exposeSessionAttributes) {
      globals.push({
        name: 'Session',
        detail: 'Spring · session attributes',
        documentation: 'HTTP session attributes (spring.freemarker.expose-session-attributes=true).'
      });
    }
    if (config.exposeSpringMacroHelpers) {
      globals.push({
        name: 'springMacroRequestContext',
        detail: 'Spring · macro helper',
        documentation: 'RequestContext used by spring.ftl macros.'
      });
    }
    return globals;
  }

  /** Updates the content of a template open in the editor (even if unsaved). */
  updateTemplateText(filePath: string, text: string): void {
    const abs = normalizePathKey(filePath);
    const previous = this.templates.get(abs);
    if (previous === text) return;
    const stylesChanged = hasStylesheetLink(previous ?? '') || hasStylesheetLink(text);
    this.repository.setText(abs, text);
    if (stylesChanged) this.bumpStyleRevision();
  }

  /** Watcher event for a workspace file. */
  handleFileEvent(filePath: string, type: 'created' | 'changed' | 'deleted'): void {
    const abs = normalizePathKey(filePath);
    if (abs.toLowerCase().endsWith('.css')) {
      this.cssFileCache.delete(abs);
      this.bumpStyleRevision();
      return;
    }
    if (isTemplateFile(abs)) {
      if (type === 'deleted') {
        this.repository.deleteText(abs);
        this.templateStylesheets.delete(abs);
        this.bumpStyleRevision();
        this.refreshTemplateRoots();
        this.lensCache.clear();
        this.recomputeBindings();
        return;
      }
      const text = safeRead(abs);
      if (text === undefined) return;
      const previous = this.templates.get(abs);
      const existed = previous !== undefined;
      const stylesChanged = hasStylesheetLink(previous ?? '') || hasStylesheetLink(text);
      this.repository.setText(abs, text);
      if (stylesChanged) this.bumpStyleRevision();
      if (!existed) {
        this.refreshTemplateRoots();
        this.lensCache.clear();
        this.recomputeBindings();
      }
      return;
    }
    if (abs.endsWith('.java')) {
      const project = this.projectForPath(abs);
      if (type === 'deleted') {
        this.javaFiles.delete(abs);
      } else {
        const text = safeRead(abs);
        if (text === undefined) return;
        this.javaFiles.set(abs, parseJavaFile(text, abs));
      }
      this.lensCache.delete(abs);
      if (project) {
        this.recomputeDerived(project.root);
      } else {
        this.recomputeDerived('');
      }
      return;
    }
    if (isBuildOrConfigFile(abs)) {
      this.reload();
    }
  }

  analysisFor(filePath: string, text?: string): TemplateAnalysis | undefined {
    const abs = normalizePathKey(filePath);
    if (text !== undefined) this.updateTemplateText(abs, text);
    return this.repository.getAnalysis(abs);
  }

  parseFor(filePath: string, text: string): TemplateAnalysis {
    return parseTemplate(text, this.syntaxSettingsFor(filePath));
  }
}

function dedupeAttributes(list: ModelAttribute[]): ModelAttribute[] {
  const map = new Map<string, ModelAttribute>();
  for (const attr of list) {
    const existing = map.get(attr.name);
    if (!existing) {
      map.set(attr.name, attr);
      continue;
    }
    if (!existing.type && attr.type) map.set(attr.name, attr);
  }
  return [...map.values()];
}

export function isInside(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

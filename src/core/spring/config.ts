import * as path from 'node:path';
import { parse as parseYaml } from 'yaml';
import { SyntaxSettings, normalizeInterpolationSyntax, normalizeTagSyntax, DEFAULT_SYNTAX_SETTINGS } from '../syntax';

export interface RawConfig {
  /** Original key → value(s). */
  entries: Map<string, string | string[]>;
}

export interface SpringFreemarkerConfig {
  enabled: boolean;
  templateLoaderPaths: string[];
  suffix: string;
  syntax: SyntaxSettings;
  exposeRequestAttributes: boolean;
  exposeSessionAttributes: boolean;
  exposeSpringMacroHelpers: boolean;
  settings: Record<string, string>;
}

export const DEFAULT_FREEMARKER_CONFIG: SpringFreemarkerConfig = {
  enabled: true,
  templateLoaderPaths: ['classpath:/templates/'],
  suffix: '.ftl',
  syntax: { ...DEFAULT_SYNTAX_SETTINGS },
  exposeRequestAttributes: false,
  exposeSessionAttributes: false,
  exposeSpringMacroHelpers: true,
  settings: {}
};

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function unescapeProperty(value: string): string {
  return value.replace(/\\([:= #!\\])/g, '$1');
}

export function parseProperties(content: string): RawConfig {
  const entries = new Map<string, string | string[]>();
  const lines = content.split(/\r?\n/);
  const logical: string[] = [];
  let buffer = '';
  for (const line of lines) {
    const trimmedStart = line.trimStart();
    if (!buffer && (trimmedStart.startsWith('#') || trimmedStart.startsWith('!'))) continue;
    if (line.endsWith('\\') && !line.endsWith('\\\\')) {
      buffer += line.slice(0, -1);
      continue;
    }
    logical.push(buffer + line);
    buffer = '';
  }
  if (buffer) logical.push(buffer);

  for (const line of logical) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('!')) continue;
    let sep = -1;
    for (let i = 0; i < trimmed.length; i++) {
      const ch = trimmed[i];
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === '=' || ch === ':' || /\s/.test(ch)) {
        sep = i;
        break;
      }
    }
    let key: string;
    let value: string;
    if (sep === -1) {
      key = trimmed;
      value = '';
    } else {
      key = trimmed.slice(0, sep).trim();
      let rest = trimmed.slice(sep).trimStart();
      if (rest.startsWith('=') || rest.startsWith(':')) rest = rest.slice(1).trimStart();
      value = unescapeProperty(rest);
    }
    // Spring Boot accepts indexed lists: key[0], key[1].
    const indexed = /^(.*)\[(\d+)\]$/.exec(key);
    const actualKey = indexed ? indexed[1] : key;
    if (indexed) {
      const existing = entries.get(actualKey);
      const list = Array.isArray(existing) ? existing : existing !== undefined ? [existing] : [];
      list[Number(indexed[2])] = value;
      entries.set(actualKey, list);
    } else {
      entries.set(actualKey, value);
    }
  }
  return { entries };
}

function flattenYaml(value: unknown, prefix: string, out: Map<string, string | string[]>): void {
  if (value === null || value === undefined) {
    if (prefix) out.set(prefix, '');
    return;
  }
  if (Array.isArray(value)) {
    if (prefix) out.set(prefix, value.map(v => String(v)));
    return;
  }
  if (typeof value === 'object') {
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      flattenYaml(child, prefix ? `${prefix}.${key}` : key, out);
    }
    return;
  }
  if (prefix) out.set(prefix, String(value));
}

export function parseYamlConfig(content: string): RawConfig {
  const entries = new Map<string, string | string[]>();
  try {
    const parsed = parseYaml(content);
    flattenYaml(parsed, '', entries);
  } catch {
    // Invalid YAML while editing: ignore the file.
  }
  return { entries };
}

export function mergeConfigs(base: RawConfig, override: RawConfig): RawConfig {
  const entries = new Map(base.entries);
  for (const [key, value] of override.entries) entries.set(key, value);
  return { entries };
}

export function extractSpringFreemarkerConfig(raw: RawConfig): SpringFreemarkerConfig {
  // Normalized keys; for `settings.*` we preserve the original setting name
  // to map tag_syntax/interpolation_syntax afterwards.
  const normalized = new Map<string, { key: string; value: string | string[] }>();
  for (const [key, value] of raw.entries) {
    const nk = normalizeKey(key);
    const existing = normalized.get(nk);
    if (existing && Array.isArray(existing.value) && Array.isArray(value)) {
      // Keys with different spellings can contribute to the same indexed list
      // (templateLoaderPath[0] and template-loader-path[1]).
      const merged: string[] = [];
      const len = Math.max(existing.value.length, value.length);
      for (let i = 0; i < len; i++) {
        const item = value[i] ?? existing.value[i];
        if (item !== undefined) merged.push(item);
      }
      normalized.set(nk, { key, value: merged });
    } else if (existing && Array.isArray(value) && typeof existing.value === 'string') {
      normalized.set(nk, { key, value: [existing.value, ...value.filter(v => v !== undefined)] });
    } else {
      normalized.set(nk, { key, value });
    }
  }
  const get = (...names: string[]): string | string[] | undefined => {
    for (const name of names) {
      const found = normalized.get(normalizeKey(name));
      if (found) return found.value;
    }
    return undefined;
  };
  const getBool = (name: string, fallback: boolean): boolean => {
    const value = get(name);
    if (typeof value === 'string') {
      const v = value.trim().toLowerCase();
      if (v === 'true') return true;
      if (v === 'false') return false;
    }
    return fallback;
  };
  const getString = (name: string, fallback: string): string => {
    const value = get(name);
    return typeof value === 'string' && value.trim() ? value.trim() : fallback;
  };

  const loaderRaw = get('spring.freemarker.template-loader-path', 'spring.freemarker.templateLoaderPath');
  let templateLoaderPaths: string[];
  if (Array.isArray(loaderRaw)) {
    templateLoaderPaths = loaderRaw.map(s => s.trim()).filter(Boolean);
  } else if (typeof loaderRaw === 'string') {
    templateLoaderPaths = loaderRaw.split(',').map(s => s.trim()).filter(Boolean);
  } else {
    templateLoaderPaths = [...DEFAULT_FREEMARKER_CONFIG.templateLoaderPaths];
  }
  if (!templateLoaderPaths.length) templateLoaderPaths = [...DEFAULT_FREEMARKER_CONFIG.templateLoaderPaths];

  const suffix = getString('spring.freemarker.suffix', '.ftl');
  const settings: Record<string, string> = {};
  for (const [key, value] of raw.entries) {
    const match = /^spring\.freemarker\.settings\.(.+)$/i.exec(key);
    if (match && typeof value === 'string') {
      settings[match[1]] = value;
    }
  }
  const tagSyntax = normalizeTagSyntax(settings.tag_syntax ?? settings.tagSyntax) ?? DEFAULT_SYNTAX_SETTINGS.tagSyntax;
  const interpolationSyntax =
    normalizeInterpolationSyntax(settings.interpolation_syntax ?? settings.interpolationSyntax) ??
    DEFAULT_SYNTAX_SETTINGS.interpolationSyntax;

  return {
    enabled: getBool('spring.freemarker.enabled', true),
    templateLoaderPaths,
    suffix,
    syntax: { tagSyntax, interpolationSyntax },
    exposeRequestAttributes: getBool('spring.freemarker.expose-request-attributes', false),
    exposeSessionAttributes: getBool('spring.freemarker.expose-session-attributes', false),
    exposeSpringMacroHelpers: getBool('spring.freemarker.expose-spring-macro-helpers', true),
    settings
  };
}

/**
 * Converts Spring template loader paths into project directories.
 * `classpath:/templates/` becomes `<project>/src/main/resources/templates`.
 * `file:` paths are resolved relative to the project root.
 */
export function resolveTemplateRoots(projectRoot: string, loaderPaths: string[]): string[] {
  const roots: string[] = [];
  for (const raw of loaderPaths) {
    let value = raw.trim();
    if (!value) continue;
    let resolved: string;
    if (/^classpath\*?:/i.test(value)) {
      const resource = value.replace(/^classpath\*?:/i, '').replace(/^\/+/, '');
      resolved = path.resolve(projectRoot, 'src/main/resources', resource);
    } else if (/^file:/i.test(value)) {
      const filePath = value.replace(/^file:/i, '');
      resolved = path.isAbsolute(filePath) ? path.normalize(filePath) : path.resolve(projectRoot, filePath);
    } else if (/^servletContext:/i.test(value) || value.startsWith('/')) {
      // Servlet-context/absolute paths without `file:` cannot be safely mapped
      // into the workspace.
      continue;
    } else if (value.startsWith('.')) {
      // `./views` is clearly a filesystem path relative to the project.
      resolved = path.resolve(projectRoot, value);
    } else {
      // No scheme: classpath resource.
      const resource = value.replace(/^\/+/, '');
      resolved = path.resolve(projectRoot, 'src/main/resources', resource);
    }
    if (!roots.includes(resolved)) roots.push(resolved);
  }
  return roots;
}

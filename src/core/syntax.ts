/**
 * Resolução do modo de sintaxe efetivo de um template FreeMarker.
 *
 * O FreeMarker tem duas dimensões independentes:
 *  - tag syntax: angle (`<#if>`), square (`[#if]`) ou auto_detect;
 *  - interpolation syntax: legacy (`${}` e `#{}`), dollar (`${}`) ou square (`[=]`).
 *
 * Um cabeçalho `#ftl` fixa a tag syntax (a do próprio cabeçalho). Sem cabeçalho,
 * vale a configuração; em `auto_detect` o primeiro tag decide. A sintaxe de
 * interpolação nunca é autodetectada.
 */

export type TagSyntaxSetting = 'auto' | 'angle' | 'square';
export type ResolvedTagSyntax = 'angle' | 'square';
export type InterpolationSyntax = 'legacy' | 'dollar' | 'square';
export type SyntaxDetection = 'header' | 'config' | 'auto' | 'default' | 'fallback';

export interface SyntaxSettings {
  tagSyntax: TagSyntaxSetting;
  interpolationSyntax: InterpolationSyntax;
}

export interface ResolvedSyntax {
  tag: ResolvedTagSyntax;
  interpolation: InterpolationSyntax;
  tagSetting: TagSyntaxSetting;
  detectedBy: SyntaxDetection;
  /** true quando a configuração é auto_detect e nenhum tag foi encontrado ainda. */
  tagUndecided: boolean;
}

export const DEFAULT_SYNTAX_SETTINGS: SyntaxSettings = {
  tagSyntax: 'angle',
  interpolationSyntax: 'legacy'
};

const LEADING_IGNORABLE = /^[\uFEFF\s]*/;

/**
 * Detecta um cabeçalho ftl no início do template. O cabeçalho deve ser a
 * primeira coisa não-branca do arquivo e seu delimitador define a sintaxe.
 */
export function detectFtlHeader(text: string): ResolvedTagSyntax | undefined {
  const start = text.match(LEADING_IGNORABLE)?.[0].length ?? 0;
  const rest = text.slice(start);
  if (/^<#ftl(?=[\s>/])/.test(rest)) return 'angle';
  if (/^\[#ftl(?=[\s/\]])/.test(rest)) return 'square';
  return undefined;
}

/** Procura o primeiro tag (não interpolação) que decide o auto_detect. */
export function findFirstTagSyntax(text: string): ResolvedTagSyntax | undefined {
  // Ignora `[=` porque é interpolação, não tag. `</` e `[/` são de fechamento,
  // mas um fechamento sem abertura também revela a sintaxe.
  const match = /[<\[](?=[#@/])/.exec(text);
  if (!match) return undefined;
  return match[0] === '<' ? 'angle' : 'square';
}

export function normalizeTagSyntax(raw: unknown): TagSyntaxSetting | undefined {
  if (typeof raw !== 'string') return undefined;
  switch (raw.trim().toLowerCase()) {
    case 'auto':
    case 'auto_detect':
    case 'autodetect':
      return 'auto';
    case 'angle':
    case 'angle_bracket':
    case 'angle_bracket_tag_syntax':
      return 'angle';
    case 'square':
    case 'square_bracket':
    case 'square_bracket_tag_syntax':
      return 'square';
    default:
      return undefined;
  }
}

export function normalizeInterpolationSyntax(raw: unknown): InterpolationSyntax | undefined {
  if (typeof raw !== 'string') return undefined;
  switch (raw.trim().toLowerCase()) {
    case 'legacy':
      return 'legacy';
    case 'dollar':
      return 'dollar';
    case 'square':
    case 'square_bracket':
    case 'square_bracket_interpolation_syntax':
      return 'square';
    default:
      return undefined;
  }
}

export function settingsFromFreeMarkerSettings(raw: Record<string, string | undefined> | undefined): SyntaxSettings {
  const get = (name: string): string | undefined => {
    if (!raw) return undefined;
    for (const [key, value] of Object.entries(raw)) {
      const normalized = key.replace(/[-_]/g, '').toLowerCase();
      if (normalized === name) return value;
    }
    return undefined;
  };
  return {
    tagSyntax: normalizeTagSyntax(get('tagsyntax')) ?? DEFAULT_SYNTAX_SETTINGS.tagSyntax,
    interpolationSyntax: normalizeInterpolationSyntax(get('interpolationsyntax')) ?? DEFAULT_SYNTAX_SETTINGS.interpolationSyntax
  };
}

export function resolveSyntax(text: string, settings: SyntaxSettings = DEFAULT_SYNTAX_SETTINGS): ResolvedSyntax {
  const header = detectFtlHeader(text);
  if (header) {
    return {
      tag: header,
      interpolation: settings.interpolationSyntax,
      tagSetting: settings.tagSyntax,
      detectedBy: 'header',
      tagUndecided: false
    };
  }

  if (settings.tagSyntax === 'angle' || settings.tagSyntax === 'square') {
    return {
      tag: settings.tagSyntax,
      interpolation: settings.interpolationSyntax,
      tagSetting: settings.tagSyntax,
      detectedBy: 'config',
      tagUndecided: false
    };
  }

  const detected = findFirstTagSyntax(text);
  if (detected) {
    return {
      tag: detected,
      interpolation: settings.interpolationSyntax,
      tagSetting: settings.tagSyntax,
      detectedBy: 'auto',
      tagUndecided: false
    };
  }

  // Sem tags ainda: usamos angle como fallback visual, mas sinalizamos que o
  // estilo do primeiro abridor digitado é que decidirá a sintaxe.
  return {
    tag: 'angle',
    interpolation: settings.interpolationSyntax,
    tagSetting: settings.tagSyntax,
    detectedBy: 'fallback',
    tagUndecided: true
  };
}

/**
 * Resolution of the effective syntax mode of a FreeMarker template.
 *
 * FreeMarker has two independent dimensions:
 *  - tag syntax: angle (`<#if>`), square (`[#if]`) or auto_detect;
 *  - interpolation syntax: legacy (`${}` and `#{}`), dollar (`${}`) or square (`[=]`).
 *
 * An `#ftl` header fixes the tag syntax (the one used by the header itself).
 * Without a header, configuration applies; in `auto_detect` the first tag decides.
 * Interpolation syntax is never auto-detected.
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
  /** true when configuration is auto_detect and no tag has been found yet. */
  tagUndecided: boolean;
}

export const DEFAULT_SYNTAX_SETTINGS: SyntaxSettings = {
  tagSyntax: 'angle',
  interpolationSyntax: 'legacy'
};

const LEADING_IGNORABLE = /^[\uFEFF\s]*/;

/**
 * Detects an ftl header at the start of the template. The header must be the
 * first non-whitespace content in the file, and its delimiter defines the syntax.
 */
export function detectFtlHeader(text: string): ResolvedTagSyntax | undefined {
  const start = text.match(LEADING_IGNORABLE)?.[0].length ?? 0;
  const rest = text.slice(start);
  if (/^<#ftl(?=[\s>/])/.test(rest)) return 'angle';
  if (/^\[#ftl(?=[\s/\]])/.test(rest)) return 'square';
  return undefined;
}

/** Finds the first tag (not interpolation) that decides auto_detect. */
export function findFirstTagSyntax(text: string): ResolvedTagSyntax | undefined {
  // Ignores `[=` because it is interpolation, not a tag. `</` and `[/` are closing
  // delimiters, but a closing tag without an opening one also reveals the syntax.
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

  // No tags yet: use angle as a visual fallback, but signal that the style of
  // the first typed opener will decide the syntax.
  return {
    tag: 'angle',
    interpolation: settings.interpolationSyntax,
    tagSetting: settings.tagSyntax,
    detectedBy: 'fallback',
    tagUndecided: true
  };
}

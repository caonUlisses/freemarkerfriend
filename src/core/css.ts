export interface CssClassInfo {
  name: string;
  filePath: string;
  /** 1-based line of the first selector using this class. */
  line: number;
}

function maskCommentsAndStrings(css: string): string {
  const chars = css.split('');
  const mask = (start: number, end: number): void => {
    for (let i = start; i < end; i++) {
      if (chars[i] !== '\n' && chars[i] !== '\r') chars[i] = ' ';
    }
  };
  let i = 0;
  while (i < css.length) {
    if (css[i] === '/' && css[i + 1] === '*') {
      let j = i + 2;
      while (j < css.length && !(css[j] === '*' && css[j + 1] === '/')) j++;
      const end = j < css.length ? j + 2 : css.length;
      mask(i, end);
      i = end;
      continue;
    }
    if (css[i] === '"' || css[i] === "'") {
      const quote = css[i];
      let j = i + 1;
      while (j < css.length) {
        if (css[j] === '\\' && j + 1 < css.length) {
          j += 2;
          continue;
        }
        if (css[j] === quote) {
          j++;
          break;
        }
        j++;
      }
      mask(i, j);
      i = j;
      continue;
    }
    i++;
  }
  return chars.join('');
}

function skipCssString(css: string, start: number): number {
  const quote = css[start];
  let i = start + 1;
  while (i < css.length) {
    if (css[i] === '\\' && i + 1 < css.length) {
      i += 2;
      continue;
    }
    if (css[i] === quote) return i + 1;
    i++;
  }
  return i;
}

function skipCssComment(css: string, start: number): number {
  const end = css.indexOf('*/', start + 2);
  return end === -1 ? css.length : end + 2;
}

/** Extracts targets from top-level CSS `@import` rules, ignoring comments and strings. */
export function extractCssImports(cssText: string): string[] {
  const imports: string[] = [];
  const len = cssText.length;
  let i = 0;
  let braceDepth = 0;

  while (i < len) {
    if (cssText[i] === '/' && cssText[i + 1] === '*') {
      i = skipCssComment(cssText, i);
      continue;
    }
    if (cssText[i] === '"' || cssText[i] === "'") {
      i = skipCssString(cssText, i);
      continue;
    }
    if (cssText[i] === '{') {
      braceDepth++;
      i++;
      continue;
    }
    if (cssText[i] === '}') {
      braceDepth = Math.max(0, braceDepth - 1);
      i++;
      continue;
    }
    if (braceDepth !== 0 || cssText[i] !== '@' ||
        !/^@import\b/i.test(cssText.slice(i, i + 8))) {
      i++;
      continue;
    }

    const afterKeyword = i + 7;
    if (afterKeyword < len && /[\w-]/.test(cssText[afterKeyword])) {
      i++;
      continue;
    }
    let j = afterKeyword;
    while (j < len && /\s/.test(cssText[j])) j++;
    let value: string | undefined;

    if (cssText[j] === '"' || cssText[j] === "'") {
      const quote = cssText[j];
      const valueStart = j + 1;
      j = skipCssString(cssText, j);
      const end = cssText[j - 1] === quote ? j - 1 : j;
      value = cssText.slice(valueStart, end);
    } else if (/^url/i.test(cssText.slice(j, j + 3))) {
      let k = j + 3;
      while (k < len && /\s/.test(cssText[k])) k++;
      if (cssText[k] === '(') {
        k++;
        while (k < len && /\s/.test(cssText[k])) k++;
        if (cssText[k] === '"' || cssText[k] === "'") {
          const quote = cssText[k];
          const valueStart = k + 1;
          k = skipCssString(cssText, k);
          const end = cssText[k - 1] === quote ? k - 1 : k;
          value = cssText.slice(valueStart, end);
        } else {
          const valueStart = k;
          while (k < len && cssText[k] !== ')') {
            if (cssText[k] === '\\' && k + 1 < len) {
              k += 2;
              continue;
            }
            k++;
          }
          value = cssText.slice(valueStart, k).trim();
        }
        while (k < len && cssText[k] !== ')') {
          if (cssText[k] === '"' || cssText[k] === "'") {
            k = skipCssString(cssText, k);
            continue;
          }
          k++;
        }
        if (k < len) k++;
      }
      j = k;
    }

    while (j < len) {
      if (cssText[j] === '/' && cssText[j + 1] === '*') {
        j = skipCssComment(cssText, j);
        continue;
      }
      if (cssText[j] === '"' || cssText[j] === "'") {
        j = skipCssString(cssText, j);
        continue;
      }
      if (cssText[j] === ';') {
        j++;
        break;
      }
      if (cssText[j] === '}') break;
      j++;
    }

    if (value !== undefined) {
      const cleaned = value.replace(/\\(.)/g, '$1').trim();
      if (cleaned) imports.push(cleaned);
    }
    i = Math.max(j, i + 1);
  }
  return imports;
}

/** Extracts class names from CSS selector lists, ignoring declarations and values. */
export function extractCssClasses(cssText: string, filePath: string): CssClassInfo[] {
  if (!cssText) return [];
  const cleaned = maskCommentsAndStrings(cssText);
  const lineStarts: number[] = [0];
  for (let i = 0; i < cssText.length; i++) {
    if (cssText[i] === '\n') lineStarts.push(i + 1);
  }
  const lineAt = (offset: number): number => {
    let low = 0;
    let high = lineStarts.length - 1;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      if (lineStarts[mid] <= offset) low = mid;
      else high = mid - 1;
    }
    return low + 1;
  };

  const classes = new Map<string, CssClassInfo>();
  let boundary = 0;
  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (ch === ';' || ch === '}') {
      boundary = i + 1;
      continue;
    }
    if (ch !== '{') continue;
    const header = cleaned.slice(boundary, i);
    const trimmed = header.trim();
    if (trimmed && !trimmed.startsWith('@')) {
      const pattern = /\.(-?[A-Za-z_][\w-]*)/g;
      let match: RegExpExecArray | null;
      while ((match = pattern.exec(header))) {
        const name = match[1];
        if (!name || classes.has(name)) continue;
        classes.set(name, {
          name,
          filePath,
          line: lineAt(boundary + match.index + 1)
        });
      }
    }
    boundary = i + 1;
  }
  return [...classes.values()];
}

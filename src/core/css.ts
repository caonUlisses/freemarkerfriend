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

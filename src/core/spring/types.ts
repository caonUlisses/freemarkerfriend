import { JavaClassInfo, JavaFileInfo } from './java';

export interface TypeContext {
  packageName: string;
  imports: string[];
}

export interface ResolvedType {
  /** Qualified name when the class was found in the index. */
  fqn?: string;
  name: string;
  display: string;
  args: ResolvedType[];
  arrayDims: number;
}

export interface ResolvedProperty {
  name: string;
  type: ResolvedType;
  kind: 'getter' | 'field' | 'component';
}

const COLLECTION_NAMES = new Set([
  'List', 'ArrayList', 'LinkedList', 'Set', 'HashSet', 'LinkedHashSet', 'TreeSet',
  'SortedSet', 'NavigableSet', 'Collection', 'Iterable', 'Queue', 'Deque', 'ArrayDeque', 'Vector'
]);
const MAP_NAMES = new Set(['Map', 'HashMap', 'LinkedHashMap', 'TreeMap', 'SortedMap', 'NavigableMap', 'ConcurrentHashMap']);

function stripAnnotations(type: string): string {
  return type.replace(/@[\w.]+(?:\([^)]*\))?\s*/g, '').replace(/\bfinal\s+/g, '').trim();
}

/** Parses a textual Java type, including nested generics and arrays. */
export interface ParsedType {
  base: string;
  args: ParsedType[];
  arrayDims: number;
}

export function parseTypeString(raw: string): ParsedType {
  let text = stripAnnotations(raw).replace(/\.\.\.$/, '').trim();
  let arrayDims = 0;
  // Arrays in `String[]` style (also after the name, already removed by the parser).
  while (/\[\s*\]$/.test(text)) {
    arrayDims++;
    text = text.replace(/\[\s*\]$/, '').trim();
  }
  // Removes wildcard `? extends X` / `? super X`.
  text = text.replace(/^\?\s+(?:extends|super)\s+/, '').trim();

  let depth = 0;
  let genericStart = -1;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '<') {
      if (depth === 0) genericStart = i;
      depth++;
    } else if (text[i] === '>') {
      depth--;
      if (depth === 0 && genericStart !== -1) break;
    }
  }
  if (genericStart === -1 || !text.endsWith('>')) {
    return { base: text.trim(), args: [], arrayDims };
  }
  const base = text.slice(0, genericStart).trim();
  const inside = text.slice(genericStart + 1, text.lastIndexOf('>'));
  const argStrings: string[] = [];
  let current = '';
  depth = 0;
  for (const ch of inside) {
    if (ch === '<') depth++;
    else if (ch === '>') depth--;
    if (ch === ',' && depth === 0) {
      argStrings.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim()) argStrings.push(current.trim());
  return {
    base,
    arrayDims,
    args: argStrings.map(arg => parseTypeString(arg))
  };
}

export class JavaTypeIndex {
  private byFqn = new Map<string, JavaClassInfo>();
  private bySimple = new Map<string, JavaClassInfo[]>();
  private propertiesCache = new Map<string, ResolvedProperty[]>();

  constructor(files: JavaFileInfo[]) {
    for (const file of files) {
      for (const cls of file.classes) {
        this.byFqn.set(cls.fqn, cls);
        const list = this.bySimple.get(cls.name) ?? [];
        list.push(cls);
        this.bySimple.set(cls.name, list);
      }
    }
  }

  get classes(): JavaClassInfo[] {
    return [...this.byFqn.values()];
  }

  resolveClass(name: string, context: TypeContext): JavaClassInfo | undefined {
    const clean = name.replace(/\[\s*\]/g, '').replace(/\.\.\.$/, '').trim();
    if (!clean) return undefined;
    if (clean.includes('.')) {
      const direct = this.byFqn.get(clean);
      if (direct) return direct;
      const simple = clean.slice(clean.lastIndexOf('.') + 1);
      return this.bySimple.get(simple)?.find(c => c.fqn === clean) ?? this.uniqueBySimple(simple);
    }
    // Explicit import.
    for (const imp of context.imports) {
      if (imp.endsWith(`.${clean}`) && !imp.endsWith('.*')) {
        const found = this.byFqn.get(imp);
        if (found) return found;
      }
    }
    // Wildcards.
    for (const imp of context.imports) {
      if (imp.endsWith('.*')) {
        const prefix = imp.slice(0, -1); // inclui o ponto
        const found = this.byFqn.get(prefix + clean);
        if (found) return found;
      }
    }
    // Same package.
    if (context.packageName) {
      const samePkg = this.byFqn.get(`${context.packageName}.${clean}`);
      if (samePkg) return samePkg;
    }
    return this.uniqueBySimple(clean);
  }

  private uniqueBySimple(simple: string): JavaClassInfo | undefined {
    const list = this.bySimple.get(simple);
    if (list && list.length === 1) return list[0];
    return undefined;
  }

  resolveType(type: string | undefined, context: TypeContext): ResolvedType | undefined {
    if (!type) return undefined;
    return this.resolveParsed(parseTypeString(type), context);
  }

  private resolveParsed(parsed: ParsedType, context: TypeContext): ResolvedType | undefined {
    if (!parsed.base) return undefined;
    const cls = this.resolveClass(parsed.base, context);
    const name = parsed.base.includes('.') ? parsed.base.slice(parsed.base.lastIndexOf('.') + 1) : parsed.base;
    const args = parsed.args
      .map(arg => this.resolveParsed(arg, context))
      .filter((a): a is ResolvedType => !!a);
    const display = `${name}${args.length ? `<${args.map(a => a.display).join(', ')}>` : ''}${'[]'.repeat(parsed.arrayDims)}`;
    return {
      fqn: cls?.fqn ?? (parsed.base.includes('.') ? parsed.base : undefined),
      name,
      display,
      args,
      arrayDims: parsed.arrayDims
    };
  }

  private classOf(type: ResolvedType): JavaClassInfo | undefined {
    return type.fqn ? this.byFqn.get(type.fqn) : undefined;
  }

  isCollection(type: ResolvedType): boolean {
    return type.arrayDims === 0 && COLLECTION_NAMES.has(type.name);
  }

  isMap(type: ResolvedType): boolean {
    return type.arrayDims === 0 && MAP_NAMES.has(type.name);
  }

  /** Item type of a sequence/collection/array. */
  elementType(type: ResolvedType): ResolvedType | undefined {
    if (type.arrayDims > 0) {
      return { ...type, arrayDims: type.arrayDims - 1, display: type.display.replace(/\[\]$/, '') };
    }
    if (this.isCollection(type)) return type.args[0];
    if (this.isMap(type)) return type.args[0];
    return undefined;
  }

  mapValueType(type: ResolvedType): ResolvedType | undefined {
    if (this.isMap(type)) return type.args[1];
    return undefined;
  }

  propertiesOf(type: ResolvedType): ResolvedProperty[] {
    const cacheKey = `${type.fqn ?? ''}\u0000${type.display}\u0000${type.arrayDims}`;
    const cached = this.propertiesCache.get(cacheKey);
    if (cached) return cached;
    const cls = this.classOf(type);
    if (!cls) return [];
    const context: TypeContext = { packageName: cls.packageName, imports: cls.imports };
    const byName = new Map<string, ResolvedProperty>();
    // Preference order: getter, record component, field.
    for (const prop of cls.properties) {
      const existing = byName.get(prop.name);
      if (existing) {
        if (existing.kind === 'getter') continue;
        if (prop.kind === 'getter') {
          const resolved = this.resolveType(prop.type, context);
          if (resolved) byName.set(prop.name, { name: prop.name, type: resolved, kind: 'getter' });
        }
        continue;
      }
      const resolved = this.resolveType(prop.type, context);
      if (!resolved) continue;
      byName.set(prop.name, { name: prop.name, type: resolved, kind: prop.kind });
    }
    const result = [...byName.values()];
    this.propertiesCache.set(cacheKey, result);
    return result;
  }

  propertyType(type: ResolvedType, propertyName: string): ResolvedType | undefined {
    return this.propertiesOf(type).find(p => p.name === propertyName)?.type;
  }
}

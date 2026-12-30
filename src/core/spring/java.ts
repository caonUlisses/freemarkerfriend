/**
 * Lightweight Java analyzer without a compiler, focused on what a Spring
 * controller needs to expose to templates: returned views and model attributes.
 *
 * This is not a full Java parser. It tokenizes the file (strings and comments
 * are respected), walks class/method declarations and extracts common
 * controller patterns. On unexpected syntax it skips the member instead of
 * failing.
 */

export interface JavaToken {
  type: 'ident' | 'string' | 'char' | 'number' | 'punct';
  value: string;
  start: number;
  end: number;
}

export interface AnnotationInfo {
  /** Simple name (without package). */
  name: string;
  /** Name as written, possibly qualified. */
  qualifiedName: string;
  args: JavaToken[];
}

export interface ParamInfo {
  name: string;
  type: string;
  annotations: AnnotationInfo[];
}

export interface FieldInfo {
  name: string;
  type: string;
  annotations: AnnotationInfo[];
  stringConstant?: string;
}

export interface PropertyInfo {
  name: string;
  type: string;
  kind: 'field' | 'getter' | 'component';
}

export interface RawModelAttribute {
  name: string;
  type?: string;
  source: 'add-attribute' | 'model-attribute-param' | 'model-attribute-method';
}

export interface ControllerViewInfo {
  name: string;
  /** Source offsets of the returned view expression (for example, the string literal). */
  start: number;
  end: number;
}

export interface ControllerHandlerInfo {
  methodName: string;
  views: ControllerViewInfo[];
  attributes: RawModelAttribute[];
}

export interface ControllerRouteInfo {
  methodName: string;
  paths: string[];
  httpMethods: string[];
  /** 0-based source position of the mapped method name. */
  methodLine: number;
  methodCharacter: number;
}

export interface JavaMethodInfo {
  name: string;
  returnType: string;
  params: ParamInfo[];
  annotations: AnnotationInfo[];
  hasBody: boolean;
  /** 0-based source position of the method name (when parsed for routes). */
  nameLine?: number;
  nameCharacter?: number;
}

export interface JavaClassInfo {
  kind: 'class' | 'record' | 'interface' | 'enum';
  name: string;
  fqn: string;
  packageName: string;
  imports: string[];
  annotations: AnnotationInfo[];
  fields: FieldInfo[];
  methods: JavaMethodInfo[];
  properties: PropertyInfo[];
  isController: boolean;
  handlers: ControllerHandlerInfo[];
  routes: ControllerRouteInfo[];
}

export interface JavaFileInfo {
  path: string;
  packageName: string;
  imports: string[];
  classes: JavaClassInfo[];
}

const MODIFIERS = new Set([
  'public', 'protected', 'private', 'static', 'final', 'abstract', 'native',
  'synchronized', 'transient', 'volatile', 'strictfp', 'default', 'sealed'
]);

const MAPPING_ANNOTATIONS = new Set([
  'RequestMapping', 'GetMapping', 'PostMapping', 'PutMapping', 'DeleteMapping', 'PatchMapping'
]);

const MAPPING_HTTP_METHODS: Record<string, string> = {
  GetMapping: 'GET',
  PostMapping: 'POST',
  PutMapping: 'PUT',
  DeleteMapping: 'DELETE',
  PatchMapping: 'PATCH'
};

const HTTP_METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'TRACE']);

const MODEL_TYPES = new Set(['Model', 'ModelMap', 'ExtendedModelMap', 'BindingAwareModelMap']);

const CONTROL_KEYWORDS = new Set([
  'return', 'new', 'throw', 'if', 'else', 'for', 'while', 'switch', 'case', 'try',
  'catch', 'finally', 'synchronized', 'do', 'assert', 'yield'
]);

const ESCAPES: Record<string, string> = {
  n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', '"': '"', "'": "'", '\\': '\\'
};

export function tokenizeJava(source: string): JavaToken[] {
  const tokens: JavaToken[] = [];
  let i = 0;
  const n = source.length;
  while (i < n) {
    const ch = source[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === '/' && source[i + 1] === '/') {
      i += 2;
      while (i < n && source[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && source[i + 1] === '*') {
      i += 2;
      while (i < n && !(source[i] === '*' && source[i + 1] === '/')) i++;
      i = Math.min(n, i + 2);
      continue;
    }
    // Text block Java 15+.
    if (ch === '"' && source.startsWith('"""', i)) {
      const start = i;
      i += 3;
      const contentStart = i;
      while (i < n && !source.startsWith('"""', i)) i++;
      const raw = source.slice(contentStart, i);
      i = Math.min(n, i + 3);
      tokens.push({ type: 'string', value: decodeEscapes(raw.replace(/^\r?\n/, '')), start, end: i });
      continue;
    }
    if (ch === '"' || ch === "'") {
      const start = i;
      const quote = ch;
      i++;
      let value = '';
      while (i < n && source[i] !== quote) {
        if (source[i] === '\\' && i + 1 < n) {
          const next = source[i + 1];
          value += ESCAPES[next] ?? next;
          i += 2;
          continue;
        }
        if (source[i] === '\n' && quote === "'") break;
        value += source[i];
        i++;
      }
      if (i < n && source[i] === quote) i++;
      tokens.push({ type: quote === '"' ? 'string' : 'char', value, start, end: i });
      continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      const start = i;
      i++;
      while (i < n && /[\w$]/.test(source[i])) i++;
      tokens.push({ type: 'ident', value: source.slice(start, i), start, end: i });
      continue;
    }
    if (/[0-9]/.test(ch)) {
      const start = i;
      i++;
      while (i < n && /[\w.]/.test(source[i])) i++;
      tokens.push({ type: 'number', value: source.slice(start, i), start, end: i });
      continue;
    }
    tokens.push({ type: 'punct', value: ch, start: i, end: i + 1 });
    i++;
  }
  return tokens;
}

function decodeEscapes(raw: string): string {
  return raw.replace(/\\(.)/g, (_, ch: string) => ESCAPES[ch] ?? ch);
}

function simpleName(qualified: string): string {
  const index = qualified.lastIndexOf('.');
  return index === -1 ? qualified : qualified.slice(index + 1);
}

function decapitalize(name: string): string {
  if (!name) return name;
  // java.beans.Introspector.decapitalize rule.
  if (name.length > 1 && name[0] === name[0].toUpperCase() && name[1] === name[1].toUpperCase()) return name;
  return name[0].toLowerCase() + name.slice(1);
}

/** Removes generics, arrays and package, returning the simple type name. */
export function simpleTypeName(type: string | undefined): string | undefined {
  if (!type) return undefined;
  let t = type.trim();
  // Removes annotations and varargs that may have been left over.
  t = t.replace(/@[\w.]+(\([^)]*\))?/g, '').trim();
  // Cuts generics at the first top-level '<'.
  let depth = 0;
  for (let i = 0; i < t.length; i++) {
    if (t[i] === '<') {
      if (depth === 0) {
        t = t.slice(0, i);
        break;
      }
      depth++;
    }
  }
  t = t.replace(/\[\s*\]/g, '').replace(/\.\.\.$/, '').trim();
  return simpleName(t);
}

function annotationValue(ann: AnnotationInfo): string | undefined {
  // @ModelAttribute("user") or @ModelAttribute(value = "user")
  for (let i = 0; i < ann.args.length; i++) {
    const tok = ann.args[i];
    if (tok.type === 'string') return tok.value;
  }
  return undefined;
}

function matchesAnnotation(ann: AnnotationInfo, simple: string): boolean {
  return ann.name === simple || ann.qualifiedName.endsWith(`.${simple}`);
}

function annotationSimple(qualifiedName: string): string {
  return simpleName(qualifiedName);
}

function findMatching(tokens: JavaToken[], openIndex: number, open: string, close: string): number {
  let depth = 0;
  for (let i = openIndex; i < tokens.length; i++) {
    const v = tokens[i].value;
    if (v === open) depth++;
    else if (v === close) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function splitTopLevel(tokens: JavaToken[], start: number, end: number, trackAngles = false): JavaToken[][] {
  const groups: JavaToken[][] = [];
  let current: JavaToken[] = [];
  let paren = 0;
  let bracket = 0;
  let brace = 0;
  let angle = 0;
  for (let i = start; i < end; i++) {
    const v = tokens[i].value;
    if (v === '(') paren++;
    else if (v === ')') paren = Math.max(0, paren - 1);
    else if (v === '[') bracket++;
    else if (v === ']') bracket = Math.max(0, bracket - 1);
    else if (v === '{') brace++;
    else if (v === '}') brace = Math.max(0, brace - 1);
    else if (trackAngles && v === '<') angle++;
    else if (trackAngles && v === '>') angle = Math.max(0, angle - 1);
    if (v === ',' && paren === 0 && bracket === 0 && brace === 0 && angle === 0) {
      groups.push(current);
      current = [];
      continue;
    }
    current.push(tokens[i]);
  }
  if (current.length) groups.push(current);
  return groups;
}

interface ParsedAnnotations {
  annotations: AnnotationInfo[];
  next: number;
}

function parseAnnotations(tokens: JavaToken[], start: number): ParsedAnnotations {
  const annotations: AnnotationInfo[] = [];
  let i = start;
  while (i < tokens.length && tokens[i].value === '@') {
    // `@interface` is a declaration, not an annotation.
    if (tokens[i + 1]?.value === 'interface') break;
    let j = i + 1;
    if (tokens[j]?.type !== 'ident') break;
    let qualified = tokens[j].value;
    j++;
    while (tokens[j]?.value === '.' && tokens[j + 1]?.type === 'ident') {
      qualified += `.${tokens[j + 1].value}`;
      j += 2;
    }
    let args: JavaToken[] = [];
    if (tokens[j]?.value === '(') {
      const close = findMatching(tokens, j, '(', ')');
      if (close === -1) {
        args = tokens.slice(j + 1);
        j = tokens.length;
      } else {
        args = tokens.slice(j + 1, close);
        j = close + 1;
      }
    }
    annotations.push({ name: annotationSimple(qualified), qualifiedName: qualified, args });
    i = j;
  }
  return { annotations, next: i };
}

function sliceText(source: string, tokens: JavaToken[], start: number, end: number): string {
  if (start >= end) return '';
  return source.slice(tokens[start].start, tokens[end - 1].end).trim();
}

function parseParamGroups(source: string, tokens: JavaToken[], start: number, end: number): ParamInfo[] {
  const groups = splitTopLevel(tokens, start, end, true);
  const params: ParamInfo[] = [];
  for (const group of groups) {
    if (!group.length) continue;
    // We need the original indexes to extract the type text.
    let gStart = tokens.indexOf(group[0]);
    const gEnd = gStart + group.length;
    const anns = parseAnnotations(tokens, gStart);
    gStart = anns.next;
    while (gStart < gEnd && MODIFIERS.has(tokens[gStart].value)) gStart++;
    // The last identifier is the parameter name (ignores `[]` after the name).
    let nameIndex = -1;
    for (let k = gEnd - 1; k >= gStart; k--) {
      if (tokens[k].type === 'ident') {
        nameIndex = k;
        break;
      }
    }
    if (nameIndex === -1) continue;
    const name = tokens[nameIndex].value;
    const type = sliceText(source, tokens, gStart, nameIndex);
    if (!type) continue;
    params.push({ name, type, annotations: anns.annotations });
  }
  return params;
}

interface ClassBodyContext {
  source: string;
  tokens: JavaToken[];
  packageName: string;
  imports: string[];
  classInfo: JavaClassInfo;
}

interface MethodDraft {
  info: JavaMethodInfo;
  annotations: AnnotationInfo[];
  bodyOpen: number;
  bodyClose: number;
}

function annotationStringValues(annotation: AnnotationInfo, constants: Map<string, string>): string[] {
  if (!annotation.args.length) return [];
  const groups = splitTopLevel(annotation.args, 0, annotation.args.length, false);
  const values: string[] = [];
  for (const group of groups) {
    if (!group.length) continue;
    let key = 'value';
    let valueTokens = group;
    if (group[0].type === 'ident' && group[1]?.value === '=') {
      key = group[0].value;
      valueTokens = group.slice(2);
    }
    if (key !== 'value' && key !== 'path') continue;
    let current = '';
    let building = false;
    const flush = (): void => {
      if (!building) return;
      values.push(current);
      current = '';
      building = false;
    };
    for (const token of valueTokens) {
      if (token.value === '+') continue;
      if (token.value === ',') {
        flush();
        continue;
      }
      if (token.value === '{' || token.value === '}') continue;
      if (token.type === 'string') {
        current += token.value;
        building = true;
      } else if (token.type === 'ident' && constants.has(token.value)) {
        current += constants.get(token.value) ?? '';
        building = true;
      }
    }
    flush();
  }
  return values;
}

function annotationHttpMethods(annotation: AnnotationInfo): string[] {
  const fixed = MAPPING_HTTP_METHODS[annotation.name];
  if (fixed) return [fixed];
  if (!matchesAnnotation(annotation, 'RequestMapping') || !annotation.args.length) return [];
  const groups = splitTopLevel(annotation.args, 0, annotation.args.length, false);
  const methods = new Set<string>();
  for (const group of groups) {
    if (!group.length) continue;
    if (group[0].type !== 'ident' || group[1]?.value !== '=' || group[0].value !== 'method') continue;
    for (const token of group.slice(2)) {
      if (token.type !== 'ident') continue;
      const upper = token.value.toUpperCase();
      if (HTTP_METHODS.has(upper)) methods.add(upper);
    }
  }
  return [...methods];
}

function normalizeRoutePath(...parts: string[]): string {
  const segments = parts
    .flatMap(part => part.replace(/\\/g, '/').split('/'))
    .filter(Boolean);
  return `/${segments.join('/')}`;
}

function lineCharacterAt(source: string, offset: number): { line: number; character: number } {
  const bounded = Math.max(0, Math.min(offset, source.length));
  let line = 0;
  let lineStart = 0;
  for (let i = 0; i < bounded; i++) {
    if (source.charCodeAt(i) === 10) {
      line++;
      lineStart = i + 1;
    }
  }
  return { line, character: bounded - lineStart };
}

function extractControllerRoutes(
  classAnnotations: AnnotationInfo[],
  methods: JavaMethodInfo[],
  constants: Map<string, string>
): ControllerRouteInfo[] {
  const classMapping = classAnnotations.find(annotation => matchesAnnotation(annotation, 'RequestMapping'));
  let basePaths = [''];
  if (classMapping) {
    const values = annotationStringValues(classMapping, constants);
    if (values.length) basePaths = values;
  }
  const classMethods = classMapping ? annotationHttpMethods(classMapping) : [];
  const routes: ControllerRouteInfo[] = [];

  for (const method of methods) {
    const mapping = method.annotations.find(annotation => MAPPING_ANNOTATIONS.has(annotation.name));
    if (!mapping) continue;
    let methodPaths = annotationStringValues(mapping, constants);
    if (!methodPaths.length) methodPaths = [''];
    const annotationMethods = annotationHttpMethods(mapping);
    const httpMethods = annotationMethods.length ? annotationMethods : classMethods;

    const paths: string[] = [];
    for (const base of basePaths) {
      for (const methodPath of methodPaths) {
        const path = normalizeRoutePath(base, methodPath);
        if (!paths.includes(path)) paths.push(path);
      }
    }
    if (paths.length) {
      routes.push({
        methodName: method.name,
        paths,
        httpMethods,
        methodLine: method.nameLine ?? 0,
        methodCharacter: method.nameCharacter ?? 0
      });
    }
  }
  return routes;
}

function parseTypeDecl(
  ctx: ClassBodyContext,
  name: string,
  kind: JavaClassInfo['kind'],
  annotations: AnnotationInfo[],
  bodyOpen: number,
  bodyClose: number,
  recordParams?: ParamInfo[]
): void {
  const { source, tokens, classInfo } = ctx;
  const isController = annotations.some(a =>
    matchesAnnotation(a, 'Controller') && !matchesAnnotation(a, 'RestController')
  );
  classInfo.annotations = annotations;
  classInfo.isController = isController;

  if (recordParams) {
    for (const p of recordParams) {
      classInfo.properties.push({ name: p.name, type: p.type, kind: 'component' });
    }
  }

  const drafts: MethodDraft[] = [];
  let i = bodyOpen + 1;
  while (i < bodyClose) {
    while (i < bodyClose && tokens[i].value === ';') i++;
    if (i >= bodyClose) break;

    // Collect annotations and modifiers.
    const startAnns = parseAnnotations(tokens, i);
    let anns = startAnns.annotations;
    let j = startAnns.next;
    while (j < bodyClose && MODIFIERS.has(tokens[j].value)) j++;
    if (j >= bodyClose) break;

    const first = tokens[j].value;
    if (first === 'class' || first === 'interface' || first === 'enum' || first === 'record') {
      // Nested type: skip the entire body.
      const open = findNextValue(tokens, j + 1, bodyClose, '{');
      if (open === -1) break;
      const close = findMatching(tokens, open, '{', '}');
      if (close === -1) break;
      i = close + 1;
      continue;
    }
    if (first === '{') {
      const close = findMatching(tokens, j, '{', '}');
      if (close === -1) break;
      i = close + 1;
      continue;
    }

    const declStart = j;
    // Finds the first top-level delimiter: '(' method/constructor,
    // '=' or ';' field.
    let k = declStart;
    let delim = '';
    while (k < bodyClose) {
      const v = tokens[k].value;
      if (v === '(' || v === '=' || v === ';') {
        delim = v;
        break;
      }
      if (v === '{') {
        delim = '{';
        break;
      }
      k++;
    }
    if (!delim) break;

    if (delim === '(') {
      const nameTok = tokens[k - 1];
      if (!nameTok || nameTok.type !== 'ident') {
        // Unexpected token: advance to the next ';' or block.
        const next = findNextValue(tokens, k, bodyClose, ';');
        i = next === -1 ? bodyClose : next + 1;
        continue;
      }
      const methodName = nameTok.value;
      const closeParen = findMatching(tokens, k, '(', ')');
      if (closeParen === -1) break;
      const params = parseParamGroups(source, tokens, k + 1, closeParen);
      let after = closeParen + 1;
      // Skips throws clauses until '{' or ';'.
      while (after < bodyClose && tokens[after].value !== '{' && tokens[after].value !== ';') after++;
      let bodyStart = -1;
      let bodyEnd = -1;
      if (after < bodyClose && tokens[after].value === '{') {
        bodyStart = after;
        bodyEnd = findMatching(tokens, after, '{', '}');
        if (bodyEnd === -1) bodyEnd = bodyClose;
        i = bodyEnd + 1;
      } else {
        i = after < bodyClose ? after + 1 : bodyClose;
      }
      if (methodName === name) {
        // Constructor.
        continue;
      }
      let returnType = sliceText(source, tokens, declStart, k - 1);
      // Removes annotations that are part of the type (rare) and modifiers.
      returnType = returnType.replace(/@[\w.]+(\([^)]*\))?/g, '').replace(/^(?:public|protected|private|static|final|abstract|synchronized|native|default)\s+/g, '').trim();
      const info: JavaMethodInfo = {
        name: methodName,
        returnType,
        params,
        annotations: anns,
        hasBody: bodyStart !== -1
      };
      if (anns.some(annotation => MAPPING_ANNOTATIONS.has(annotation.name))) {
        const position = lineCharacterAt(source, nameTok.start);
        info.nameLine = position.line;
        info.nameCharacter = position.character;
      }
      classInfo.methods.push(info);
      if (bodyStart !== -1) {
        drafts.push({ info, annotations: anns, bodyOpen: bodyStart, bodyClose: bodyEnd });
      }
      continue;
    }

    if (delim === '=' || delim === ';') {
      // Field: the name is the last identifier before the delimiter.
      let nameIdx = k - 1;
      while (nameIdx >= declStart && tokens[nameIdx].type !== 'ident') nameIdx--;
      if (nameIdx >= declStart) {
        const fieldName = tokens[nameIdx].value;
        let typeEnd = nameIdx;
        // Supports `int a[]`: strips brackets after the type name.
        const type = sliceText(source, tokens, declStart, typeEnd);
        const field: FieldInfo = { name: fieldName, type, annotations: anns };
        if (delim === '=') {
          // Captures a simple string constant.
          if (tokens[k + 1]?.type === 'string' && tokens[k + 2]?.value === ';') {
            field.stringConstant = tokens[k + 1].value;
          }
          // Skips initializer to the top-level ';'.
          let p = k + 1;
          let paren = 0;
          let brace = 0;
          let bracket = 0;
          while (p < bodyClose) {
            const v = tokens[p].value;
            if (v === '(') paren++;
            else if (v === ')') paren = Math.max(0, paren - 1);
            else if (v === '{') brace++;
            else if (v === '}') brace = Math.max(0, brace - 1);
            else if (v === '[') bracket++;
            else if (v === ']') bracket = Math.max(0, bracket - 1);
            if (v === ';' && paren === 0 && brace === 0 && bracket === 0) break;
            p++;
          }
          i = p < bodyClose ? p + 1 : bodyClose;
        } else {
          i = k + 1;
        }
        if (fieldName && type) {
          classInfo.fields.push(field);
          classInfo.properties.push({ name: fieldName, type, kind: 'field' });
        }
      } else {
        i = k + 1;
      }
      continue;
    }

    // Unknown block.
    const close = findMatching(tokens, k, '{', '}');
    i = close === -1 ? bodyClose : close + 1;
  }

  // Getters become properties.
  for (const method of classInfo.methods) {
    if (method.params.length !== 0) continue;
    if (/^get[A-Z_]/.test(method.name) && method.name.length > 3) {
      classInfo.properties.push({ name: decapitalize(method.name.slice(3)), type: method.returnType, kind: 'getter' });
    } else if (/^is[A-Z_]/.test(method.name) && method.name.length > 2) {
      classInfo.properties.push({ name: decapitalize(method.name.slice(2)), type: method.returnType, kind: 'getter' });
    }
  }

  const constants = new Map<string, string>();
  for (const field of classInfo.fields) {
    if (field.stringConstant !== undefined) constants.set(field.name, field.stringConstant);
  }

  const isRestController = annotations.some(a => matchesAnnotation(a, 'RestController'));
  if (isController || isRestController) {
    classInfo.routes = extractControllerRoutes(annotations, classInfo.methods, constants);
  }

  if (!isController) return;

  const classAttributes: RawModelAttribute[] = [];
  for (const draft of drafts) {
    const modelAttr = draft.annotations.find(a => matchesAnnotation(a, 'ModelAttribute'));
    if (!modelAttr) continue;
    const isMapping = draft.annotations.some(a => MAPPING_ANNOTATIONS.has(a.name));
    if (isMapping) continue;
    const attrs = extractModelAttributes(ctx, draft, constants);
    for (const attr of attrs) classAttributes.push(attr);
    // A @ModelAttribute method returning an object: Spring adds the return
    // value to the model. void/Model methods only contribute via addAttribute.
    const simpleRet = simpleTypeName(draft.info.returnType);
    if (simpleRet && !MODEL_TYPES.has(simpleRet) && simpleRet !== 'void' && simpleRet !== 'ModelAndView') {
      classAttributes.push({
        name: annotationValue(modelAttr) ?? decapitalize(simpleRet),
        type: draft.info.returnType,
        source: 'model-attribute-method'
      });
    }
  }

  for (const draft of drafts) {
    const isMapping = draft.annotations.some(a => MAPPING_ANNOTATIONS.has(a.name));
    if (!isMapping) continue;
    if (draft.annotations.some(a => matchesAnnotation(a, 'ResponseBody'))) continue;
    const returnSimple = simpleTypeName(draft.info.returnType);
    if (returnSimple !== 'String' && returnSimple !== 'ModelAndView') continue;

    const views = extractViews(ctx, draft, returnSimple, constants);
    if (!views.length) continue;

    const attributes: RawModelAttribute[] = [...classAttributes];
    for (const param of draft.info.params) {
      const ma = param.annotations.find(a => matchesAnnotation(a, 'ModelAttribute'));
      if (!ma) continue;
      const paramSimple = simpleTypeName(param.type);
      const name = annotationValue(ma) ?? (paramSimple ? decapitalize(paramSimple) : undefined);
      if (!name) continue;
      attributes.push({ name, type: param.type, source: 'model-attribute-param' });
    }
    for (const attr of extractModelAttributes(ctx, draft, constants)) attributes.push(attr);

    const dedup = new Map<string, RawModelAttribute>();
    for (const attr of attributes) {
      const existing = dedup.get(attr.name);
      if (!existing || (!existing.type && attr.type)) dedup.set(attr.name, attr);
    }

    classInfo.handlers.push({
      methodName: draft.info.name,
      views,
      attributes: [...dedup.values()]
    });
  }
}

function findNextValue(tokens: JavaToken[], start: number, end: number, value: string): number {
  for (let i = start; i < end; i++) {
    if (tokens[i].value === value) return i;
  }
  return -1;
}

function methodVarTypes(params: ParamInfo[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const p of params) map.set(p.name, p.type);
  return map;
}

/**
 * Finds local declarations `Type name =` (including generics and arrays)
 * to infer the type of variables passed to addAttribute.
 */
function addLocalVarTypes(source: string, tokens: JavaToken[], start: number, end: number, map: Map<string, string>): void {
  let i = start;
  while (i < end) {
    const tok = tokens[i];
    if (tok.type !== 'ident' || CONTROL_KEYWORDS.has(tok.value) || MODIFIERS.has(tok.value)) {
      i++;
      continue;
    }
    if (tokens[i - 1]?.value === '.') {
      i++;
      continue;
    }
    // Try to parse a type declaration: Ident[.Ident]*[<...>][[]...] name (=|;|:|,)
    let j = i + 1;
    while (tokens[j]?.value === '.' && tokens[j + 1]?.type === 'ident') j += 2;
    if (tokens[j]?.value === '<') {
      let depth = 0;
      let k = j;
      while (k < end) {
        if (tokens[k].value === '<') depth++;
        else if (tokens[k].value === '>') {
          depth--;
          if (depth === 0) {
            k++;
            break;
          }
        }
        k++;
      }
      if (depth !== 0) {
        i++;
        continue;
      }
      j = k;
    }
    while (tokens[j]?.value === '[' && tokens[j + 1]?.value === ']') j += 2;
    const nameTok = tokens[j];
    const after = tokens[j + 1]?.value;
    if (!nameTok || nameTok.type !== 'ident' || !['=', ';', ':', ','].includes(after ?? '')) {
      i++;
      continue;
    }
    // Avoids false positives in expressions like `foo bar` (not a valid Java
    // declaration, but ensures the type is not a call).
    if (tokens[j - 1]?.value === ')') {
      i++;
      continue;
    }
    const type = sliceText(source, tokens, i, j);
    if (type) map.set(nameTok.value, type);
    i = j + 1;
  }
}

function extractViews(
  ctx: ClassBodyContext,
  draft: MethodDraft,
  returnSimple: string,
  constants: Map<string, string>
): ControllerViewInfo[] {
  const { tokens } = ctx;
  const views: ControllerViewInfo[] = [];
  const add = (value: string | undefined, token: JavaToken | undefined): void => {
    if (!value || !token) return;
    if (value.startsWith('redirect:') || value.startsWith('forward:')) return;
    if (views.some(view => view.name === value)) return;
    views.push({ name: value, start: token.start, end: token.end });
  };
  if (returnSimple === 'String') {
    for (let i = draft.bodyOpen + 1; i < draft.bodyClose; i++) {
      if (tokens[i].type !== 'ident' || tokens[i].value !== 'return') continue;
      const next = tokens[i + 1];
      if (!next) continue;
      if (next.type === 'string' && tokens[i + 2]?.value === ';') {
        add(next.value, next);
      } else if (next.type === 'ident' && constants.has(next.value) && tokens[i + 2]?.value === ';') {
        add(constants.get(next.value), next);
      }
    }
  } else if (returnSimple === 'ModelAndView') {
    for (let i = draft.bodyOpen + 1; i < draft.bodyClose; i++) {
      if (tokens[i].type !== 'ident' || tokens[i].value !== 'new') continue;
      // The name may be qualified: new org...ModelAndView(...)
      let p = i + 1;
      let typeName = tokens[p]?.value ?? '';
      while (tokens[p + 1]?.value === '.') {
        p += 2;
        typeName = tokens[p]?.value ?? '';
      }
      if (simpleName(typeName) !== 'ModelAndView' || tokens[p + 1]?.value !== '(') continue;
      const arg = tokens[p + 2];
      if (arg?.type === 'string') add(arg.value, arg);
    }
  }
  return views;
}

function simpleExprType(expr: JavaToken[], varTypes: Map<string, string>): string | undefined {
  if (!expr.length) return undefined;
  if (expr[0].type === 'ident' && expr[0].value === 'new') {
    let i = 1;
    let type = '';
    while (i < expr.length && (expr[i].type === 'ident' || expr[i].value === '.')) {
      type += expr[i].value;
      i++;
      if (expr[i]?.value === '<') {
        // Skips constructor generics.
        const close = findMatching(expr, i, '<', '>');
        if (close === -1) break;
        i = close + 1;
      }
    }
    return type || undefined;
  }
  if (expr.length === 1 && expr[0].type === 'ident') {
    return varTypes.get(expr[0].value);
  }
  return undefined;
}

function extractModelAttributes(
  ctx: ClassBodyContext,
  draft: MethodDraft,
  _constants: Map<string, string>
): RawModelAttribute[] {
  const { tokens } = ctx;
  const attrs: RawModelAttribute[] = [];
  const varTypes = new Map<string, string>();
  // Class fields can also be passed to addAttribute.
  for (const field of ctx.classInfo.fields) varTypes.set(field.name, field.type);
  for (const p of draft.info.params) varTypes.set(p.name, p.type);
  addLocalVarTypes(ctx.source, tokens, draft.bodyOpen + 1, draft.bodyClose, varTypes);

  for (let i = draft.bodyOpen + 1; i < draft.bodyClose; i++) {
    const tok = tokens[i];
    if (tok.type !== 'ident') continue;
    if (tok.value !== 'addAttribute' && tok.value !== 'addObject') continue;
    if (tokens[i + 1]?.value !== '(') continue;
    // Ensures this is a method call (`x.addAttribute` or `this.addAttribute`).
    if (tokens[i - 1]?.value !== '.') continue;
    const close = findMatching(tokens, i + 1, '(', ')');
    if (close === -1) continue;
    const args = splitTopLevel(tokens, i + 2, close, false);
    if (!args.length) continue;

    const first = args[0];
    let name: string | undefined;
    let type: string | undefined;

    if (first.length === 1 && first[0].type === 'string') {
      name = first[0].value;
      if (args.length >= 2) type = simpleExprType(args[1], varTypes);
    } else if (args.length === 1 && first.length === 1 && first[0].type === 'ident') {
      type = varTypes.get(first[0].value);
      const simple = simpleTypeName(type);
      if (simple) name = decapitalize(simple);
    } else if (args.length === 1) {
      type = simpleExprType(first, varTypes);
      const simple = simpleTypeName(type);
      if (simple) name = decapitalize(simple);
    }

    if (name) attrs.push({ name, type, source: 'add-attribute' });
  }
  return attrs;
}

/** Extracts information from a Java file. */
export function parseJavaFile(source: string, filePath = ''): JavaFileInfo {
  const tokens = tokenizeJava(source);
  const file: JavaFileInfo = { path: filePath, packageName: '', imports: [], classes: [] };

  // package
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].value === 'package') {
      let j = i + 1;
      let pkg = '';
      while (j < tokens.length && tokens[j].value !== ';') {
        pkg += tokens[j].value;
        j++;
      }
      file.packageName = pkg;
      break;
    }
    if (tokens[i].value === 'import' || tokens[i].value === 'class') break;
  }

  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].value !== 'import') continue;
    // Ignores `import` inside members (it does not exist in Java).
    let j = i + 1;
    if (tokens[j]?.value === 'static') j++;
    let imp = '';
    while (j < tokens.length && tokens[j].value !== ';') {
      imp += tokens[j].value;
      j++;
    }
    if (imp) file.imports.push(imp);
  }

  // Walk top-level declarations.
  let depth = 0;
  let lastBoundary = 0;
  for (let i = 0; i < tokens.length; i++) {
    const v = tokens[i].value;
    if (v === '{') {
      depth++;
      continue;
    }
    if (v === '}') {
      depth = Math.max(0, depth - 1);
      if (depth === 0) lastBoundary = i + 1;
      continue;
    }
    if (depth !== 0) continue;
    if (v !== 'class' && v !== 'record' && v !== 'interface' && v !== 'enum') continue;
    // `Foo.class` is not a declaration.
    if (tokens[i - 1]?.value === '.') continue;
    const nameTok = tokens[i + 1];
    if (!nameTok || nameTok.type !== 'ident') continue;

    // Type annotations: everything between the last top-level boundary and the declaration.
    const typeAnnotations: AnnotationInfo[] = [];
    for (let a = lastBoundary; a < i; a++) {
      if (tokens[a].value === '@') {
        const parsed = parseAnnotations(tokens, a);
        typeAnnotations.push(...parsed.annotations);
        a = Math.max(a, parsed.next - 1);
      }
    }

    let open = -1;
    for (let b = i + 2; b < tokens.length; b++) {
      if (tokens[b].value === '{') {
        open = b;
        break;
      }
      if (tokens[b].value === ';') break;
    }
    if (open === -1) continue;
    const close = findMatching(tokens, open, '{', '}');
    if (close === -1) continue;

    let recordParams: ParamInfo[] | undefined;
    if (v === 'record') {
      const headerOpen = findNextValue(tokens, i + 2, open, '(');
      if (headerOpen !== -1) {
        const headerClose = findMatching(tokens, headerOpen, '(', ')');
        if (headerClose !== -1) recordParams = parseParamGroups(source, tokens, headerOpen + 1, headerClose);
      }
    }

    const fqn = file.packageName ? `${file.packageName}.${nameTok.value}` : nameTok.value;
    const classInfo: JavaClassInfo = {
      kind: v as JavaClassInfo['kind'],
      name: nameTok.value,
      fqn,
      packageName: file.packageName,
      imports: file.imports,
      annotations: typeAnnotations,
      fields: [],
      methods: [],
      properties: [],
      isController: false,
      handlers: [],
      routes: []
    };
    parseTypeDecl(
      { source, tokens, packageName: file.packageName, imports: file.imports, classInfo },
      nameTok.value,
      v as JavaClassInfo['kind'],
      typeAnnotations,
      open,
      close,
      recordParams
    );
    file.classes.push(classInfo);

    i = close;
    depth = 0;
    lastBoundary = close + 1;
  }

  return file;
}

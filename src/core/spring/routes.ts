export interface SpringRouteInfo {
  /** Normalized route path, for example `/products/{id}`. */
  path: string;
  /** Uppercase HTTP methods; an empty list means any method. */
  httpMethods: string[];
  controllerFqn: string;
  methodName: string;
  /** Absolute path of the Java file containing the controller. */
  filePath: string;
  /** 0-based position of the mapped method name. */
  line: number;
  character: number;
}

function isLinkCompatibleRoute(route: SpringRouteInfo): boolean {
  return route.httpMethods.length === 0 ||
    route.httpMethods.some(method => method === 'GET' || method === 'HEAD');
}

function normalizeHrefPath(href: string): string | undefined {
  let value = href.trim();
  if (!value) return undefined;
  if (value.startsWith('#') || /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(value)) return undefined;
  if (/\$\{|#\{|\[=|<\/?[#@]/.test(value)) return undefined;
  if (!value.startsWith('/')) return undefined;
  value = value.split(/[?#]/, 1)[0];
  if (!value) return undefined;
  value = value.replace(/\/+/g, '/');
  if (value.length > 1 && value.endsWith('/')) value = value.slice(0, -1);
  return value;
}

function routePatternToRegExp(routePath: string): RegExp {
  let source = '^';
  for (let i = 0; i < routePath.length; i++) {
    const ch = routePath[i];
    if (ch === '{') {
      const close = routePath.indexOf('}', i + 1);
      if (close !== -1) {
        const inner = routePath.slice(i + 1, close).trim();
        source += inner.startsWith('*') ? '.*' : '[^/]+';
        i = close;
        continue;
      }
    }
    if (ch === '*') {
      if (routePath[i + 1] === '*') {
        source += '.*';
        i++;
      } else {
        source += '[^/]*';
      }
      continue;
    }
    source += ch.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');
  }
  source += '$';
  return new RegExp(source);
}

/** Finds the GET/HEAD-compatible route matching a literal anchor href. */
export function findSpringRouteForHref(
  href: string,
  routes: SpringRouteInfo[]
): SpringRouteInfo | undefined {
  const hrefPath = normalizeHrefPath(href);
  if (!hrefPath) return undefined;
  const compatible = routes.filter(isLinkCompatibleRoute);
  const exact = compatible.find(route => route.path === hrefPath);
  if (exact) return exact;
  for (const route of compatible) {
    if (routePatternToRegExp(route.path).test(hrefPath)) return route;
  }
  return undefined;
}

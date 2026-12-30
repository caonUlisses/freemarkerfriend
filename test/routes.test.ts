import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { parseJavaFile } from '../src/core/spring/java';
import { TemplateRepository } from '../src/core/repository';
import { getCompletions } from '../src/core/completion';
import { findAnchorHrefs, htmlAttributeContextAt } from '../src/core/html';
import { parseTemplate } from '../src/core/parser';
import { WorkspaceIndex } from '../src/server/workspace';
import { DEFAULT_CLIENT_SETTINGS } from '../src/protocol';
import { SpringRouteInfo, findSpringRouteForHref } from '../src/core/spring/routes';

const CONTROLLER = `package com.example.web;
import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.*;
@Controller
@RequestMapping("/products")
public class ProductController {
  private static final String BASE = "/api";

  @GetMapping
  public String index() { return "products/index"; }

  @GetMapping({"/", "/list"})
  public String list() { return "products/list"; }

  @PostMapping("/save")
  public String save() { return "products/save"; }

  @RequestMapping(value = BASE + "/{id}", method = RequestMethod.GET)
  public String show() { return "products/show"; }

  @RequestMapping(path = "/any", method = {RequestMethod.POST, RequestMethod.PUT})
  public String any() { return "products/any"; }
}`;

const REST_CONTROLLER = `package com.example.web;
import org.springframework.web.bind.annotation.*;
@RestController
@RequestMapping("/rest")
public class ApiController {
  @GetMapping("/ping")
  public String ping() { return "pong"; }

  @PostMapping("/items")
  public String create() { return "ok"; }
}`;

describe('Spring route extraction', () => {
  it('combines class and method mappings, arrays, constants and HTTP methods', () => {
    const cls = parseJavaFile(CONTROLLER).classes[0];
    const byMethod = (name: string) => cls.routes.find(route => route.methodName === name)!;
    expect(byMethod('index').paths).toEqual(['/products']);
    expect(byMethod('index').httpMethods).toEqual(['GET']);
    expect(byMethod('list').paths).toEqual(['/products', '/products/list']);
    expect(byMethod('save').httpMethods).toEqual(['POST']);
    expect(byMethod('show').paths).toEqual(['/products/api/{id}']);
    expect(byMethod('show').httpMethods).toEqual(['GET']);
    expect(byMethod('any').httpMethods).toEqual(['POST', 'PUT']);
    expect(cls.handlers.map(handler => handler.methodName)).toEqual(
      expect.arrayContaining(['index', 'list', 'save', 'show', 'any'])
    );
  });

  it('extracts routes for @RestController as well', () => {
    const cls = parseJavaFile(REST_CONTROLLER).classes[0];
    expect(cls.handlers).toEqual([]);
    expect(cls.routes).toEqual([
      { methodName: 'ping', paths: ['/rest/ping'], httpMethods: ['GET'], methodLine: 6, methodCharacter: 16 },
      { methodName: 'create', paths: ['/rest/items'], httpMethods: ['POST'], methodLine: 9, methodCharacter: 16 }
    ]);
  });

  it('indexes project routes and updates them when Java changes', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fmfriend-routes-'));
    try {
      const write = (rel: string, content: string) => {
        const file = path.join(root, rel);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, content, 'utf8');
        return file;
      };
      write('pom.xml', `<project><dependencies><dependency><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-freemarker</artifactId></dependency></dependencies></project>`);
      const controller = write('src/main/java/com/example/web/ProductController.java', CONTROLLER);
      write('src/main/java/com/example/web/ApiController.java', REST_CONTROLLER);
      const template = write('src/main/resources/templates/page.ftl', '<a href=""></a>');

      const ws = new WorkspaceIndex(root, DEFAULT_CLIENT_SETTINGS);
      expect(ws.getRoutesForTemplate(template).map(route => route.path)).toEqual(
        expect.arrayContaining(['/products', '/products/list', '/products/api/{id}', '/rest/ping', '/rest/items'])
      );

      fs.writeFileSync(controller, CONTROLLER.replace('@PostMapping("/save")', '@GetMapping("/updated")'), 'utf8');
      ws.handleFileEvent(controller, 'changed');
      const paths = ws.getRoutesForTemplate(template).map(route => route.path);
      expect(paths).toContain('/products/updated');
      expect(paths).not.toContain('/products/save');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('builds anchor route link lenses pointing to controller methods', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fmfriend-route-links-'));
    try {
      const write = (rel: string, content: string) => {
        const file = path.join(root, rel);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, content, 'utf8');
        return file;
      };
      write('pom.xml', `<project><dependencies><dependency><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-freemarker</artifactId></dependency></dependencies></project>`);
      const controllerSource = `package com.example.web;
import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.*;
@Controller
@RequestMapping("/products")
public class ProductController {
  @GetMapping
  public String list() { return "products/list"; }

  @GetMapping("/item/{id}")
  public String show() { return "products/show"; }

  @PostMapping("/save")
  public String save() { return "products/save"; }
}`;
      const controller = write('src/main/java/com/example/web/ProductController.java', controllerSource);
      const template = write('src/main/resources/templates/page.ftl', [
        '<a href="/products">Products</a>',
        '<a href="/products/item/42?tab=info#top">Detail</a>',
        '<a href="/products/save">Save</a>',
        '<a href="https://example.com/products">External</a>',
        '<a href="${base}/products">Dynamic</a>'
      ].join('\n'));

      const ws = new WorkspaceIndex(root, DEFAULT_CLIENT_SETTINGS);
      const text = fs.readFileSync(template, 'utf8');
      let lenses = ws.getRouteLinkLenses(template, text);
      expect(lenses.map(lens => lens.href)).toEqual(['/products', '/products/item/42?tab=info#top']);
      expect(lenses.map(lens => lens.route.methodName)).toEqual(['list', 'show']);
      expect(lenses[0].route.filePath).toBe(controller);
      const controllerLines = fs.readFileSync(controller, 'utf8').split('\n');
      expect(controllerLines[lenses[0].route.line]).toContain('list(');
      expect(controllerLines[lenses[1].route.line]).toContain('show(');

      const originalListLine = lenses[0].route.line;
      fs.writeFileSync(controller, `\n${controllerSource}`, 'utf8');
      ws.handleFileEvent(controller, 'changed');
      lenses = ws.getRouteLinkLenses(template, text);
      expect(lenses[0].route.line).toBe(originalListLine + 1);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('Spring route matching for anchors', () => {
  const routes: SpringRouteInfo[] = [
    { path: '/products', httpMethods: ['GET'], controllerFqn: 'com.example.ProductController', methodName: 'list', filePath: '/ws/ProductController.java', line: 1, character: 2 },
    { path: '/products/item/{id}', httpMethods: ['GET'], controllerFqn: 'com.example.ProductController', methodName: 'show', filePath: '/ws/ProductController.java', line: 2, character: 2 },
    { path: '/products/save', httpMethods: ['POST'], controllerFqn: 'com.example.ProductController', methodName: 'save', filePath: '/ws/ProductController.java', line: 3, character: 2 }
  ];

  it('matches exact and parameterized routes, strips query/hash and ignores unsafe hrefs', () => {
    expect(findSpringRouteForHref('/products', routes)?.methodName).toBe('list');
    expect(findSpringRouteForHref('/products/item/42?tab=1#top', routes)?.methodName).toBe('show');
    expect(findSpringRouteForHref('/products/save', routes)).toBeUndefined();
    expect(findSpringRouteForHref('https://example.com/products', routes)).toBeUndefined();
    expect(findSpringRouteForHref('/products/${id}', routes)).toBeUndefined();
    expect(findSpringRouteForHref('products', routes)).toBeUndefined();
  });

  it('finds anchor hrefs with attributes in any order and ignores comments/other tags', () => {
    const text = [
      '<a class="x" href="/products">A</a>',
      "<a href='/products/42'>B</a>",
      '<div href="/products"></div>',
      '<!-- <a href="/ignored">X</a> -->',
      '<a href="https://example.com">External</a>'
    ].join('\n');
    const anchors = findAnchorHrefs(text, parseTemplate(text));
    expect(anchors.map(anchor => anchor.value)).toEqual([
      '/products',
      '/products/42',
      'https://example.com'
    ]);
    expect(text.slice(anchors[0].tagStart, anchors[0].tagEnd)).toContain('<a class="x" href="/products">');
  });
});

function attributeContextAt(marked: string) {
  const offset = marked.indexOf('|');
  const text = marked.replace('|', '');
  return htmlAttributeContextAt(text, offset, parseTemplate(text));
}

describe('anchor href completion', () => {
  const ROOT = '/ws/templates';
  const routes: SpringRouteInfo[] = [
    { path: '/home', httpMethods: ['GET'], controllerFqn: 'com.example.HomeController', methodName: 'home', filePath: '/ws/HomeController.java', line: 1, character: 2 },
    { path: '/products', httpMethods: [], controllerFqn: 'com.example.ProductController', methodName: 'list', filePath: '/ws/ProductController.java', line: 1, character: 2 },
    { path: '/products/{id}', httpMethods: ['GET'], controllerFqn: 'com.example.ProductController', methodName: 'show', filePath: '/ws/ProductController.java', line: 2, character: 2 },
    { path: '/products/save', httpMethods: ['POST'], controllerFqn: 'com.example.ProductController', methodName: 'save', filePath: '/ws/ProductController.java', line: 3, character: 2 }
  ];

  function complete(marked: string) {
    const offset = marked.indexOf('|');
    const text = marked.replace('|', '');
    const file = `${ROOT}/page.ftl`;
    const repo = new TemplateRepository(new Map([[file, text]]), { templateRoots: [ROOT] });
    return getCompletions(text, offset, file, {
      repository: repo,
      springRoutesForTemplate: () => routes
    });
  }

  it('detects href values of anchor tags', () => {
    const double = attributeContextAt('<a href="|">Home</a>');
    expect(double).toMatchObject({ tagName: 'a', attributeName: 'href' });
    const single = attributeContextAt("<a class='x' href='/pro|'>Home</a>");
    expect(single).toMatchObject({ tagName: 'a', attributeName: 'href' });
    expect(attributeContextAt('<div href="|">')).toMatchObject({ tagName: 'div', attributeName: 'href' });
    expect(attributeContextAt('<a title="|">')).toMatchObject({ tagName: 'a', attributeName: 'title' });
    expect(attributeContextAt('<!-- <a href="|"> -->')).toBeUndefined();
  });

  it('suggests GET/HEAD or unrestricted routes and excludes POST-only routes', () => {
    const items = complete('<a href="|">Home</a>');
    expect(items.map(item => item.label)).toEqual(['/home', '/products', '/products/{id}']);
    expect(items[0].kind).toBe('route');
    expect(items[0].detail).toContain('GET');
    expect(items[0].detail).toContain('HomeController#home');
    expect(items.map(item => item.label)).not.toContain('/products/save');
  });

  it('replaces the typed href token and ignores external/dynamic values', () => {
    const marked = '<a href="/pro|">Products</a>';
    const items = complete(marked);
    expect(items.map(item => item.label)).toEqual(['/home', '/products', '/products/{id}']);
    const text = marked.replace('|', '');
    expect(text.slice(items[0].replaceStart, items[0].replaceEnd)).toBe('/pro');

    expect(complete('<a href="https://example.com/|">x</a>')).toEqual([]);
    expect(complete('<a href="#|">x</a>')).toEqual([]);
    expect(complete('<a href="${base}/pro|">x</a>')).toEqual([]);
    expect(complete('<div href="|"></div>')).toEqual([]);
  });

  it('does not interfere with FreeMarker completion inside an href interpolation', () => {
    const items = complete('<#assign base="/app">\n<a href="${ba|}">x</a>');
    expect(items.map(item => item.label)).toContain('base');
    expect(items.some(item => item.kind === 'route')).toBe(false);
  });
});

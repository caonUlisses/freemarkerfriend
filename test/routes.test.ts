import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { parseJavaFile } from '../src/core/spring/java';
import { TemplateRepository } from '../src/core/repository';
import { getCompletions } from '../src/core/completion';
import { htmlAttributeContextAt } from '../src/core/html';
import { parseTemplate } from '../src/core/parser';
import { WorkspaceIndex } from '../src/server/workspace';
import { DEFAULT_CLIENT_SETTINGS } from '../src/protocol';
import { SpringRouteInfo } from '../src/core/spring/routes';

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
      { methodName: 'ping', paths: ['/rest/ping'], httpMethods: ['GET'] },
      { methodName: 'create', paths: ['/rest/items'], httpMethods: ['POST'] }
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
});

function attributeContextAt(marked: string) {
  const offset = marked.indexOf('|');
  const text = marked.replace('|', '');
  return htmlAttributeContextAt(text, offset, parseTemplate(text));
}

describe('anchor href completion', () => {
  const ROOT = '/ws/templates';
  const routes: SpringRouteInfo[] = [
    { path: '/home', httpMethods: ['GET'], controllerFqn: 'com.example.HomeController', methodName: 'home' },
    { path: '/products', httpMethods: [], controllerFqn: 'com.example.ProductController', methodName: 'list' },
    { path: '/products/{id}', httpMethods: ['GET'], controllerFqn: 'com.example.ProductController', methodName: 'show' },
    { path: '/products/save', httpMethods: ['POST'], controllerFqn: 'com.example.ProductController', methodName: 'save' }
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

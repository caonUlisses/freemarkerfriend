import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { WorkspaceIndex } from '../src/server/workspace';
import { getCompletions } from '../src/core/completion';
import { DEFAULT_CLIENT_SETTINGS } from '../src/protocol';

let root: string;

function write(rel: string, content: string): string {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, 'utf8');
  return file;
}

const POM = `<project>
  <dependencies>
    <dependency>
      <groupId>org.springframework.boot</groupId>
      <artifactId>spring-boot-starter-freemarker</artifactId>
    </dependency>
  </dependencies>
</project>`;

const CONTROLLER = `package com.example.demo.web;

import com.example.demo.model.User;
import java.util.List;
import org.springframework.stereotype.Controller;
import org.springframework.ui.Model;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.ModelAttribute;

@Controller
public class UsersController {
  private List<User> users;

  @ModelAttribute("siteName")
  public String siteName() { return "Demo"; }

  @GetMapping("/users")
  public String list(Model model) {
    model.addAttribute("users", users);
    model.addAttribute("filter", new Filter());
    return "users/list";
  }
}`;

const USER = `package com.example.demo.model;
import java.util.List;
public class User {
  private String name;
  private Address address;
  public String getName() { return name; }
  public Address getAddress() { return address; }
}`;

const ADDRESS = `package com.example.demo.model;
public class Address {
  private String city;
  public String getCity() { return city; }
}`;

const FILTER = `package com.example.demo.model;
public class Filter {
  private String query;
  public String getQuery() { return query; }
}`;

function setupBase() {
  write('pom.xml', POM);
  write('src/main/java/com/example/demo/web/UsersController.java', CONTROLLER);
  write('src/main/java/com/example/demo/model/User.java', USER);
  write('src/main/java/com/example/demo/model/Address.java', ADDRESS);
  write('src/main/java/com/example/demo/model/Filter.java', FILTER);
  write('src/main/resources/templates/users/list.ftl', '<#list users as user>\n  ${user.}\n</#list>');
}

function completeIn(ws: WorkspaceIndex, file: string, marker: string) {
  const text = fs.readFileSync(file, 'utf8');
  const offset = text.indexOf(marker) + marker.length;
  return getCompletions(text, offset, file, {
    repository: ws.repository,
    javaTypes: ws.javaTypes,
    modelAttributesForTemplate: p => ws.getModelAttributes(p),
    springGlobals: p => ws.getSpringGlobals(p)
  });
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'fmfriend-'));
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('WorkspaceIndex / Spring', () => {
  it('detects the official starter and indexes templates, controllers and model attributes', () => {
    setupBase();
    const ws = new WorkspaceIndex(root, DEFAULT_CLIENT_SETTINGS);
    expect(ws.projects).toHaveLength(1);
    expect(ws.projects[0].templateRoots).toEqual([path.join(root, 'src/main/resources/templates')]);
    const file = path.join(root, 'src/main/resources/templates/users/list.ftl');
    const attrs = ws.getModelAttributes(file).map(a => a.name);
    expect(attrs).toEqual(expect.arrayContaining(['siteName', 'users', 'filter']));

    const items = completeIn(ws, file, '${user.');
    expect(items.map(i => i.label)).toEqual(expect.arrayContaining(['name', 'address']));
  });

  it('reads YAML config, profiles and template settings', () => {
    setupBase();
    write('src/main/resources/application.yml', `spring:
  profiles:
    active: dev
  freemarker:
    suffix: .ftlh
    template-loader-path:
      - classpath:/templates/
      - classpath:/extra-templates/
    settings:
      tag_syntax: square_bracket
      interpolation_syntax: square_bracket
`);
    write('src/main/resources/application-dev.yml', `spring:
  freemarker:
    expose-request-attributes: true
`);
    const template = write('src/main/resources/templates/users/list.ftlh',
      '[#import "/spring.ftl" as spring]\n[#list users as user]\n  [=user.na]\n[/#list]\n[@spring.me]');
    write('src/main/resources/extra-templates/partials/card.ftlh', '[#macro card title][=title][/#macro]');
    const ws = new WorkspaceIndex(root, DEFAULT_CLIENT_SETTINGS);
    expect(ws.projects[0].config.suffix).toBe('.ftlh');
    expect(ws.projects[0].templateRoots.map(p => path.relative(root, p))).toEqual([
      'src/main/resources/templates', 'src/main/resources/extra-templates'
    ]);
    expect(ws.syntaxSettingsFor(template)).toEqual({ tagSyntax: 'square', interpolationSyntax: 'square' });
    expect(ws.getSpringGlobals(template).map(g => g.name)).toEqual(
      expect.arrayContaining(['Request', 'springMacroRequestContext'])
    );
    const items = completeIn(ws, template, '[=user.na');
    expect(items.map(i => i.label)).toContain('name');
    const spring = completeIn(ws, template, '[@spring.me');
    expect(spring.map(i => i.label)).toContain('message');
  });

  it('applies extra attributes matching the configured glob', () => {
    setupBase();
    const ws = new WorkspaceIndex(root, {
      ...DEFAULT_CLIENT_SETTINGS,
      springEnabled: true,
      extraModelAttributes: [
        { views: 'users/**', name: 'currentYear', type: 'java.lang.String' },
        { views: 'admin/**', name: 'adminOnly' }
      ]
    });
    const list = path.join(root, 'src/main/resources/templates/users/list.ftl');
    const names = ws.getModelAttributes(list).map(a => a.name);
    expect(names).toContain('currentYear');
    expect(names).not.toContain('adminOnly');
  });

  it('works without Spring (generic FTL) and respects settings disabled', () => {
    write('src/main/resources/templates/a.ftl', '<#macro hi who>Hi ${who}</#macro>');
    write('src/main/resources/templates/b.ftl', '<#import "/a.ftl" as a>\n<@a.');
    const ws = new WorkspaceIndex(root, DEFAULT_CLIENT_SETTINGS);
    expect(ws.projects).toHaveLength(0);
    const file = path.join(root, 'src/main/resources/templates/b.ftl');
    const items = completeIn(ws, file, '<@a.');
    expect(items.map(i => i.label)).toEqual(['hi']);
  });

  it('updates when a watched Java file changes', () => {
    setupBase();
    const ws = new WorkspaceIndex(root, DEFAULT_CLIENT_SETTINGS);
    const file = path.join(root, 'src/main/resources/templates/users/list.ftl');
    expect(ws.getModelAttributes(file).map(a => a.name)).toContain('users');

    const controller = path.join(root, 'src/main/java/com/example/demo/web/UsersController.java');
    fs.writeFileSync(controller, CONTROLLER.replace('model.addAttribute("filter", new Filter());', 'model.addAttribute("search", new Filter());'));
    ws.handleFileEvent(controller, 'changed');
    const names = ws.getModelAttributes(file).map(a => a.name);
    expect(names).toContain('search');
    expect(names).not.toContain('filter');
  });

  it('updates template bindings and CodeLens incrementally when templates are created or deleted', () => {
    setupBase();
    const controllerSource = CONTROLLER.replace(
      '    return "users/list";\n  }\n}',
      `    model.addAttribute("report", new Filter());\n    return "reports/index";\n  }\n}`
    );
    const controller = write('src/main/java/com/example/demo/web/UsersController.java', controllerSource);
    const ws = new WorkspaceIndex(root, DEFAULT_CLIENT_SETTINGS);
    const reportTemplate = path.join(root, 'src/main/resources/templates/reports/index.ftl');
    expect(ws.getModelAttributes(reportTemplate).map(a => a.name)).not.toContain('report');

    const before = ws.getControllerViewLenses(controller, controllerSource);
    expect(before.find(lens => lens.viewName === 'reports/index')?.exists).toBe(false);

    write('src/main/resources/templates/reports/index.ftl', '<h1>Reports</h1>');
    ws.handleFileEvent(reportTemplate, 'created');
    expect(ws.getModelAttributes(reportTemplate).map(a => a.name)).toContain('report');
    const after = ws.getControllerViewLenses(controller, controllerSource);
    expect(after.find(lens => lens.viewName === 'reports/index')?.exists).toBe(true);

    fs.rmSync(reportTemplate);
    ws.handleFileEvent(reportTemplate, 'deleted');
    expect(ws.getModelAttributes(reportTemplate).map(a => a.name)).not.toContain('report');
  });

  it('indexes CSS classes from stylesheet links and updates on CSS/template changes', () => {
    write('pom.xml', POM);
    const layout = write(
      'src/main/resources/templates/layout.ftl',
      '<#macro styles><link rel="stylesheet" href="/css/app.css"></#macro>'
    );
    const page = write(
      'src/main/resources/templates/users/list.ftl',
      '<#import "../layout.ftl" as layout>\n<@layout.styles/>\n<div class="btn "></div>\n'
    );
    const css = write(
      'src/main/resources/static/css/app.css',
      '/* .ignored {} */\n.btn {}\n.btn-primary:hover {}\n@media (min-width: 600px) {\n  .mobile-only {}\n}\n'
    );
    write('src/main/resources/static/css/unlinked.css', '.never-indexed {}\n');

    const ws = new WorkspaceIndex(root, DEFAULT_CLIENT_SETTINGS);
    expect(ws.getCssClassesForTemplate(page).map(c => c.name)).toEqual([
      'btn', 'btn-primary', 'mobile-only'
    ]);

    fs.writeFileSync(css, '.fresh {}\n');
    ws.handleFileEvent(css, 'changed');
    expect(ws.getCssClassesForTemplate(page).map(c => c.name)).toEqual(['fresh']);

    write('src/main/resources/static/css/extra.css', '.extra-class {}\n');
    ws.updateTemplateText(
      layout,
      '<#macro styles><link rel="stylesheet" href="/css/app.css"><link rel="stylesheet" href="/css/extra.css"></#macro>'
    );
    expect(ws.getCssClassesForTemplate(page).map(c => c.name)).toEqual(['extra-class', 'fresh']);
  });

  it('follows nested CSS @import chains and updates when imported files change', () => {
    write('pom.xml', POM);
    write(
      'src/main/resources/templates/layout.ftl',
      '<#macro styles><link rel="stylesheet" href="/css/app.css"></#macro>'
    );
    const page = write(
      'src/main/resources/templates/users/list.ftl',
      '<#import "../layout.ftl" as layout>\n<@layout.styles/>\n<div class="btn "></div>\n'
    );
    write(
      'src/main/resources/static/css/app.css',
      [
        '@import "theme.css";',
        '@import url("./components/buttons.css") screen;',
        '@import "/css/root.css";',
        '@import "https://cdn.example.com/external.css";',
        '.app-only {}'
      ].join('\n')
    );
    write(
      'src/main/resources/static/css/theme.css',
      '@import "./nested/type.css";\n.theme {}'
    );
    write(
      'src/main/resources/static/css/nested/type.css',
      '@import "../theme.css";\n.typography {}'
    );
    const buttons = write('src/main/resources/static/css/components/buttons.css', '.btn-outline {}');
    write('src/main/resources/static/css/root.css', '.root-class {}');

    const ws = new WorkspaceIndex(root, DEFAULT_CLIENT_SETTINGS);
    expect(ws.getCssClassesForTemplate(page).map(c => c.name)).toEqual([
      'app-only', 'btn-outline', 'root-class', 'theme', 'typography'
    ]);

    fs.writeFileSync(buttons, '.btn-ghost {}\n');
    ws.handleFileEvent(buttons, 'changed');
    const afterEdit = ws.getCssClassesForTemplate(page).map(c => c.name);
    expect(afterEdit).toContain('btn-ghost');
    expect(afterEdit).not.toContain('btn-outline');

    fs.rmSync(buttons);
    ws.handleFileEvent(buttons, 'deleted');
    expect(ws.getCssClassesForTemplate(page).map(c => c.name)).not.toContain('btn-ghost');

    write('src/main/resources/static/css/components/buttons.css', '.btn-new {}\n');
    ws.handleFileEvent(buttons, 'created');
    expect(ws.getCssClassesForTemplate(page).map(c => c.name)).toContain('btn-new');
  });

  it('builds import CodeLens targets for existing and missing templates', () => {
    write('pom.xml', POM);
    write('src/main/resources/templates/fragments/ui.ftl', '<#macro badge/>');
    const page = write('src/main/resources/templates/pages/page.ftl', [
      '<#import "../fragments/ui.ftl" as ui>',
      '<#import "../fragments/missing.ftl" as missing>',
      '<#import "/fragments/ui.ftl" as absoluteExisting>',
      '<#import "/fragments/new.ftl" as absoluteMissing>',
      '<#import "/spring.ftl" as spring>',
      '<#import "${dynamic}.ftl" as dynamic>',
      '<#import "../../outside.ftl" as outside>'
    ].join('\n'));
    const text = fs.readFileSync(page, 'utf8');
    const ws = new WorkspaceIndex(root, DEFAULT_CLIENT_SETTINGS);
    const lenses = ws.getImportLenses(page, text);
    expect(lenses.map(lens => lens.importPath)).toEqual([
      '../fragments/ui.ftl',
      '../fragments/missing.ftl',
      '/fragments/ui.ftl',
      '/fragments/new.ftl'
    ]);
    expect(lenses[0]).toMatchObject({
      exists: true,
      displayPath: 'fragments/ui.ftl',
      targetPath: path.join(root, 'src/main/resources/templates/fragments/ui.ftl')
    });
    expect(lenses[1]).toMatchObject({
      exists: false,
      displayPath: 'fragments/missing.ftl',
      targetPath: path.join(root, 'src/main/resources/templates/fragments/missing.ftl')
    });
    expect(lenses[2].exists).toBe(true);
    expect(lenses[3]).toMatchObject({
      exists: false,
      displayPath: 'fragments/new.ftl',
      targetPath: path.join(root, 'src/main/resources/templates/fragments/new.ftl')
    });
    expect(text.slice(lenses[0].start, lenses[0].end).startsWith('<#import')).toBe(true);

    const created = write('src/main/resources/templates/fragments/missing.ftl', 'x');
    ws.handleFileEvent(created, 'created');
    expect(ws.getImportLenses(page, text).find(lens => lens.importPath === '../fragments/missing.ftl')?.exists).toBe(true);

    fs.rmSync(created);
    ws.handleFileEvent(created, 'deleted');
    expect(ws.getImportLenses(page, text).find(lens => lens.importPath === '../fragments/missing.ftl')?.exists).toBe(false);
  });

  it('builds controller view CodeLens targets for existing and missing templates', () => {
    setupBase();
    const controllerSource = CONTROLLER.replace(
      '    return "users/list";\n  }\n}',
      `    return "users/list";\n  }\n\n  @GetMapping("/reports")\n  public String reports() {\n    return "reports/index";\n  }\n}`
    );
    const controller = write('src/main/java/com/example/demo/web/UsersController.java', controllerSource);
    const ws = new WorkspaceIndex(root, DEFAULT_CLIENT_SETTINGS);
    const lenses = ws.getControllerViewLenses(controller, controllerSource);
    expect(lenses).toHaveLength(2);

    const existing = lenses.find(lens => lens.viewName === 'users/list')!;
    expect(existing.exists).toBe(true);
    expect(existing.relativePath).toBe('users/list.ftl');
    expect(existing.templatePath).toBe(path.join(root, 'src/main/resources/templates/users/list.ftl'));
    expect(controllerSource.slice(existing.start, existing.end)).toBe('"users/list"');
    expect(controllerSource.slice(0, existing.start).split('\n').at(-1)!.trim()).toBe('return');

    const missing = lenses.find(lens => lens.viewName === 'reports/index')!;
    expect(missing.exists).toBe(false);
    expect(missing.relativePath).toBe('reports/index.ftl');
    expect(missing.templatePath).toBe(path.join(root, 'src/main/resources/templates/reports/index.ftl'));
    expect(controllerSource.slice(missing.start, missing.end)).toBe('"reports/index"');

    const disabled = new WorkspaceIndex(root, {
      ...DEFAULT_CLIENT_SETTINGS,
      controllerCodeLens: false
    });
    expect(disabled.getControllerViewLenses(controller, controllerSource)).toEqual([]);
  });
});

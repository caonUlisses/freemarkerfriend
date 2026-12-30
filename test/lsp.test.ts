import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawn, ChildProcess } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  MessageConnection,
  StreamMessageReader,
  StreamMessageWriter,
  createMessageConnection
} from 'vscode-jsonrpc/node';
import { ClientSettings, DEFAULT_CLIENT_SETTINGS } from '../src/protocol';

let root: string;
let proc: ChildProcess;
let connection: MessageConnection;
let lastAppliedEdit: any;

function write(rel: string, content: string): string {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, 'utf8');
  return file;
}

function positionOf(text: string, marker: string, occurrence = -1) {
  let at = -1;
  if (occurrence === -1) at = text.lastIndexOf(marker);
  else {
    let from = 0;
    for (let i = 0; i <= occurrence; i++) {
      at = text.indexOf(marker, from);
      from = at + 1;
    }
  }
  if (at === -1) throw new Error(`marker ${marker} not found`);
  const offset = at + marker.length;
  const before = text.slice(0, offset);
  const lines = before.split('\n');
  return { line: lines.length - 1, character: lines[lines.length - 1].length };
}

async function startServer(settings: ClientSettings = DEFAULT_CLIENT_SETTINGS) {
  lastAppliedEdit = undefined;
  proc = spawn(process.execPath, [path.join(process.cwd(), 'dist/server.js'), '--stdio'], {
    stdio: ['pipe', 'pipe', 'pipe']
  });
  connection = createMessageConnection(
    new StreamMessageReader(proc.stdout!),
    new StreamMessageWriter(proc.stdin!)
  );
  connection.onRequest('client/registerCapability', () => null);
  connection.onRequest('workspace/applyEdit', (params: any) => {
    lastAppliedEdit = params.edit;
    return { applied: true };
  });
  connection.listen();
  const rootUri = pathToFileURL(root).href;
  await connection.sendRequest('initialize', {
    processId: null,
    rootUri,
    capabilities: { workspace: { workspaceFolders: true } },
    workspaceFolders: [{ uri: rootUri, name: 'fixture' }],
    initializationOptions: { settings }
  });
  await connection.sendNotification('initialized', {});
}

async function openAndComplete(file: string, marker: string, occurrence = -1) {
  const text = fs.readFileSync(file, 'utf8');
  const uri = pathToFileURL(file).href;
  await connection.sendNotification('textDocument/didOpen', {
    textDocument: { uri, languageId: 'ftl', version: 1, text }
  });
  const result: any = await connection.sendRequest('textDocument/completion', {
    textDocument: { uri },
    position: positionOf(text, marker, occurrence)
  });
  return result.items as any[];
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'fmfriend-lsp-'));
});

afterEach(async () => {
  try {
    await connection?.sendRequest('shutdown');
    await connection?.sendNotification('exit');
  } catch {
    // ignore
  }
  connection?.dispose();
  proc?.kill();
  fs.rmSync(root, { recursive: true, force: true });
});

describe('LSP server (stdio)', () => {
  it('returns Spring-aware completions with text edits and snippets', async () => {
    write('pom.xml', `<project><dependencies><dependency><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-freemarker</artifactId></dependency></dependencies></project>`);
    write('src/main/java/com/example/web/UsersController.java', `package com.example.web;
import com.example.model.User;
import java.util.List;
import org.springframework.stereotype.Controller;
import org.springframework.ui.Model;
import org.springframework.web.bind.annotation.GetMapping;
@Controller
public class UsersController {
  @GetMapping("/users")
  public String list(Model model) {
    List<User> users = service.findAll();
    model.addAttribute("users", users);
    return "users/list";
  }
}`);
    write('src/main/java/com/example/model/User.java', `package com.example.model;
public class User {
  private String name;
  public String getName() { return name; }
}`);
    const file = write('src/main/resources/templates/users/list.ftl',
      `<#import "../fragments/ui.ftl" as ui>
<#list users as user>
  \${user.}
  <@ui.
</#list>
<#if user.name??>
  \${user.na}
</#if>
<#if >`);
    write('src/main/resources/templates/fragments/ui.ftl', `<#macro button label><#nested></#macro>`);

    await startServer();

    const props = await openAndComplete(file, '${user.');
    expect(props.map(i => i.label)).toContain('name');
    const nameItem = props.find(i => i.label === 'name');
    expect(nameItem.kind).toBe(10); // Property
    expect(nameItem.textEdit.range).toBeDefined();

    const macro = await openAndComplete(file, '<@ui.');
    expect(macro.map(i => i.label)).toEqual(['button']);
    expect(macro[0].insertTextFormat).toBe(2); // Snippet
    expect(macro[0].textEdit.newText).toContain('</@ui.button>');

    const varItem = await openAndComplete(file, '${user.na');
    expect(varItem.map(i => i.label)).toContain('name');

    const args = await openAndComplete(file, '<#if ');
    expect(args.map(i => i.label)).toContain('users');
  });

  it('completes directives and import paths in square syntax via ftl header', async () => {
    write('src/main/resources/templates/fragments/ui.ftl', '[#ftl]\n[#macro button label]x[/#macro]\n[#function fmt v][=v][/#function]');
    const file = write('src/main/resources/templates/page.ftlh', `[#ftl]
[#import "fragments/ui.ftl" as ui]
[@ui.]
[#i]
\${ui.}`);
    await startServer();
    const macro = await openAndComplete(file, '[@ui.');
    expect(macro.map(i => i.label)).toEqual(['button']);
    expect(macro[0].textEdit.newText).toContain('/]');
    const directives = await openAndComplete(file, '[#i');
    expect(directives.map(i => i.label)).toContain('if');
    expect(directives.find(i => i.label === 'if').textEdit.newText).toContain('[/#if]');
    const fn = await openAndComplete(file, '${ui.');
    expect(fn.map(i => i.label)).toEqual(['fmt']);
  });

  it('applies updated settings sent via workspace/didChangeConfiguration', async () => {
    const file = write('src/main/resources/templates/page.ftl', '<h1>${}</h1>');
    await startServer();
    let items = await openAndComplete(file, '${');
    expect(items.map(i => i.label)).not.toContain('injectedByConfig');

    await connection.sendNotification('workspace/didChangeConfiguration', {
      settings: {
        freeMarkerFriend: {
          springEnabled: true,
          extraModelAttributes: [{ views: '**/*', name: 'injectedByConfig' }],
          additionalTemplateRoots: []
        }
      }
    });

    let found = false;
    for (let i = 0; i < 20 && !found; i++) {
      items = await openAndComplete(file, '${');
      found = items.some(item => item.label === 'injectedByConfig');
      if (!found) await new Promise(resolve => setTimeout(resolve, 100));
    }
    expect(found).toBe(true);
  });

  it('formats full documents and selected line ranges', async () => {
    const file = write('src/main/resources/templates/page.ftl',
      '<div>\n<#if x>\n<p>${x}</p>\n</#if>\n</div>\n');
    await startServer();
    const text = fs.readFileSync(file, 'utf8');
    const uri = pathToFileURL(file).href;
    await connection.sendNotification('textDocument/didOpen', {
      textDocument: { uri, languageId: 'ftl', version: 1, text }
    });

    const edits: any = await connection.sendRequest('textDocument/formatting', {
      textDocument: { uri },
      options: { tabSize: 2, insertSpaces: true }
    });
    expect(edits).toHaveLength(1);
    expect(edits[0].newText).toBe('<div>\n  <#if x>\n    <p>${x}</p>\n  </#if>\n</div>\n');

    const rangeEdits: any = await connection.sendRequest('textDocument/rangeFormatting', {
      textDocument: { uri },
      range: { start: { line: 2, character: 0 }, end: { line: 2, character: 12 } },
      options: { tabSize: 2, insertSpaces: true }
    });
    expect(rangeEdits).toHaveLength(1);
    expect(rangeEdits[0].range.start).toEqual({ line: 2, character: 0 });
    expect(rangeEdits[0].range.end).toEqual({ line: 3, character: 0 });
    expect(rangeEdits[0].newText).toBe('    <p>${x}</p>\n');
  });

  it('offers and applies the Extract macro code action', async () => {
    const file = write('src/main/resources/templates/action.ftl', '<div>\n  <p>Hello</p>\n</div>\n');
    await startServer();
    const text = fs.readFileSync(file, 'utf8');
    const uri = pathToFileURL(file).href;
    await connection.sendNotification('textDocument/didOpen', {
      textDocument: { uri, languageId: 'ftl', version: 1, text }
    });

    const snippet = '  <p>Hello</p>';
    const snippetStart = text.indexOf(snippet);
    const startPos = positionOf(text.slice(0, snippetStart) + 'X', 'X');
    const endPos = positionOf(text.slice(0, snippetStart + snippet.length) + 'X', 'X');
    const range = { start: startPos, end: endPos };
    const actions: any = await connection.sendRequest('textDocument/codeAction', {
      textDocument: { uri },
      range,
      context: { diagnostics: [] }
    });
    expect(actions).toHaveLength(1);
    expect(actions[0].title).toBe('Extract macro');
    expect(actions[0].kind).toBe('refactor.extract');
    expect(actions[0].command.command).toBe('freeMarkerFriend.extractMacro');

    const result: any = await connection.sendRequest('workspace/executeCommand', {
      command: 'freeMarkerFriend.applyExtractMacro',
      arguments: [{ uri, range, name: 'hello', tabSize: 2, insertSpaces: true }]
    });
    expect(result).toEqual({ ok: true });
    expect(lastAppliedEdit).toBeDefined();
    const edits = lastAppliedEdit.changes[uri] as any[];
    expect(edits).toHaveLength(2);
    expect(edits.some(edit => edit.newText === '<#macro hello>\n  <p>Hello</p>\n</#macro>\n\n')).toBe(true);
    expect(edits.some(edit => edit.newText === '  <@hello/>')).toBe(true);

    const invalid: any = await connection.sendRequest('workspace/executeCommand', {
      command: 'freeMarkerFriend.applyExtractMacro',
      arguments: [{ uri, range, name: 'bad name', tabSize: 2, insertSpaces: true }]
    });
    expect(invalid.ok).toBe(false);
  });

  it('returns import code lenses in template files', async () => {
    write('pom.xml', `<project><dependencies><dependency><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-freemarker</artifactId></dependency></dependencies></project>`);
    write('src/main/resources/templates/fragments/ui.ftl', '<#macro badge/>');
    const page = write('src/main/resources/templates/page.ftl', [
      '<#import "fragments/ui.ftl" as ui>',
      '<#import "fragments/missing.ftl" as missing>',
      '<@ui.badge/>'
    ].join('\n'));
    await startServer();
    const text = fs.readFileSync(page, 'utf8');
    const uri = pathToFileURL(page).href;
    await connection.sendNotification('textDocument/didOpen', {
      textDocument: { uri, languageId: 'ftl', version: 1, text }
    });
    const lenses: any = await connection.sendRequest('textDocument/codeLens', {
      textDocument: { uri }
    });
    expect(lenses).toHaveLength(2);
    const existing = lenses.find((lens: any) => lens.command.title.includes('fragments/ui.ftl'));
    expect(existing.command.title).toBe('Open template: fragments/ui.ftl');
    expect(existing.command.command).toBe('freeMarkerFriend.openTemplate');
    expect(existing.command.arguments).toEqual([
      path.join(root, 'src/main/resources/templates/fragments/ui.ftl')
    ]);
    expect(text.split('\n')[existing.range.start.line]).toBe('<#import "fragments/ui.ftl" as ui>');

    const missing = lenses.find((lens: any) => lens.command.title.includes('fragments/missing.ftl'));
    expect(missing.command.title).toBe('Create template: fragments/missing.ftl');
    expect(missing.command.command).toBe('freeMarkerFriend.createView');
    expect(missing.command.arguments).toEqual([
      path.join(root, 'src/main/resources/templates/fragments/missing.ftl')
    ]);
  });

  it('returns controller route code lenses for anchor hrefs', async () => {
    write('pom.xml', `<project><dependencies><dependency><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-freemarker</artifactId></dependency></dependencies></project>`);
    const controller = write('src/main/java/com/example/web/ProductController.java', `package com.example.web;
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
}`);
    const page = write('src/main/resources/templates/page.ftl', [
      '<a href="/products">Products</a>',
      '<a href="/products/item/42">Detail</a>',
      '<a href="/products/save">Save</a>',
      '<a href="https://example.com/products">External</a>'
    ].join('\n'));
    await startServer();
    const text = fs.readFileSync(page, 'utf8');
    const uri = pathToFileURL(page).href;
    await connection.sendNotification('textDocument/didOpen', {
      textDocument: { uri, languageId: 'ftl', version: 1, text }
    });
    const lenses: any = await connection.sendRequest('textDocument/codeLens', {
      textDocument: { uri }
    });
    expect(lenses).toHaveLength(2);

    const listLens = lenses.find((lens: any) => lens.command.title === 'Open controller: ProductController#list');
    expect(listLens.command.command).toBe('freeMarkerFriend.openController');
    expect(listLens.command.arguments[0]).toBe(controller);
    const controllerLines = fs.readFileSync(controller, 'utf8').split('\n');
    expect(controllerLines[listLens.command.arguments[1]]).toContain('list(');
    expect(controllerLines[listLens.command.arguments[1]].slice(listLens.command.arguments[2])).toMatch(/^list/);
    expect(text.split('\n')[listLens.range.start.line]).toBe('<a href="/products">Products</a>');

    const showLens = lenses.find((lens: any) => lens.command.title === 'Open controller: ProductController#show');
    expect(showLens).toBeDefined();
    expect(controllerLines[showLens.command.arguments[1]]).toContain('show(');
    expect(text.split('\n')[showLens.range.start.line]).toBe('<a href="/products/item/42">Detail</a>');
  });

  it('returns controller view code lenses on return lines', async () => {
    write('pom.xml', `<project><dependencies><dependency><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-freemarker</artifactId></dependency></dependencies></project>`);
    const controller = write('src/main/java/com/example/web/UsersController.java', `package com.example.web;
import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.GetMapping;
@Controller
public class UsersController {
  @GetMapping("/users")
  public String list() {
    return "users/list";
  }

  @GetMapping("/reports")
  public String reports() {
    return "reports/index";
  }
}`);
    write('src/main/resources/templates/users/list.ftl', '<h1>Users</h1>');
    await startServer();

    const text = fs.readFileSync(controller, 'utf8');
    const uri = pathToFileURL(controller).href;
    await connection.sendNotification('textDocument/didOpen', {
      textDocument: { uri, languageId: 'java', version: 1, text }
    });
    const lenses: any = await connection.sendRequest('textDocument/codeLens', {
      textDocument: { uri }
    });

    expect(lenses).toHaveLength(2);
    const existing = lenses.find((lens: any) => lens.command.title.includes('users/list'));
    expect(existing.command.title).toBe('Open view: users/list.ftl');
    expect(existing.command.command).toBe('freeMarkerFriend.openTemplate');
    expect(existing.command.arguments).toEqual([
      path.join(root, 'src/main/resources/templates/users/list.ftl')
    ]);
    expect(text.split('\n')[existing.range.start.line].trim()).toBe('return "users/list";');

    const missing = lenses.find((lens: any) => lens.command.title.includes('reports/index'));
    expect(missing.command.title).toBe('Create view: reports/index.ftl');
    expect(missing.command.command).toBe('freeMarkerFriend.createView');
    expect(missing.command.arguments).toEqual([
      path.join(root, 'src/main/resources/templates/reports/index.ftl')
    ]);
    expect(text.split('\n')[missing.range.start.line].trim()).toBe('return "reports/index";');
  });

  it('returns definition links for macros, aliases and import paths', async () => {
    write('src/main/resources/templates/components/components.ftl',
      `<#macro form action title>\n  <#nested>\n</#macro>\n<#macro formField fieldName>\n  <input>\n</#macro>`);
    const layout = write('src/main/resources/templates/layout/signup.ftl', `<#macro application title>\n  <#nested>\n</#macro>`);
    const page = write('src/main/resources/templates/company/signup.ftl',
      `<#import "../layout/signup.ftl" as layout>\n<#import "../components/components.ftl" as components>\n<@components.form action="company" title="X">\n  <@components.formField fieldName="taxId"/>\n</@components.form>`);
    await startServer();

    const text = fs.readFileSync(page, 'utf8');
    const uri = pathToFileURL(page).href;
    const componentsUri = pathToFileURL(path.join(root, 'src/main/resources/templates/components/components.ftl')).href;
    await connection.sendNotification('textDocument/didOpen', {
      textDocument: { uri, languageId: 'ftl', version: 1, text }
    });

    const requestDefinition = async (marker: string, occurrence = -1) =>
      connection.sendRequest<any>('textDocument/definition', {
        textDocument: { uri },
        position: positionOf(text, marker, occurrence)
      });

    const macro: any = await requestDefinition('<@components.form', 0);
    expect(Array.isArray(macro)).toBe(true);
    expect(macro).toHaveLength(1);
    expect(macro[0].targetUri).toBe(componentsUri);
    const componentsText = fs.readFileSync(path.join(root, 'src/main/resources/templates/components/components.ftl'), 'utf8');
    const targetLine = componentsText.split('\n')[macro[0].targetSelectionRange.start.line];
    expect(targetLine.slice(macro[0].targetSelectionRange.start.character, macro[0].targetSelectionRange.end.character)).toBe('form');
    expect(macro[0].originSelectionRange).toBeDefined();

    const field: any = await requestDefinition('<@components.formField');
    expect(field[0].targetUri).toBe(componentsUri);
    const fieldLine = componentsText.split('\n')[field[0].targetSelectionRange.start.line];
    expect(fieldLine.slice(field[0].targetSelectionRange.start.character, field[0].targetSelectionRange.end.character)).toBe('formField');

    const closing: any = await requestDefinition('</@components.form');
    expect(closing[0].targetUri).toBe(componentsUri);

    // Named argument: fieldName -> macro parameter.
    const namedArg: any = await requestDefinition('<@components.formField fieldName', 0);
    expect(namedArg).toHaveLength(1);
    expect(namedArg[0].targetUri).toBe(componentsUri);
    const paramLine = componentsText.split('\n')[namedArg[0].targetSelectionRange.start.line];
    expect(paramLine.slice(namedArg[0].targetSelectionRange.start.character, namedArg[0].targetSelectionRange.end.character)).toBe('fieldName');

    // Alias points to the #import directive in the current file.
    const alias: any = await requestDefinition('<@components', 0);
    expect(alias[0].targetUri).toBe(uri);
    const aliasLine = text.split('\n')[alias[0].targetSelectionRange.start.line];
    expect(aliasLine.slice(alias[0].targetSelectionRange.start.character, alias[0].targetSelectionRange.end.character)).toBe('components');

    // Import path opens the imported template.
    const imported: any = await requestDefinition('../layout/signup.ftl');
    expect(imported[0].targetUri).toBe(pathToFileURL(layout).href);

    // Source template open with an unsaved edit: the position must reflect the editor.
    const componentsPath = path.join(root, 'src/main/resources/templates/components/components.ftl');
    const edited = `<#-- comment inserted without saving -->\n${componentsText}`;
    await connection.sendNotification('textDocument/didOpen', {
      textDocument: { uri: componentsUri, languageId: 'ftl', version: 1, text: edited }
    });
    const shifted: any = await requestDefinition('<@components.form', 0);
    expect(shifted[0].targetSelectionRange.start.line).toBe(1);
  });
});

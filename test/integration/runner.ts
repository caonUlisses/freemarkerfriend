import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function positionAt(text: string, offset: number): vscode.Position {
  const before = text.slice(0, offset);
  const lines = before.split('\n');
  return new vscode.Position(lines.length - 1, lines[lines.length - 1].length);
}

async function completionLabels(uri: vscode.Uri, text: string, marker: string): Promise<string[]> {
  const at = text.indexOf(marker);
  assert.notStrictEqual(at, -1, `marker not found: ${marker}`);
  const position = positionAt(text, at + marker.length);
  for (let attempt = 0; attempt < 40; attempt++) {
    const result = await vscode.commands.executeCommand<any>(
      'vscode.executeCompletionItemProvider', uri, position
    );
    const items: any[] = result?.items ?? [];
    const labels = items.map(item => typeof item.label === 'string' ? item.label : item.label?.label);
    if (labels.length) return labels;
    await sleep(250);
  }
  return [];
}


async function definitionAt(uri: vscode.Uri, text: string, marker: string): Promise<any[]> {
  const at = text.indexOf(marker);
  assert.notStrictEqual(at, -1, `marker not found: ${marker}`);
  const position = positionAt(text, at + marker.length);
  for (let attempt = 0; attempt < 40; attempt++) {
    const result = await vscode.commands.executeCommand<any[]>(
      'vscode.executeDefinitionProvider', uri, position
    );
    if (result?.length) return result;
    await sleep(250);
  }
  return [];
}

async function codeLensesFor(uri: vscode.Uri, titlePart: string): Promise<vscode.CodeLens[]> {
  for (let attempt = 0; attempt < 40; attempt++) {
    const result = await vscode.commands.executeCommand<vscode.CodeLens[]>(
      'vscode.executeCodeLensProvider', uri
    ) ?? [];
    const matches = result.filter(lens => lens.command?.title?.includes(titlePart));
    if (matches.length) return matches;
    await sleep(250);
  }
  return [];
}

function linkTarget(item: any): { filePath: string; line: number; lineText: string } {
  const targetUri: vscode.Uri = item.targetUri ?? item.uri;
  const range: vscode.Range = item.targetSelectionRange ?? item.range;
  const targetText = fs.readFileSync(targetUri.fsPath, 'utf8');
  return {
    filePath: targetUri.fsPath,
    line: range.start.line,
    lineText: targetText.split('\n')[range.start.line] ?? ''
  };
}

export async function run(): Promise<void> {
  const extension = vscode.extensions.getExtension('caonUlisses.freemarker-friend');
  console.log('FRIEND: extension found');
  assert.ok(extension, 'FreeMarkerFriend extension not found');
  await extension.activate();
  assert.ok(extension.isActive, 'extension did not activate');
  console.log('FRIEND: extension active');

  const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  assert.ok(root, 'fixture workspace not open');
  const listPath = path.join(root, 'src/main/resources/templates/users/list.ftl');
  const text = fs.readFileSync(listPath, 'utf8');
  const doc = await vscode.workspace.openTextDocument(listPath);
  assert.strictEqual(doc.languageId, 'ftl', '.ftl file must be associated with the ftl language');
  await vscode.window.showTextDocument(doc);

  const props = await completionLabels(doc.uri, text, '${user.');
  assert.ok(props.includes('name'), `property completion should contain name; received: ${props.slice(0, 10)}`);
  assert.ok(props.includes('address'), 'property completion should contain address');
  console.log('FRIEND: property completion ok', props.slice(0, 6).join(','));

  const variables = await completionLabels(doc.uri, text, '${');
  assert.ok(variables.includes('siteName'), `completion should contain siteName; received: ${variables.slice(0, 10)}`);
  console.log('FRIEND: spring attr completion ok', variables.slice(0, 8).join(','));

  const macros = await completionLabels(doc.uri, text, '<@ui.');
  assert.ok(macros.includes('card') && macros.includes('badge'), `completion should contain card and badge; received: ${macros.slice(0, 10)}`);
  console.log('FRIEND: macro namespace completion ok', macros.slice(0, 6).join(','));

  // Go to definition: <@ui.card ...> -> <#macro card> in fragments/ui.ftl.
  const uiPath = path.join(root, 'src/main/resources/templates/fragments/ui.ftl');
  const cardDefs = await definitionAt(doc.uri, text, '<@ui.card');
  assert.ok(cardDefs.length > 0, 'go to definition for <@ui.card> returned no target');
  const cardTarget = linkTarget(cardDefs[0]);
  assert.strictEqual(cardTarget.filePath, uiPath, `target should be ui.ftl; received: ${cardTarget.filePath}`);
  assert.ok(cardTarget.lineText.includes('<#macro card'), `target should be the card macro; line: ${cardTarget.lineText}`);
  console.log('FRIEND: macro go-to-definition ok', `${path.basename(cardTarget.filePath)}:${cardTarget.line}`);

  // Named argument: kind="muted" -> kind parameter of the badge macro.
  const argDefs = await definitionAt(doc.uri, text, '<@ui.badge text=user.email kind');
  assert.ok(argDefs.length > 0, 'go to definition for the named argument returned no target');
  const argTarget = linkTarget(argDefs[0]);
  assert.strictEqual(argTarget.filePath, uiPath, 'argument target should be ui.ftl');
  assert.ok(argTarget.lineText.includes('<#macro badge'), `argument target should be the badge macro; line: ${argTarget.lineText}`);
  console.log('FRIEND: named argument go-to-definition ok', `${path.basename(argTarget.filePath)}:${argTarget.line}`);

  // Imported function in an expression: ${ui.initials(user.name)} -> <#function initials>.
  const fnDefs = await definitionAt(doc.uri, text, '${ui.initials');
  assert.ok(fnDefs.length > 0, 'go to definition for the function returned no target');
  const fnTarget = linkTarget(fnDefs[0]);
  assert.strictEqual(fnTarget.filePath, uiPath, 'function target should be ui.ftl');
  assert.ok(fnTarget.lineText.includes('<#function initials'), `target should be the initials function; line: ${fnTarget.lineText}`);
  console.log('FRIEND: function go-to-definition ok', `${path.basename(fnTarget.filePath)}:${fnTarget.line}`);

  // Import path -> imported file.
  const importDefs = await definitionAt(doc.uri, text, '../fragments/ui.ftl');
  assert.ok(importDefs.length > 0, 'go to definition for the import path returned no target');
  assert.strictEqual(linkTarget(importDefs[0]).filePath, uiPath, 'import should open fragments/ui.ftl');
  console.log('FRIEND: import path go-to-definition ok');

  // Square-bracket syntax in the square.ftlh fixture.
  const squarePath = path.join(root, 'src/main/resources/templates/square.ftlh');
  const squareText = fs.readFileSync(squarePath, 'utf8');
  const squareDoc = await vscode.workspace.openTextDocument(squarePath);
  await vscode.window.showTextDocument(squareDoc);
  const squareMacros = await completionLabels(squareDoc.uri, squareText, '[@ui.');
  assert.ok(squareMacros.includes('badge') && squareMacros.includes('card'), `square completion should contain badge and card; received: ${squareMacros.slice(0, 10)}`);
  console.log('FRIEND: square syntax completion ok', squareMacros.slice(0, 6).join(','));

  const squareDefs = await definitionAt(squareDoc.uri, squareText, '[@ui.badge');
  assert.ok(squareDefs.length > 0, 'go to definition in square syntax returned no target');
  const squareTarget = linkTarget(squareDefs[0]);
  assert.strictEqual(squareTarget.filePath, uiPath, 'square target should be ui.ftl');
  assert.ok(squareTarget.lineText.includes('<#macro badge'), `square target should be the badge macro; line: ${squareTarget.lineText}`);
  console.log('FRIEND: square syntax go-to-definition ok', `${path.basename(squareTarget.filePath)}:${squareTarget.line}`);

  // Controller CodeLens: open an existing view on the return line.
  const usersControllerPath = path.join(root, 'src/main/java/com/example/demo/web/UsersController.java');
  const usersController = await vscode.workspace.openTextDocument(usersControllerPath);
  await vscode.window.showTextDocument(usersController);
  const openViewLens = (await codeLensesFor(usersController.uri, 'Open view: users/list.ftl'))
    .find(lens => lens.command?.command === 'freeMarkerFriend.openTemplate');
  assert.ok(openViewLens?.command, 'open-view CodeLens not found for users/list');
  const openLensLine = usersController.getText().split('\n')[openViewLens!.range.start.line];
  assert.ok(openLensLine.includes('return "users/list"'), `CodeLens should be on the return line; line: ${openLensLine}`);
  await vscode.commands.executeCommand(
    openViewLens!.command.command,
    ...(openViewLens!.command.arguments ?? [])
  );
  await sleep(300);
  assert.strictEqual(vscode.window.activeTextEditor?.document.uri.fsPath, listPath, 'open view should activate the template editor');
  console.log('FRIEND: controller open-view code lens ok');

  // Controller CodeLens: create a missing view and clean it up afterwards.
  const formControllerPath = path.join(root, 'src/main/java/com/example/demo/web/FormController.java');
  const formController = await vscode.workspace.openTextDocument(formControllerPath);
  await vscode.window.showTextDocument(formController);
  const createViewLens = (await codeLensesFor(formController.uri, 'Create view: reports/index.ftl'))
    .find(lens => lens.command?.command === 'freeMarkerFriend.createView');
  assert.ok(createViewLens?.command, 'create-view CodeLens not found for reports/index');
  const reportsPath = path.join(root, 'src/main/resources/templates/reports/index.ftl');
  try {
    await vscode.commands.executeCommand(
      createViewLens!.command.command,
      ...(createViewLens!.command.arguments ?? [])
    );
    await sleep(500);
    assert.ok(fs.existsSync(reportsPath), 'create view should create the template file');
    assert.strictEqual(vscode.window.activeTextEditor?.document.uri.fsPath, reportsPath, 'create view should open the new template');
    console.log('FRIEND: controller create-view code lens ok');
  } finally {
    fs.rmSync(path.dirname(reportsPath), { recursive: true, force: true });
  }

  // Formatting: whole document and selected line range.
  const formatPath = path.join(root, 'src/main/resources/templates/format-check.ftl');
  const rangeFormatPath = path.join(root, 'src/main/resources/templates/format-range-check.ftl');
  try {
    fs.writeFileSync(formatPath, '<div>\n<#if user.active>\n<p>${user.name}</p>\n</#if>\n</div>\n', 'utf8');
    const formatDoc = await vscode.workspace.openTextDocument(formatPath);
    await vscode.window.showTextDocument(formatDoc);
    await sleep(300);
    const editorTabSize = vscode.window.activeTextEditor?.options.tabSize;
    const unit = ' '.repeat(typeof editorTabSize === 'number' ? editorTabSize : 4);
    const expectedFormatted = `<div>\n${unit}<#if user.active>\n${unit}${unit}<p>\${user.name}</p>\n${unit}</#if>\n</div>\n`;
    for (let attempt = 0; attempt < 40 && formatDoc.getText() !== expectedFormatted; attempt++) {
      await vscode.commands.executeCommand('editor.action.formatDocument');
      await sleep(250);
    }
    assert.strictEqual(
      formatDoc.getText(),
      expectedFormatted,
      `unexpected formatted document: ${JSON.stringify(formatDoc.getText())}`
    );
    console.log('FRIEND: format document ok');

    fs.writeFileSync(rangeFormatPath, '<div>\n<#if x>\n<p>a</p>\n</#if>\n</div>\n', 'utf8');
    const rangeDoc = await vscode.workspace.openTextDocument(rangeFormatPath);
    await vscode.window.showTextDocument(rangeDoc);
    let rangeEdits: vscode.TextEdit[] = [];
    for (let attempt = 0; attempt < 20 && !rangeEdits.length; attempt++) {
      rangeEdits = await vscode.commands.executeCommand<vscode.TextEdit[]>(
        'vscode.executeFormatRangeProvider',
        rangeDoc.uri,
        new vscode.Range(2, 0, 2, 12),
        { tabSize: 2, insertSpaces: true }
      ) ?? [];
      if (!rangeEdits.length) await sleep(200);
    }
    assert.ok(rangeEdits.length > 0, 'range formatting returned no edits');
    const workspaceEdit = new vscode.WorkspaceEdit();
    for (const item of rangeEdits) workspaceEdit.replace(rangeDoc.uri, item.range, item.newText);
    await vscode.workspace.applyEdit(workspaceEdit);
    assert.strictEqual(
      rangeDoc.getText(),
      '<div>\n<#if x>\n    <p>a</p>\n</#if>\n</div>\n',
      `unexpected range formatting result: ${JSON.stringify(rangeDoc.getText())}`
    );
    console.log('FRIEND: format range ok');
  } finally {
    fs.rmSync(formatPath, { force: true });
    fs.rmSync(rangeFormatPath, { force: true });
  }

  // Extract macro code action and command.
  const extractPath = path.join(root, 'src/main/resources/templates/extract-check.ftl');
  try {
    const original = [
      '<#ftl>',
      '<#import "fragments/ui.ftl" as ui>',
      '<div>',
      '<#list users as user>',
      '  <li>${user.name}</li>',
      '</#list>',
      '</div>',
      ''
    ].join('\n');
    fs.writeFileSync(extractPath, original, 'utf8');
    const extractDoc = await vscode.workspace.openTextDocument(extractPath);
    await vscode.window.showTextDocument(extractDoc);
    const snippet = '  <li>${user.name}</li>';
    const snippetStart = original.indexOf(snippet);
    const range = new vscode.Range(
      positionAt(original, snippetStart),
      positionAt(original, snippetStart + snippet.length)
    );
    let extractAction: any;
    for (let attempt = 0; attempt < 40 && !extractAction; attempt++) {
      const actions = await vscode.commands.executeCommand<any[]>(
        'vscode.executeCodeActionProvider', extractDoc.uri, range
      ) ?? [];
      extractAction = actions.find(action => action.title === 'Extract macro');
      if (!extractAction) await sleep(250);
    }
    assert.ok(extractAction, 'Extract macro code action not found');
    const editorTabSize = vscode.window.activeTextEditor?.options.tabSize;
    const unit = ' '.repeat(typeof editorTabSize === 'number' ? editorTabSize : 4);
    const expectedExtract = [
      '<#ftl>',
      '<#import "fragments/ui.ftl" as ui>',
      '',
      '<#macro userRow user>',
      `${unit}<li>\${user.name}</li>`,
      '</#macro>',
      '',
      '<div>',
      '<#list users as user>',
      '  <@userRow user=user/>',
      '</#list>',
      '</div>',
      ''
    ].join('\n');
    await vscode.commands.executeCommand(
      'freeMarkerFriend.extractMacro',
      extractDoc.uri.toString(),
      range,
      'userRow'
    );
    for (let attempt = 0; attempt < 40 && extractDoc.getText() !== expectedExtract; attempt++) {
      await sleep(250);
    }
    assert.strictEqual(
      extractDoc.getText(),
      expectedExtract,
      `unexpected extract macro result: ${JSON.stringify(extractDoc.getText())}`
    );
    console.log('FRIEND: extract macro code action ok');
  } finally {
    fs.rmSync(extractPath, { force: true });
  }

  // Import CodeLens: open an existing template and create a missing one.
  const importCheckPath = path.join(root, 'src/main/resources/templates/import-check.ftl');
  const missingImportPath = path.join(root, 'src/main/resources/templates/fragments/missing-import-check.ftl');
  try {
    const importContent = [
      '<#import "fragments/ui.ftl" as ui>',
      '<#import "fragments/missing-import-check.ftl" as missing>',
      '<@ui.badge text="x" kind="muted"/>',
      ''
    ].join('\n');
    fs.writeFileSync(importCheckPath, importContent, 'utf8');
    const importDoc = await vscode.workspace.openTextDocument(importCheckPath);
    await vscode.window.showTextDocument(importDoc);
    const openImportLens = (await codeLensesFor(importDoc.uri, 'Open template: fragments/ui.ftl'))
      .find(lens => lens.command?.command === 'freeMarkerFriend.openTemplate');
    assert.ok(openImportLens?.command, 'open-template CodeLens not found for fragments/ui.ftl');
    const openImportLine = importDoc.getText().split('\n')[openImportLens!.range.start.line];
    assert.ok(openImportLine.includes('<#import "fragments/ui.ftl"'), `import lens should be on import line; line: ${openImportLine}`);
    await vscode.commands.executeCommand(
      openImportLens!.command.command,
      ...(openImportLens!.command.arguments ?? [])
    );
    await sleep(300);
    assert.strictEqual(vscode.window.activeTextEditor?.document.uri.fsPath, uiPath, 'open import should activate the imported template');
    console.log('FRIEND: import open-template code lens ok');

    await vscode.window.showTextDocument(importDoc);
    const createImportLens = (await codeLensesFor(importDoc.uri, 'Create template: fragments/missing-import-check.ftl'))
      .find(lens => lens.command?.command === 'freeMarkerFriend.createView');
    assert.ok(createImportLens?.command, 'create-template CodeLens not found for fragments/missing-import-check.ftl');
    await vscode.commands.executeCommand(
      createImportLens!.command.command,
      ...(createImportLens!.command.arguments ?? [])
    );
    await sleep(500);
    assert.ok(fs.existsSync(missingImportPath), 'create import should create the template file');
    assert.strictEqual(vscode.window.activeTextEditor?.document.uri.fsPath, missingImportPath, 'create import should open the new template');
    console.log('FRIEND: import create-template code lens ok');
  } finally {
    fs.rmSync(importCheckPath, { force: true });
    fs.rmSync(missingImportPath, { force: true });
  }

  // Spring MVC route completion in anchor href attributes.
  const routeCheckPath = path.join(root, 'src/main/resources/templates/route-check.ftl');
  try {
    const content = '<a href=""></a>\n';
    fs.writeFileSync(routeCheckPath, content, 'utf8');
    const routeDoc = await vscode.workspace.openTextDocument(routeCheckPath);
    await vscode.window.showTextDocument(routeDoc);
    const routeLabels = await completionLabels(routeDoc.uri, content, 'href="');
    assert.ok(
      routeLabels.includes('/users') &&
        routeLabels.includes('/reports') &&
        routeLabels.includes('/api/status'),
      `route completion should contain /users, /reports and /api/status; received: ${routeLabels.slice(0, 12)}`
    );
    assert.ok(
      !routeLabels.includes('/api/items'),
      `route completion should exclude POST-only /api/items; received: ${routeLabels.slice(0, 12)}`
    );
    console.log('FRIEND: spring route completion ok', routeLabels.slice(0, 6).join(','));
  } finally {
    fs.rmSync(routeCheckPath, { force: true });
  }

  // Route controller CodeLens: open the matching controller method.
  const routeLinkPath = path.join(root, 'src/main/resources/templates/route-link-check.ftl');
  const usersControllerFile = path.join(root, 'src/main/java/com/example/demo/web/UsersController.java');
  const apiControllerFile = path.join(root, 'src/main/java/com/example/demo/web/ApiController.java');
  try {
    const content = [
      '<a href="/users">Users</a>',
      '<a href="/api/status">Status</a>',
      '<a href="/api/items">Create</a>',
      ''
    ].join('\n');
    fs.writeFileSync(routeLinkPath, content, 'utf8');
    const routeDoc = await vscode.workspace.openTextDocument(routeLinkPath);
    await vscode.window.showTextDocument(routeDoc);
    const usersLens = (await codeLensesFor(routeDoc.uri, 'Open controller: UsersController#list'))
      .find(lens => lens.command?.command === 'freeMarkerFriend.openController');
    assert.ok(usersLens?.command, 'controller route CodeLens not found for /users');
    const usersLine = routeDoc.getText().split('\n')[usersLens!.range.start.line];
    assert.ok(usersLine.includes('<a href="/users">'), `route lens should be on the anchor line; line: ${usersLine}`);
    await vscode.commands.executeCommand(
      usersLens!.command.command,
      ...(usersLens!.command.arguments ?? [])
    );
    await sleep(300);
    const usersEditor = vscode.window.activeTextEditor;
    assert.strictEqual(usersEditor?.document.uri.fsPath, usersControllerFile, 'route lens should open UsersController.java');
    const usersCursorLine = usersEditor!.selection.active.line;
    assert.ok(
      usersEditor!.document.getText().split('\n')[usersCursorLine].includes('list('),
      'route lens should place the cursor on the list method'
    );
    console.log('FRIEND: route controller code lens ok');

    await vscode.window.showTextDocument(routeDoc);
    const apiLens = (await codeLensesFor(routeDoc.uri, 'Open controller: ApiController#status'))
      .find(lens => lens.command?.command === 'freeMarkerFriend.openController');
    assert.ok(apiLens?.command, 'controller route CodeLens not found for /api/status');
    await vscode.commands.executeCommand(
      apiLens!.command.command,
      ...(apiLens!.command.arguments ?? [])
    );
    await sleep(300);
    const apiEditor = vscode.window.activeTextEditor;
    assert.strictEqual(apiEditor?.document.uri.fsPath, apiControllerFile, 'route lens should open ApiController.java');
    const apiCursorLine = apiEditor!.selection.active.line;
    assert.ok(
      apiEditor!.document.getText().split('\n')[apiCursorLine].includes('status('),
      'route lens should place the cursor on the status method'
    );
    console.log('FRIEND: rest controller route code lens ok');
  } finally {
    fs.rmSync(routeLinkPath, { force: true });
  }

  // CSS class completion from stylesheet links (including the layout styles macro).
  const cssCheckPath = path.join(root, 'src/main/resources/templates/css-check.ftl');
  try {
    const content = [
      '<#import "layout.ftl" as layout>',
      '<@layout.styles/>',
      '<div class="btn btn-"></div>',
      ''
    ].join('\n');
    fs.writeFileSync(cssCheckPath, content, 'utf8');
    const cssDoc = await vscode.workspace.openTextDocument(cssCheckPath);
    await vscode.window.showTextDocument(cssDoc);
    const cssLabels = await completionLabels(cssDoc.uri, content, 'class="btn btn-');
    assert.ok(
      cssLabels.includes('btn-primary') && cssLabels.includes('btn-danger') && cssLabels.includes('btn-outline'),
      `CSS completion should contain btn-primary, btn-danger and imported btn-outline; received: ${cssLabels.slice(0, 10)}`
    );
    console.log('FRIEND: css class completion ok', cssLabels.slice(0, 6).join(','));
  } finally {
    fs.rmSync(cssCheckPath, { force: true });
  }

  // Emmet: the configuration default must map ftl to html.
  const emmet = vscode.workspace.getConfiguration('emmet').get<Record<string, string>>('includeLanguages') ?? {};
  assert.strictEqual(emmet.ftl, 'html', `emmet.includeLanguages.ftl should be html; received: ${JSON.stringify(emmet)}`);
  console.log('FRIEND: emmet default mapping ok');

  // Emmet expansion in an FTL document.
  const scratch = await vscode.workspace.openTextDocument({ language: 'ftl', content: 'ul>li.item*2' });
  const editor = await vscode.window.showTextDocument(scratch);
  const fullRange = new vscode.Range(scratch.positionAt(0), scratch.positionAt(scratch.getText().length));
  await editor.edit(builder => builder.replace(fullRange, 'ul>li.item*2'));
  const last = scratch.positionAt(scratch.getText().length);
  editor.selection = new vscode.Selection(last, last);
  await vscode.commands.executeCommand('emmet.expandAbbreviation');
  await sleep(200);
  const expanded = editor.document.getText();
  assert.ok(expanded.includes('<ul>') && expanded.includes('<li class="item">'), `Emmet did not expand the abbreviation; text: ${expanded}`);
  console.log('FRIEND: emmet expansion ok');
}

void vscode;

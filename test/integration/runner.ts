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
  assert.notStrictEqual(at, -1, `marker não encontrado: ${marker}`);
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
  assert.notStrictEqual(at, -1, `marcador não encontrado: ${marker}`);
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
  console.log('FTLPLUS: extension found');
  assert.ok(extension, 'extensão FreeMarkerFriend não encontrada');
  await extension.activate();
  assert.ok(extension.isActive, 'extensão não ativou');
  console.log('FTLPLUS: extension active');

  const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  assert.ok(root, 'workspace de fixture não aberto');
  const listPath = path.join(root, 'src/main/resources/templates/users/list.ftl');
  const text = fs.readFileSync(listPath, 'utf8');
  const doc = await vscode.workspace.openTextDocument(listPath);
  assert.strictEqual(doc.languageId, 'ftl', 'arquivo .ftl deve ser associado à linguagem ftl');
  await vscode.window.showTextDocument(doc);

  const props = await completionLabels(doc.uri, text, '${user.');
  assert.ok(props.includes('name'), `completion de propriedade deveria conter name; recebido: ${props.slice(0, 10)}`);
  assert.ok(props.includes('address'), 'completion de propriedade deveria conter address');
  console.log('FTLPLUS: property completion ok', props.slice(0, 6).join(','));

  const variables = await completionLabels(doc.uri, text, '${');
  assert.ok(variables.includes('siteName'), `completion deveria conter siteName; recebido: ${variables.slice(0, 10)}`);
  console.log('FTLPLUS: spring attr completion ok', variables.slice(0, 8).join(','));

  const macros = await completionLabels(doc.uri, text, '<@ui.');
  assert.ok(macros.includes('card') && macros.includes('badge'), `completion deveria conter card e badge; recebido: ${macros.slice(0, 10)}`);
  console.log('FTLPLUS: macro namespace completion ok', macros.slice(0, 6).join(','));

  // Go to definition: <@ui.card ...> -> <#macro card> em fragments/ui.ftl.
  const uiPath = path.join(root, 'src/main/resources/templates/fragments/ui.ftl');
  const cardDefs = await definitionAt(doc.uri, text, '<@ui.card');
  assert.ok(cardDefs.length > 0, 'go to definition de <@ui.card> não retornou destino');
  const cardTarget = linkTarget(cardDefs[0]);
  assert.strictEqual(cardTarget.filePath, uiPath, `destino deveria ser ui.ftl; recebido: ${cardTarget.filePath}`);
  assert.ok(cardTarget.lineText.includes('<#macro card'), `destino deveria ser a macro card; linha: ${cardTarget.lineText}`);
  console.log('FTLPLUS: macro go-to-definition ok', `${path.basename(cardTarget.filePath)}:${cardTarget.line}`);

  // Argumento nomeado: kind="muted" -> parâmetro kind da macro badge.
  const argDefs = await definitionAt(doc.uri, text, '<@ui.badge text=user.email kind');
  assert.ok(argDefs.length > 0, 'go to definition do argumento nomeado não retornou destino');
  const argTarget = linkTarget(argDefs[0]);
  assert.strictEqual(argTarget.filePath, uiPath, 'destino do argumento deveria ser ui.ftl');
  assert.ok(argTarget.lineText.includes('<#macro badge'), `destino do argumento deveria ser a macro badge; linha: ${argTarget.lineText}`);
  console.log('FTLPLUS: named argument go-to-definition ok', `${path.basename(argTarget.filePath)}:${argTarget.line}`);

  // Função importada em expressão: ${ui.initials(user.name)} -> <#function initials>.
  const fnDefs = await definitionAt(doc.uri, text, '${ui.initials');
  assert.ok(fnDefs.length > 0, 'go to definition de função não retornou destino');
  const fnTarget = linkTarget(fnDefs[0]);
  assert.strictEqual(fnTarget.filePath, uiPath, 'destino da função deveria ser ui.ftl');
  assert.ok(fnTarget.lineText.includes('<#function initials'), `destino deveria ser a função initials; linha: ${fnTarget.lineText}`);
  console.log('FTLPLUS: function go-to-definition ok', `${path.basename(fnTarget.filePath)}:${fnTarget.line}`);

  // Caminho do import -> arquivo importado.
  const importDefs = await definitionAt(doc.uri, text, '../fragments/ui.ftl');
  assert.ok(importDefs.length > 0, 'go to definition do caminho de import não retornou destino');
  assert.strictEqual(linkTarget(importDefs[0]).filePath, uiPath, 'import deveria abrir fragments/ui.ftl');
  console.log('FTLPLUS: import path go-to-definition ok');

  // Sintaxe de colchetes no fixture square.ftlh.
  const squarePath = path.join(root, 'src/main/resources/templates/square.ftlh');
  const squareText = fs.readFileSync(squarePath, 'utf8');
  const squareDoc = await vscode.workspace.openTextDocument(squarePath);
  await vscode.window.showTextDocument(squareDoc);
  const squareMacros = await completionLabels(squareDoc.uri, squareText, '[@ui.');
  assert.ok(squareMacros.includes('badge') && squareMacros.includes('card'), `completion square deveria conter badge e card; recebido: ${squareMacros.slice(0, 10)}`);
  console.log('FTLPLUS: square syntax completion ok', squareMacros.slice(0, 6).join(','));

  const squareDefs = await definitionAt(squareDoc.uri, squareText, '[@ui.badge');
  assert.ok(squareDefs.length > 0, 'go to definition em sintaxe de colchetes não retornou destino');
  const squareTarget = linkTarget(squareDefs[0]);
  assert.strictEqual(squareTarget.filePath, uiPath, 'destino square deveria ser ui.ftl');
  assert.ok(squareTarget.lineText.includes('<#macro badge'), `destino square deveria ser a macro badge; linha: ${squareTarget.lineText}`);
  console.log('FTLPLUS: square syntax go-to-definition ok', `${path.basename(squareTarget.filePath)}:${squareTarget.line}`);

  // Emmet: o default de configuração deve mapear ftl para html.
  const emmet = vscode.workspace.getConfiguration('emmet').get<Record<string, string>>('includeLanguages') ?? {};
  assert.strictEqual(emmet.ftl, 'html', `emmet.includeLanguages.ftl deveria ser html; recebido: ${JSON.stringify(emmet)}`);
  console.log('FTLPLUS: emmet default mapping ok');

  // Expansão Emmet em um documento FTL.
  const scratch = await vscode.workspace.openTextDocument({ language: 'ftl', content: 'ul>li.item*2' });
  const editor = await vscode.window.showTextDocument(scratch);
  const fullRange = new vscode.Range(scratch.positionAt(0), scratch.positionAt(scratch.getText().length));
  await editor.edit(builder => builder.replace(fullRange, 'ul>li.item*2'));
  const last = scratch.positionAt(scratch.getText().length);
  editor.selection = new vscode.Selection(last, last);
  await vscode.commands.executeCommand('emmet.expandAbbreviation');
  await sleep(200);
  const expanded = editor.document.getText();
  assert.ok(expanded.includes('<ul>') && expanded.includes('<li class="item">'), `Emmet não expandiu a abreviação; texto: ${expanded}`);
  console.log('FTLPLUS: emmet expansion ok');
}

void vscode;

import * as path from 'node:path';
import * as vscode from 'vscode';
import {
  LanguageClient,
  LanguageClientOptions,
  ServerOptions,
  TransportKind
} from 'vscode-languageclient/node';
import {
  ClientSettings,
  DEFAULT_CLIENT_SETTINGS,
  InitializationOptions
} from '../protocol';

let client: LanguageClient | undefined;
let output: vscode.OutputChannel | undefined;

function readSettings(): ClientSettings {
  const config = vscode.workspace.getConfiguration('freeMarkerFriend');
  const extra = config.get<Array<{ views?: string; name: string; type?: string }>>('spring.extraModelAttributes', []);
  const roots = config.get<string[]>('additionalTemplateRoots', []);
  return {
    springEnabled: config.get<boolean>('spring.enabled', true),
    controllerCodeLens: config.get<boolean>('spring.controllerCodeLens', true),
    formatIndentHtml: config.get<boolean>('format.indentHtml', true),
    extraModelAttributes: Array.isArray(extra)
      ? extra.filter(e => e && typeof e.name === 'string' && e.name.trim())
      : [],
    additionalTemplateRoots: Array.isArray(roots) ? roots.filter(r => typeof r === 'string' && r.trim()) : []
  };
}

async function openTemplate(templatePath: string): Promise<void> {
  if (typeof templatePath !== 'string' || !templatePath) return;
  try {
    await vscode.window.showTextDocument(vscode.Uri.file(templatePath));
  } catch (error) {
    void vscode.window.showErrorMessage(`FreeMarkerFriend: could not open template: ${String(error)}`);
  }
}

async function openController(
  controllerPath?: unknown,
  lineArg?: unknown,
  characterArg?: unknown
): Promise<void> {
  if (typeof controllerPath !== 'string' || !controllerPath) return;
  const line = typeof lineArg === 'number' && lineArg >= 0 ? Math.floor(lineArg) : 0;
  const character = typeof characterArg === 'number' && characterArg >= 0 ? Math.floor(characterArg) : 0;
  try {
    const document = await vscode.workspace.openTextDocument(vscode.Uri.file(controllerPath));
    const position = new vscode.Position(line, character);
    await vscode.window.showTextDocument(document, {
      selection: new vscode.Range(position, position)
    });
  } catch (error) {
    void vscode.window.showErrorMessage(`FreeMarkerFriend: could not open controller: ${String(error)}`);
  }
}

function normalizeRange(value: unknown): {
  start: { line: number; character: number };
  end: { line: number; character: number };
} | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const range = value as any;
  if (!range.start || !range.end) return undefined;
  if (typeof range.start.line !== 'number' || typeof range.start.character !== 'number' ||
      typeof range.end.line !== 'number' || typeof range.end.character !== 'number') {
    return undefined;
  }
  return {
    start: { line: range.start.line, character: range.start.character },
    end: { line: range.end.line, character: range.end.character }
  };
}

async function extractMacro(uriArg?: unknown, rangeArg?: unknown, nameArg?: string): Promise<void> {
  const active = vscode.window.activeTextEditor;
  const uri = typeof uriArg === 'string' ? vscode.Uri.parse(uriArg) : active?.document.uri;
  if (!uri) return;
  const activeRange = active && active.document.uri.toString() === uri.toString()
    ? normalizeRange(active.selection)
    : undefined;
  const range = normalizeRange(rangeArg) ?? activeRange;
  if (!range) return;

  let name = nameArg;
  if (!name) {
    name = await vscode.window.showInputBox({
      prompt: 'Name of the macro to extract',
      value: 'extractedMacro',
      validateInput: value => /^[A-Za-z_$][\w$]*$/.test(value)
        ? undefined
        : 'Invalid macro name. Use letters, digits, _ or $, and do not start with a digit.'
    });
    if (!name) return;
  }
  name = name.trim();
  if (!client) {
    void vscode.window.showErrorMessage('FreeMarkerFriend: the language server is not running.');
    return;
  }

  const editorOptions = active?.document.uri.toString() === uri.toString() ? active.options : undefined;
  const tabSize = typeof editorOptions?.tabSize === 'number' ? editorOptions.tabSize : 2;
  const insertSpaces = typeof editorOptions?.insertSpaces === 'boolean' ? editorOptions.insertSpaces : true;

  try {
    const result = await client.sendRequest<{ ok: boolean; message?: string }>(
      'workspace/executeCommand',
      {
        command: 'freeMarkerFriend.applyExtractMacro',
        arguments: [{
          uri: uri.toString(),
          range,
          name,
          tabSize,
          insertSpaces
        }]
      }
    );
    if (!result?.ok) {
      void vscode.window.showErrorMessage(
        `FreeMarkerFriend: ${result?.message ?? 'Could not extract the macro.'}`
      );
    }
  } catch (error) {
    void vscode.window.showErrorMessage(`FreeMarkerFriend: could not extract the macro: ${String(error)}`);
  }
}

async function createView(templatePath: string): Promise<void> {
  if (typeof templatePath !== 'string' || !templatePath) return;
  const uri = vscode.Uri.file(templatePath);
  try {
    let exists = true;
    try {
      await vscode.workspace.fs.stat(uri);
    } catch {
      exists = false;
    }
    if (!exists) {
      await vscode.workspace.fs.createDirectory(vscode.Uri.file(path.dirname(templatePath)));
      await vscode.workspace.fs.writeFile(uri, new Uint8Array());
    }
    await vscode.window.showTextDocument(uri);
  } catch (error) {
    void vscode.window.showErrorMessage(`FreeMarkerFriend: could not create view: ${String(error)}`);
  }
}

function sendSettings(): void {
  if (!client) return;
  const settings = readSettings();
  void client.sendNotification('workspace/didChangeConfiguration', {
    settings: { freeMarkerFriend: settings }
  });
}

async function enableEmmet(): Promise<void> {
  const config = vscode.workspace.getConfiguration('emmet');
  const current = config.get<Record<string, string>>('includeLanguages', {}) ?? {};
  if (current.ftl === 'html') {
    void vscode.window.showInformationMessage('FreeMarkerFriend: Emmet is already enabled for FTL (ftl → html).');
    return;
  }
  const next = { ...current, ftl: 'html' };
  const target = vscode.workspace.workspaceFolders?.length
    ? vscode.ConfigurationTarget.Workspace
    : vscode.ConfigurationTarget.Global;
  try {
    await config.update('includeLanguages', next, target);
    void vscode.window.showInformationMessage('FreeMarkerFriend: Emmet enabled for FTL templates (ftl → html).');
  } catch (error) {
    const action = await vscode.window.showErrorMessage(
      `FreeMarkerFriend: could not update emmet.includeLanguages: ${String(error)}`,
      'Open Settings'
    );
    if (action === 'Open Settings') {
      await vscode.commands.executeCommand('workbench.action.openSettings', 'emmet.includeLanguages');
    }
  }
}

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  output = vscode.window.createOutputChannel('FreeMarkerFriend');
  context.subscriptions.push(output);
  context.subscriptions.push(
    vscode.commands.registerCommand('freeMarkerFriend.enableEmmet', enableEmmet),
    vscode.commands.registerCommand('freeMarkerFriend.openTemplate', openTemplate),
    vscode.commands.registerCommand('freeMarkerFriend.openController', openController),
    vscode.commands.registerCommand('freeMarkerFriend.createView', createView),
    vscode.commands.registerCommand('freeMarkerFriend.extractMacro', extractMacro)
  );

  const serverModule = path.join(__dirname, 'server.js');
  const serverOptions: ServerOptions = {
    run: { module: serverModule, transport: TransportKind.stdio },
    debug: {
      module: serverModule,
      transport: TransportKind.stdio,
      options: { execArgv: ['--nolazy', '--inspect=6017'] }
    }
  };

  const settings = readSettings();
  const initializationOptions: InitializationOptions = { settings };
  const clientOptions: LanguageClientOptions = {
    documentSelector: [
      { scheme: 'file', language: 'ftl' },
      { scheme: 'file', language: 'java' },
      { scheme: 'file', pattern: '**/*.java' }
    ],
    initializationOptions,
    outputChannel: output,
    diagnosticCollectionName: 'freeMarkerFriend',
    middleware: {
      provideCompletionItem: (document, position, context, token, next) =>
        document.languageId === 'ftl' ? next(document, position, context, token) : undefined,
      provideDefinition: (document, position, token, next) =>
        document.languageId === 'ftl' ? next(document, position, token) : undefined,
      provideDocumentFormattingEdits: (document, options, token, next) =>
        document.languageId === 'ftl' ? next(document, options, token) : undefined,
      provideDocumentRangeFormattingEdits: (document, range, options, token, next) =>
        document.languageId === 'ftl' ? next(document, range, options, token) : undefined,
      provideCodeActions: (document, range, context, token, next) =>
        document.languageId === 'ftl' ? next(document, range, context, token) : undefined
    }
  };

  client = new LanguageClient(
    'freeMarkerFriend',
    'FreeMarkerFriend',
    serverOptions,
    clientOptions
  );

  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration(event => {
      if (event.affectsConfiguration('freeMarkerFriend')) sendSettings();
    })
  );

  try {
    await client.start();
  } catch (error) {
    output.appendLine(`Failed to start the language server: ${String(error)}`);
    void vscode.window.showErrorMessage(
      'FreeMarkerFriend: failed to start the language server. See the "FreeMarkerFriend" output channel.'
    );
  }
}

export async function deactivate(): Promise<void> {
  if (client) {
    const current = client;
    client = undefined;
    await current.stop();
  }
}

// Keeps the shared default referenced for documentation and tests.
void DEFAULT_CLIENT_SETTINGS;

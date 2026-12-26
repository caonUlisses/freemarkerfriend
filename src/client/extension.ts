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
    extraModelAttributes: Array.isArray(extra)
      ? extra.filter(e => e && typeof e.name === 'string' && e.name.trim())
      : [],
    additionalTemplateRoots: Array.isArray(roots) ? roots.filter(r => typeof r === 'string' && r.trim()) : []
  };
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
    void vscode.window.showInformationMessage('FreeMarkerFriend: Emmet já está habilitado para FTL (ftl → html).');
    return;
  }
  const next = { ...current, ftl: 'html' };
  const target = vscode.workspace.workspaceFolders?.length
    ? vscode.ConfigurationTarget.Workspace
    : vscode.ConfigurationTarget.Global;
  try {
    await config.update('includeLanguages', next, target);
    void vscode.window.showInformationMessage('FreeMarkerFriend: Emmet habilitado para templates FTL (ftl → html).');
  } catch (error) {
    const action = await vscode.window.showErrorMessage(
      `FreeMarkerFriend: não foi possível alterar emmet.includeLanguages: ${String(error)}`,
      'Abrir configurações'
    );
    if (action === 'Abrir configurações') {
      await vscode.commands.executeCommand('workbench.action.openSettings', 'emmet.includeLanguages');
    }
  }
}

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  output = vscode.window.createOutputChannel('FreeMarkerFriend');
  context.subscriptions.push(output);
  context.subscriptions.push(vscode.commands.registerCommand('freeMarkerFriend.enableEmmet', enableEmmet));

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
      { scheme: 'file', language: 'ftl' }
    ],
    initializationOptions,
    outputChannel: output,
    diagnosticCollectionName: 'freeMarkerFriend'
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
    output.appendLine(`Falha ao iniciar o servidor de linguagem: ${String(error)}`);
    void vscode.window.showErrorMessage(
      'FreeMarkerFriend: falha ao iniciar o servidor de linguagem. Veja o canal de saída "FreeMarkerFriend".'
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

// Mantém o default compartilhado referenciado para documentação e testes.
void DEFAULT_CLIENT_SETTINGS;

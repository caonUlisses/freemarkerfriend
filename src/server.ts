import * as path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  CodeActionKind,
  CompletionItem,
  CompletionItemKind,
  CompletionList,
  DidChangeConfigurationParams,
  DidChangeWatchedFilesNotification,
  FileChangeType,
  InitializeParams,
  InitializeResult,
  InsertTextFormat,
  Position,
  TextDocumentSyncKind,
  TextDocuments,
  createConnection,
  ProposedFeatures
} from 'vscode-languageserver/node';
import { TextDocument } from 'vscode-languageserver-textdocument';
import {
  ClientSettings,
  DEFAULT_CLIENT_SETTINGS,
  InitializationOptions
} from './protocol';
import { getCompletions, CompletionKind, CompletionCandidate } from './core/completion';
import { getDefinitions, OffsetRange } from './core/definitions';
import { canExtractMacro, extractMacro } from './core/extractMacro';
import { formatTemplate } from './core/format';
import { WorkspaceIndex, isInside } from './server/workspace';

const connection = createConnection(ProposedFeatures.all);
const documents = new TextDocuments(TextDocument);

let workspaces: WorkspaceIndex[] = [];
let clientSettings: ClientSettings = { ...DEFAULT_CLIENT_SETTINGS };
let watchedFilesRegistered = false;
let codeLensRefreshSupported = false;

const COMPLETION_KIND: Record<CompletionKind, CompletionItemKind> = {
  directive: CompletionItemKind.Keyword,
  function: CompletionItemKind.Function,
  variable: CompletionItemKind.Variable,
  property: CompletionItemKind.Property,
  module: CompletionItemKind.Module,
  file: CompletionItemKind.File,
  keyword: CompletionItemKind.Keyword,
  snippet: CompletionItemKind.Snippet,
  constant: CompletionItemKind.Constant,
  cssClass: CompletionItemKind.Value,
  route: CompletionItemKind.Reference
};

function sanitizeSettings(raw: unknown): ClientSettings {
  const value = (raw && typeof raw === 'object' ? raw : {}) as Partial<ClientSettings>;
  const extra = Array.isArray(value.extraModelAttributes)
    ? value.extraModelAttributes.filter(e => e && typeof e.name === 'string' && e.name.trim())
    : [];
  const roots = Array.isArray(value.additionalTemplateRoots)
    ? value.additionalTemplateRoots.filter(r => typeof r === 'string' && r.trim())
    : [];
  return {
    springEnabled: value.springEnabled !== false,
    controllerCodeLens: value.controllerCodeLens !== false,
    formatIndentHtml: value.formatIndentHtml !== false,
    extraModelAttributes: extra,
    additionalTemplateRoots: roots
  };
}

function isTemplateDocument(doc: TextDocument, filePath: string): boolean {
  return doc.languageId === 'ftl' || /\.(ftl|ftlh|ftlx)$/i.test(filePath);
}

function refreshCodeLenses(): void {
  if (!codeLensRefreshSupported) return;
  void connection.sendRequest<void>('workspace/codeLens/refresh').catch(() => undefined);
}

function uriToPath(uri: string): string | undefined {
  try {
    if (!uri.startsWith('file:')) return undefined;
    return path.resolve(fileURLToPath(uri));
  } catch {
    return undefined;
  }
}

function workspaceForPath(filePath: string): WorkspaceIndex | undefined {
  const abs = path.resolve(filePath);
  let best: WorkspaceIndex | undefined;
  for (const ws of workspaces) {
    if (isInside(ws.root, abs) && (!best || ws.root.length > best.root.length)) best = ws;
  }
  return best;
}

function ensureWorkspaceForPath(filePath: string): WorkspaceIndex {
  const existing = workspaceForPath(filePath);
  if (existing) return existing;
  const root = path.dirname(path.resolve(filePath));
  const ws = new WorkspaceIndex(root, clientSettings);
  workspaces.push(ws);
  return ws;
}

function createWorkspaces(roots: string[]): void {
  const seen = new Set<string>();
  workspaces = [];
  for (const root of roots) {
    const abs = path.resolve(root);
    if (seen.has(abs)) continue;
    seen.add(abs);
    try {
      workspaces.push(new WorkspaceIndex(abs, clientSettings));
    } catch (error) {
      connection.console.error(`FreeMarkerFriend: failed to index ${abs}: ${String(error)}`);
    }
  }
}

function isInWorkspaceTemplates(ws: WorkspaceIndex, filePath: string): boolean {
  return isInside(ws.root, filePath) ||
    ws.templateRoots.some(root => isInside(root, filePath)) ||
    ws.repository.templates.has(filePath);
}

/**
 * Updates the index with the current (including unsaved) content of all
 * open templates belonging to the workspace. Needed so definitions and imports
 * point to the right positions while editing.
 */
function refreshOpenDocuments(ws: WorkspaceIndex): void {
  for (const doc of documents.all()) {
    const filePath = uriToPath(doc.uri);
    if (!filePath || !/\.(ftl|ftlh|ftlx)$/i.test(filePath)) continue;
    if (!isInWorkspaceTemplates(ws, filePath)) continue;
    ws.updateTemplateText(filePath, doc.getText());
  }
}

function syncOpenTemplate(document: TextDocument): void {
  const filePath = uriToPath(document.uri);
  if (!filePath || !/\.(ftl|ftlh|ftlx)$/i.test(filePath)) return;
  const ws = workspaceForPath(filePath);
  if (!ws || !isInWorkspaceTemplates(ws, filePath)) return;
  ws.updateTemplateText(filePath, document.getText());
}

function rangeAt(doc: TextDocument, range: OffsetRange) {
  return {
    start: doc.positionAt(range.start),
    end: doc.positionAt(range.end)
  };
}

function toCompletionItem(doc: TextDocument, candidate: CompletionCandidate): CompletionItem {
  return {
    label: candidate.label,
    kind: COMPLETION_KIND[candidate.kind],
    detail: candidate.detail,
    documentation: candidate.documentation ? { kind: 'markdown', value: candidate.documentation } : undefined,
    sortText: candidate.sortText,
    filterText: candidate.filterText,
    textEdit: {
      range: {
        start: doc.positionAt(candidate.replaceStart),
        end: doc.positionAt(candidate.replaceEnd)
      },
      newText: candidate.insertText
    },
    insertTextFormat: candidate.insertTextFormat === 'snippet' ? InsertTextFormat.Snippet : InsertTextFormat.PlainText
  };
}

connection.onInitialize((params: InitializeParams): InitializeResult => {
  const init = (params.initializationOptions ?? {}) as InitializationOptions;
  clientSettings = sanitizeSettings(init.settings ?? (params.initializationOptions as any)?.freeMarkerFriend);
  codeLensRefreshSupported = params.capabilities.workspace?.codeLens?.refreshSupport === true;

  const roots: string[] = [];
  if (params.workspaceFolders?.length) {
    for (const folder of params.workspaceFolders) {
      const p = uriToPath(folder.uri);
      if (p) roots.push(p);
    }
  } else if (params.rootUri) {
    const p = uriToPath(params.rootUri);
    if (p) roots.push(p);
  } else if (params.rootPath) {
    roots.push(path.resolve(params.rootPath));
  }
  if (roots.length) createWorkspaces(roots);

  return {
    capabilities: {
      textDocumentSync: TextDocumentSyncKind.Incremental,
      completionProvider: {
        resolveProvider: false,
        triggerCharacters: ['<', '[', '#', '@', '?', '.', '=', '"', "'", '$', '{', '(', ',', ' ', ':']
      },
      definitionProvider: true,
      documentFormattingProvider: true,
      documentRangeFormattingProvider: true,
      codeActionProvider: {
        codeActionKinds: [CodeActionKind.RefactorExtract]
      },
      executeCommandProvider: {
        commands: ['freeMarkerFriend.applyExtractMacro']
      },
      codeLensProvider: {
        resolveProvider: false
      },
      workspace: {
        workspaceFolders: {
          supported: true,
          changeNotifications: true
        }
      }
    }
  };
});

connection.onInitialized(() => {
  if (watchedFilesRegistered) return;
  watchedFilesRegistered = true;
  const registration = connection.client.register(DidChangeWatchedFilesNotification.type, {
    watchers: [
      { globPattern: '**/*.{ftl,ftlh,ftlx}' },
      { globPattern: '**/*.css' },
      { globPattern: '**/*.java' },
      { globPattern: '**/application*.{properties,yml,yaml}' },
      { globPattern: '**/{pom.xml,build.gradle,build.gradle.kts,settings.gradle,settings.gradle.kts}' },
      { globPattern: '**/libs.versions.toml' }
    ]
  });
  Promise.resolve(registration).catch(error => {
    connection.console.warn(`FreeMarkerFriend: could not register watchers: ${String(error)}`);
  });
});

connection.onCompletion((params): CompletionList => {
  const doc = documents.get(params.textDocument.uri);
  const filePath = uriToPath(params.textDocument.uri);
  if (!doc || !filePath || !isTemplateDocument(doc, filePath)) return { isIncomplete: false, items: [] };
  const ws = workspaceForPath(filePath) ?? ensureWorkspaceForPath(filePath);
  const text = doc.getText();
  ws.updateTemplateText(filePath, text);
  const offset = doc.offsetAt(params.position);

  const candidates = getCompletions(text, offset, filePath, {
    repository: ws.repository,
    javaTypes: ws.javaTypes,
    modelAttributesForTemplate: p => ws.getModelAttributes(p),
    springGlobals: p => ws.getSpringGlobals(p),
    cssClassesForTemplate: p => ws.getCssClassesForTemplate(p),
    springRoutesForTemplate: p => ws.getRoutesForTemplate(p)
  });

  return {
    isIncomplete: false,
    items: candidates.map(candidate => toCompletionItem(doc, candidate))
  };
});

connection.onDefinition((params) => {
  const doc = documents.get(params.textDocument.uri);
  const filePath = uriToPath(params.textDocument.uri);
  if (!doc || !filePath || !isTemplateDocument(doc, filePath)) return null;
  const ws = workspaceForPath(filePath) ?? ensureWorkspaceForPath(filePath);
  const text = doc.getText();
  ws.updateTemplateText(filePath, text);

  const definition = getDefinitions(text, doc.offsetAt(params.position), filePath, {
    repository: ws.repository
  });
  if (!definition) return null;

  const targetText = ws.repository.getText(definition.filePath);
  if (targetText === undefined) return null;
  const targetUri = pathToFileURL(definition.filePath).href;
  const targetDoc = TextDocument.create(targetUri, 'ftl', 0, targetText);
  return [{
    originSelectionRange: rangeAt(doc, definition.originSelectionRange),
    targetUri,
    targetRange: rangeAt(targetDoc, definition.targetRange),
    targetSelectionRange: rangeAt(targetDoc, definition.targetSelectionRange)
  }];
});

type WatchedChangeType = 'created' | 'changed' | 'deleted';
const pendingWatchedChanges = new Map<string, WatchedChangeType>();
let watchedFilesTimer: ReturnType<typeof setTimeout> | undefined;

function mergeWatchedType(
  previous: WatchedChangeType | undefined,
  next: WatchedChangeType
): WatchedChangeType {
  if (!previous) return next;
  if (next === 'deleted') return 'deleted';
  if (previous === 'created') return 'created';
  return next;
}

function flushWatchedChanges(): void {
  watchedFilesTimer = undefined;
  if (!pendingWatchedChanges.size) return;
  const changes = [...pendingWatchedChanges.entries()];
  pendingWatchedChanges.clear();
  const touched = new Set<WorkspaceIndex>();
  for (const [filePath, type] of changes) {
    const ws = workspaceForPath(filePath);
    if (!ws) continue;
    ws.handleFileEvent(filePath, type);
    touched.add(ws);
  }
  for (const ws of touched) refreshOpenDocuments(ws);
  if (touched.size) refreshCodeLenses();
}

connection.onDidChangeWatchedFiles(params => {
  for (const change of params.changes) {
    const filePath = uriToPath(change.uri);
    if (!filePath) continue;
    const type: WatchedChangeType = change.type === FileChangeType.Created ? 'created'
      : change.type === FileChangeType.Deleted ? 'deleted' : 'changed';
    pendingWatchedChanges.set(
      filePath,
      mergeWatchedType(pendingWatchedChanges.get(filePath), type)
    );
  }
  if (!pendingWatchedChanges.size) return;
  if (watchedFilesTimer) clearTimeout(watchedFilesTimer);
  watchedFilesTimer = setTimeout(flushWatchedChanges, 100);
});

function workspaceSettingsChanged(previous: ClientSettings, next: ClientSettings): boolean {
  return previous.springEnabled !== next.springEnabled ||
    JSON.stringify(previous.extraModelAttributes) !== JSON.stringify(next.extraModelAttributes) ||
    JSON.stringify(previous.additionalTemplateRoots) !== JSON.stringify(next.additionalTemplateRoots);
}

connection.onDidChangeConfiguration((params: DidChangeConfigurationParams) => {
  const raw = (params.settings as any)?.freeMarkerFriend ?? params.settings;
  const previous = clientSettings;
  clientSettings = sanitizeSettings(raw);
  if (workspaceSettingsChanged(previous, clientSettings)) {
    const roots = workspaces.map(ws => ws.root);
    createWorkspaces(roots);
    for (const ws of workspaces) refreshOpenDocuments(ws);
    refreshCodeLenses();
    return;
  }
  for (const ws of workspaces) ws.updateSettings(clientSettings);
  if (previous.controllerCodeLens !== clientSettings.controllerCodeLens) refreshCodeLenses();
});

connection.onDocumentFormatting((params) => {
  const doc = documents.get(params.textDocument.uri);
  const filePath = uriToPath(params.textDocument.uri);
  if (!doc || !filePath || !isTemplateDocument(doc, filePath)) return [];
  const ws = workspaceForPath(filePath) ?? ensureWorkspaceForPath(filePath);
  const text = doc.getText();
  const edit = formatTemplate(text, ws.syntaxSettingsFor(filePath), {
    tabSize: params.options.tabSize,
    insertSpaces: params.options.insertSpaces,
    indentHtml: clientSettings.formatIndentHtml !== false
  });
  if (!edit) return [];
  return [{ range: rangeAt(doc, { start: edit.start, end: edit.end }), newText: edit.newText }];
});

connection.onDocumentRangeFormatting((params) => {
  const doc = documents.get(params.textDocument.uri);
  const filePath = uriToPath(params.textDocument.uri);
  if (!doc || !filePath || !isTemplateDocument(doc, filePath)) return [];
  const ws = workspaceForPath(filePath) ?? ensureWorkspaceForPath(filePath);
  const text = doc.getText();
  const endLine = params.range.end.character === 0 && params.range.end.line > params.range.start.line
    ? params.range.end.line - 1
    : params.range.end.line;
  const edit = formatTemplate(text, ws.syntaxSettingsFor(filePath), {
    tabSize: params.options.tabSize,
    insertSpaces: params.options.insertSpaces,
    indentHtml: clientSettings.formatIndentHtml !== false,
    range: { startLine: params.range.start.line, endLine }
  });
  if (!edit) return [];
  return [{ range: rangeAt(doc, { start: edit.start, end: edit.end }), newText: edit.newText }];
});

connection.onCodeAction((params) => {
  const doc = documents.get(params.textDocument.uri);
  const filePath = uriToPath(params.textDocument.uri);
  if (!doc || !filePath || !isTemplateDocument(doc, filePath)) return [];
  const ws = workspaceForPath(filePath) ?? ensureWorkspaceForPath(filePath);
  const text = doc.getText();
  const selection = {
    start: doc.offsetAt(params.range.start),
    end: doc.offsetAt(params.range.end)
  };
  if (!canExtractMacro(text, ws.syntaxSettingsFor(filePath), selection).ok) return [];
  return [{
    title: 'Extract macro',
    kind: CodeActionKind.RefactorExtract,
    command: {
      title: 'Extract macro',
      command: 'freeMarkerFriend.extractMacro',
      arguments: [params.textDocument.uri, params.range]
    }
  }];
});

interface ExtractMacroCommandArgs {
  uri?: string;
  range?: {
    start?: { line?: number; character?: number };
    end?: { line?: number; character?: number };
  };
  name?: string;
  tabSize?: number;
  insertSpaces?: boolean;
}

connection.onExecuteCommand(async (params) => {
  if (params.command !== 'freeMarkerFriend.applyExtractMacro') return null;
  const arg = params.arguments?.[0] as ExtractMacroCommandArgs | undefined;
  const range = arg?.range;
  if (!arg || !arg.uri || !range?.start || !range?.end || typeof arg.name !== 'string' ||
      typeof range.start.line !== 'number' || typeof range.start.character !== 'number' ||
      typeof range.end.line !== 'number' || typeof range.end.character !== 'number') {
    return { ok: false, message: 'Invalid extract macro request.' };
  }
  const filePath = uriToPath(arg.uri);
  const doc = documents.get(arg.uri);
  if (!filePath || !doc || !isTemplateDocument(doc, filePath)) {
    return { ok: false, message: 'The template document is not open.' };
  }
  const text = doc.getText();
  const ws = workspaceForPath(filePath) ?? ensureWorkspaceForPath(filePath);
  const selection = {
    start: doc.offsetAt(range.start as Position),
    end: doc.offsetAt(range.end as Position)
  };
  const result = extractMacro(
    text,
    ws.syntaxSettingsFor(filePath),
    selection,
    arg.name,
    {
      tabSize: typeof arg.tabSize === 'number' ? arg.tabSize : 2,
      insertSpaces: arg.insertSpaces !== false
    }
  );
  if (!result.ok) return { ok: false, message: result.error };
  const edits = result.edits.map(edit => ({
    range: rangeAt(doc, { start: edit.start, end: edit.end }),
    newText: edit.newText
  }));
  const applied = await connection.workspace.applyEdit({
    changes: { [arg.uri]: edits }
  });
  if (!applied.applied) {
    return { ok: false, message: applied.failureReason ?? 'Could not apply the extract macro edit.' };
  }
  return { ok: true };
});

connection.onCodeLens((params) => {
  const doc = documents.get(params.textDocument.uri);
  const filePath = uriToPath(params.textDocument.uri);
  if (!doc || !filePath) return [];
  const ws = workspaceForPath(filePath);
  if (!ws) return [];
  const text = doc.getText();
  if (/\.java$/i.test(filePath)) {
    return ws.getControllerViewLenses(filePath, text).map(lens => ({
      range: rangeAt(doc, { start: lens.start, end: lens.end }),
      command: {
        title: lens.exists
          ? `Open view: ${lens.relativePath}`
          : `Create view: ${lens.relativePath}`,
        command: lens.exists ? 'freeMarkerFriend.openTemplate' : 'freeMarkerFriend.createView',
        arguments: [lens.templatePath]
      }
    }));
  }
  if (!isTemplateDocument(doc, filePath)) return [];
  const importLenses = ws.getImportLenses(filePath, text).map(lens => ({
    range: rangeAt(doc, { start: lens.start, end: lens.end }),
    command: {
      title: lens.exists
        ? `Open template: ${lens.displayPath}`
        : `Create template: ${lens.displayPath}`,
      command: lens.exists ? 'freeMarkerFriend.openTemplate' : 'freeMarkerFriend.createView',
      arguments: [lens.targetPath]
    }
  }));
  const routeLenses = ws.getRouteLinkLenses(filePath, text).map(lens => {
    const shortController = lens.route.controllerFqn.split('.').pop() ?? lens.route.controllerFqn;
    return {
      range: rangeAt(doc, { start: lens.start, end: lens.end }),
      command: {
        title: `Open controller: ${shortController}#${lens.route.methodName}`,
        command: 'freeMarkerFriend.openController',
        arguments: [lens.route.filePath, lens.route.line, lens.route.character]
      }
    };
  });
  return [...importLenses, ...routeLenses];
});

try {
  connection.workspace.onDidChangeWorkspaceFolders(params => {
  const removed = new Set<string>();
  for (const folder of params.removed) {
    const p = uriToPath(folder.uri);
    if (p) removed.add(path.resolve(p));
  }
  workspaces = workspaces.filter(ws => !removed.has(ws.root));
  for (const folder of params.added) {
    const p = uriToPath(folder.uri);
    if (!p) continue;
    const abs = path.resolve(p);
    if (workspaces.some(ws => ws.root === abs)) continue;
    try {
      workspaces.push(new WorkspaceIndex(abs, clientSettings));
    } catch (error) {
      connection.console.error(`FreeMarkerFriend: failed to index ${abs}: ${String(error)}`);
    }
  }
});
} catch {
  // Clients without support for workspace/didChangeWorkspaceFolders.
}

documents.onDidOpen(event => syncOpenTemplate(event.document));
documents.onDidChangeContent(event => syncOpenTemplate(event.document));

documents.onDidClose(event => {
  const filePath = uriToPath(event.document.uri);
  if (!filePath) return;
  const ws = workspaceForPath(filePath);
  if (!ws) return;
  // When closing without saving, the index reflects the disk content again.
  ws.handleFileEvent(filePath, 'changed');
});

documents.listen(connection);
connection.listen();


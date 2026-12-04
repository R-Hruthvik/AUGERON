import * as vscode from "vscode";
import type { AuditConfig } from "@augeron/core";
import { ConfigCache } from "./configCache.js";
import { CONFIG_FILE_NAME, configProblemDiagnostic, configSizeProblem, describeError, parseConfigText, type ConfigLoad } from "./configFile.js";
import { toDiagnostics, type AugeronDiagnostic } from "./diagnostics.js";
import { shouldAuditDocument } from "./documentScope.js";

/** Quiet time after the last edit before a document is audited again. */
const DEBOUNCE_MS = 300;
/** How long the audit result stays in the status bar. */
const STATUS_MS = 3000;
const ENABLE_SETTING = "augeron.enable";
const COMMAND_AUDIT = "augeron.audit";
/** The cache key for a document outside every workspace folder. Its config is always none, so it is never invalidated. */
const NO_FOLDER = "";

const decoder = new TextDecoder();

function isEnabled(): boolean {
  return vscode.workspace.getConfiguration("augeron").get<boolean>("enable", true);
}

function toVscodeSeverity(severity: AugeronDiagnostic["severity"]): vscode.DiagnosticSeverity {
  switch (severity) {
    case "error":
      return vscode.DiagnosticSeverity.Error;
    case "warning":
      return vscode.DiagnosticSeverity.Warning;
    case "info":
      return vscode.DiagnosticSeverity.Information;
  }
}

function toVscodeDiagnostic(item: AugeronDiagnostic): vscode.Diagnostic {
  const range = new vscode.Range(item.startLine, item.startCharacter, item.endLine, item.endCharacter);
  const diagnostic = new vscode.Diagnostic(range, item.message, toVscodeSeverity(item.severity));
  diagnostic.code = item.code;
  diagnostic.source = item.source;
  return diagnostic;
}

/** True when the URI is the .augeron.json at the root of a workspace folder. */
function isWorkspaceConfig(uri: vscode.Uri): boolean {
  const folder = vscode.workspace.getWorkspaceFolder(uri);
  return folder !== undefined && uri.toString() === vscode.Uri.joinPath(folder.uri, CONFIG_FILE_NAME).toString();
}

/** Reads the .augeron.json at a workspace folder's root. A missing file is reported as "missing", not as an error. The size is checked before the file is read, so a huge file is never loaded. */
async function readConfigFile(folder: vscode.Uri): Promise<ConfigLoad> {
  const uri = vscode.Uri.joinPath(folder, CONFIG_FILE_NAME);
  let bytes: Uint8Array;
  try {
    const stat = await vscode.workspace.fs.stat(uri);
    const tooLarge = configSizeProblem(stat.size);
    if (tooLarge !== null) return { kind: "invalid", problems: [tooLarge] };
    bytes = await vscode.workspace.fs.readFile(uri);
  } catch (error) {
    if (error instanceof vscode.FileSystemError && error.code === "FileNotFound") return { kind: "missing" };
    return { kind: "invalid", problems: [`cannot be read: ${describeError(error)}`] };
  }
  // The file can grow between the stat and the read, so the bytes that were read are checked as well.
  const grew = configSizeProblem(bytes.byteLength);
  if (grew !== null) return { kind: "invalid", problems: [grew] };
  return parseConfigText(decoder.decode(bytes));
}

/**
 * Starts Augeron. The audit runs in this process through @augeron/core, so there is no language server.
 * Markdown is audited on open, on save, and 300 ms after the last edit. Closing a file clears its diagnostics.
 * Each workspace folder's .augeron.json is read once, and read again when the file changes, is created, or is deleted.
 * A config that cannot be applied shows a warning on that .augeron.json until the file is fixed.
 */
export function activate(context: vscode.ExtensionContext): void {
  const collection = vscode.languages.createDiagnosticCollection("augeron");
  const configProblems = vscode.languages.createDiagnosticCollection("augeron-config");
  const output = vscode.window.createOutputChannel("Augeron");
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  /** The config of each workspace folder, keyed by folder URI. One load is shared by every document in the folder. */
  const configs = new ConfigCache<AuditConfig | undefined>();

  const logError = (error: unknown): void => {
    output.appendLine(`Augeron error: ${describeError(error)}`);
  };

  /** Reads a folder's config, and publishes its problem on the folder's .augeron.json if this load is still current. */
  const loadFolderConfig = async (folder: vscode.WorkspaceFolder): Promise<AuditConfig | undefined> => {
    const key = folder.uri.toString();
    const generation = configs.generationOf(key);
    const loaded = await readConfigFile(folder.uri);
    // A load that a reload overtook must not publish a stale problem.
    if (configs.isCurrent(key, generation)) {
      const configUri = vscode.Uri.joinPath(folder.uri, CONFIG_FILE_NAME);
      if (loaded.kind === "invalid") {
        configProblems.set(configUri, [toVscodeDiagnostic(configProblemDiagnostic(loaded.problems))]);
      } else {
        configProblems.delete(configUri);
      }
    }
    return loaded.kind === "ok" ? loaded.config : undefined;
  };

  /** The config for a workspace folder. A document outside every folder has no config. */
  const configFor = (folder: vscode.WorkspaceFolder | undefined): Promise<AuditConfig | undefined> => {
    if (folder === undefined) return Promise.resolve(undefined);
    return configs.load(folder.uri.toString(), () => loadFolderConfig(folder));
  };

  /** Replaces a document's diagnostics. Returns how many diagnostics it now has. */
  const audit = (doc: vscode.TextDocument, config: AuditConfig | undefined): number => {
    const items = toDiagnostics(doc.getText(), config).map(toVscodeDiagnostic);
    collection.set(doc.uri, items);
    return items.length;
  };

  /**
   * Loads the document's config, then audits it. Returns the finding count, or undefined when the document closed or a
   * config reload started while this audit waited. That reload audits the document again.
   */
  const auditDocument = async (doc: vscode.TextDocument): Promise<number | undefined> => {
    const folder = vscode.workspace.getWorkspaceFolder(doc.uri);
    const key = folder?.uri.toString() ?? NO_FOLDER;
    const generation = configs.generationOf(key);
    const config = await configFor(folder);
    if (doc.isClosed || !configs.isCurrent(key, generation)) return undefined;
    return audit(doc, config);
  };

  /** Audits a Markdown file now, or clears its diagnostics when Augeron is turned off. */
  const refresh = async (doc: vscode.TextDocument): Promise<void> => {
    if (!shouldAuditDocument(doc)) return;
    if (!isEnabled()) {
      collection.delete(doc.uri);
      return;
    }
    await auditDocument(doc);
  };

  /** Drops a folder's cached config, reads it again so its .augeron.json diagnostic is current, then audits the folder's open Markdown files. */
  const reloadConfig = (uri: vscode.Uri): void => {
    const folder = vscode.workspace.getWorkspaceFolder(uri);
    if (folder === undefined) return;
    const key = folder.uri.toString();
    configs.invalidate(key);
    configFor(folder).catch(logError);
    for (const doc of vscode.workspace.textDocuments) {
      if (vscode.workspace.getWorkspaceFolder(doc.uri)?.uri.toString() === key) {
        void refresh(doc).catch(logError);
      }
    }
  };

  const cancelPending = (doc: vscode.TextDocument): void => {
    const key = doc.uri.toString();
    const timer = timers.get(key);
    if (timer !== undefined) {
      clearTimeout(timer);
      timers.delete(key);
    }
  };

  const scheduleRefresh = (doc: vscode.TextDocument): void => {
    if (!shouldAuditDocument(doc)) return;
    const key = doc.uri.toString();
    cancelPending(doc);
    timers.set(
      key,
      setTimeout(() => {
        timers.delete(key);
        void refresh(doc).catch(logError);
      }, DEBOUNCE_MS),
    );
  };

  const onConfigFileEvent = (uri: vscode.Uri): void => {
    if (isWorkspaceConfig(uri)) reloadConfig(uri);
  };

  const watcher = vscode.workspace.createFileSystemWatcher("**/.augeron.json");

  context.subscriptions.push(
    collection,
    configProblems,
    output,
    watcher,
    watcher.onDidChange(onConfigFileEvent),
    watcher.onDidCreate(onConfigFileEvent),
    watcher.onDidDelete(onConfigFileEvent),
    new vscode.Disposable(() => {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    }),
    vscode.workspace.onDidOpenTextDocument((doc) => {
      void refresh(doc).catch(logError);
    }),
    vscode.workspace.onDidChangeTextDocument((event) => scheduleRefresh(event.document)),
    vscode.workspace.onDidSaveTextDocument((doc) => {
      if (isWorkspaceConfig(doc.uri)) {
        reloadConfig(doc.uri);
        return;
      }
      cancelPending(doc);
      void refresh(doc).catch(logError);
    }),
    vscode.workspace.onDidCloseTextDocument((doc) => {
      cancelPending(doc);
      collection.delete(doc.uri);
    }),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (!event.affectsConfiguration(ENABLE_SETTING)) return;
      for (const doc of vscode.workspace.textDocuments) {
        void refresh(doc).catch(logError);
      }
    }),
    vscode.commands.registerCommand(COMMAND_AUDIT, async () => {
      const doc = vscode.window.activeTextEditor?.document;
      if (doc === undefined || !shouldAuditDocument(doc)) {
        vscode.window.setStatusBarMessage("Augeron: the active editor is not a Markdown file.", STATUS_MS);
        return;
      }
      if (!isEnabled()) {
        vscode.window.setStatusBarMessage(`Augeron is off. Turn on ${ENABLE_SETTING} to audit.`, STATUS_MS);
        return;
      }
      cancelPending(doc);
      const count = await auditDocument(doc).catch((error: unknown) => {
        logError(error);
        return undefined;
      });
      if (count === undefined) return;
      vscode.window.setStatusBarMessage(`Augeron: ${count} ${count === 1 ? "finding" : "findings"}`, STATUS_MS);
    }),
  );

  // Load every folder's config at start, so a broken .augeron.json shows its warning without a Markdown file open.
  for (const folder of vscode.workspace.workspaceFolders ?? []) {
    configFor(folder).catch(logError);
  }
  for (const doc of vscode.workspace.textDocuments) {
    void refresh(doc).catch(logError);
  }
}

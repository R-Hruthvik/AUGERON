import * as vscode from "vscode";
import { parseAuditConfig, type AuditConfig } from "@augeron/core";
import { toDiagnostics, type AugeronDiagnostic } from "./diagnostics.js";

/** Quiet time after the last edit before a document is audited again. */
const DEBOUNCE_MS = 300;
/** How long the audit result stays in the status bar. */
const STATUS_MS = 3000;
const LANGUAGE_ID = "markdown";
const ENABLE_SETTING = "augeron.enable";
const COMMAND_AUDIT = "augeron.audit";
/** The rule config. It is read from the root of each workspace folder. */
const CONFIG_FILE_NAME = ".augeron.json";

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

/** Shows one warning that names the problems, and returns undefined so the audit runs with no config. */
function ignoreConfig(problems: readonly string[]): undefined {
  void vscode.window.showWarningMessage(`Augeron ignored ${CONFIG_FILE_NAME}: ${problems.join("; ")}`);
  return undefined;
}

/**
 * Reads .augeron.json from a workspace folder's root. A missing file gives no config and no message. A file that cannot be
 * read, is not JSON, or fails validation gives one warning for this load, and the audit runs with no config.
 */
async function readConfig(folder: vscode.Uri): Promise<AuditConfig | undefined> {
  let bytes: Uint8Array;
  try {
    bytes = await vscode.workspace.fs.readFile(vscode.Uri.joinPath(folder, CONFIG_FILE_NAME));
  } catch (error) {
    if (error instanceof vscode.FileSystemError && error.code === "FileNotFound") return undefined;
    return ignoreConfig([`cannot be read: ${error instanceof Error ? error.message : String(error)}`]);
  }

  let json: unknown;
  try {
    json = JSON.parse(decoder.decode(bytes).replace(/^\uFEFF/, ""));
  } catch (error) {
    return ignoreConfig([`not valid JSON: ${error instanceof Error ? error.message : String(error)}`]);
  }

  const parsed = parseAuditConfig(json);
  if (parsed.errors.length > 0) return ignoreConfig(parsed.errors);
  return parsed.config;
}

/**
 * Starts Augeron. The audit runs in this process through @augeron/core, so there is no language server.
 * Markdown is audited on open, on save, and 300 ms after the last edit. Closing a file clears its diagnostics.
 * Each workspace folder's .augeron.json is read once, and read again when that file is saved.
 */
export function activate(context: vscode.ExtensionContext): void {
  const collection = vscode.languages.createDiagnosticCollection("augeron");
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  /** The config of each workspace folder, keyed by folder URI. The promise is shared, so one load serves every document. */
  const configs = new Map<string, Promise<AuditConfig | undefined>>();

  /** The config that applies to a document: the config of its workspace folder, or none outside any folder. */
  const configFor = (doc: vscode.TextDocument): Promise<AuditConfig | undefined> => {
    const folder = vscode.workspace.getWorkspaceFolder(doc.uri);
    if (folder === undefined) return Promise.resolve(undefined);
    const key = folder.uri.toString();
    let pending = configs.get(key);
    if (pending === undefined) {
      pending = readConfig(folder.uri);
      configs.set(key, pending);
    }
    return pending;
  };

  /** Audits one document and replaces its diagnostics. Returns how many diagnostics it now has. */
  const audit = (doc: vscode.TextDocument, config: AuditConfig | undefined): number => {
    const items = toDiagnostics(doc.getText(), config).map(toVscodeDiagnostic);
    collection.set(doc.uri, items);
    return items.length;
  };

  /** Audits a Markdown document now, or clears its diagnostics when Augeron is turned off. */
  const refresh = async (doc: vscode.TextDocument): Promise<void> => {
    if (doc.languageId !== LANGUAGE_ID) return;
    if (!isEnabled()) {
      collection.delete(doc.uri);
      return;
    }
    const config = await configFor(doc);
    if (doc.isClosed) return;
    audit(doc, config);
  };

  /** Drops a folder's cached config, then audits every open Markdown document in that folder again. */
  const reloadConfig = (uri: vscode.Uri): void => {
    const folder = vscode.workspace.getWorkspaceFolder(uri);
    if (folder === undefined) return;
    const key = folder.uri.toString();
    configs.delete(key);
    for (const doc of vscode.workspace.textDocuments) {
      if (doc.languageId === LANGUAGE_ID && vscode.workspace.getWorkspaceFolder(doc.uri)?.uri.toString() === key) {
        void refresh(doc);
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
    if (doc.languageId !== LANGUAGE_ID) return;
    const key = doc.uri.toString();
    cancelPending(doc);
    timers.set(
      key,
      setTimeout(() => {
        timers.delete(key);
        void refresh(doc);
      }, DEBOUNCE_MS),
    );
  };

  context.subscriptions.push(
    collection,
    new vscode.Disposable(() => {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    }),
    vscode.workspace.onDidOpenTextDocument((doc) => void refresh(doc)),
    vscode.workspace.onDidChangeTextDocument((event) => scheduleRefresh(event.document)),
    vscode.workspace.onDidSaveTextDocument((doc) => {
      if (isWorkspaceConfig(doc.uri)) {
        reloadConfig(doc.uri);
        return;
      }
      cancelPending(doc);
      void refresh(doc);
    }),
    vscode.workspace.onDidCloseTextDocument((doc) => {
      cancelPending(doc);
      collection.delete(doc.uri);
    }),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (!event.affectsConfiguration(ENABLE_SETTING)) return;
      for (const doc of vscode.workspace.textDocuments) void refresh(doc);
    }),
    vscode.commands.registerCommand(COMMAND_AUDIT, async () => {
      const doc = vscode.window.activeTextEditor?.document;
      if (doc === undefined || doc.languageId !== LANGUAGE_ID) {
        vscode.window.setStatusBarMessage("Augeron: the active editor is not a Markdown file.", STATUS_MS);
        return;
      }
      if (!isEnabled()) {
        vscode.window.setStatusBarMessage(`Augeron is off. Turn on ${ENABLE_SETTING} to audit.`, STATUS_MS);
        return;
      }
      cancelPending(doc);
      const config = await configFor(doc);
      if (doc.isClosed) return;
      const count = audit(doc, config);
      vscode.window.setStatusBarMessage(
        `Augeron: ${count} ${count === 1 ? "finding" : "findings"}`,
        STATUS_MS,
      );
    }),
  );

  for (const doc of vscode.workspace.textDocuments) void refresh(doc);
}

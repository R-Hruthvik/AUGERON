import * as vscode from "vscode";
import { toDiagnostics, type AugeronDiagnostic } from "./diagnostics.js";

/** Quiet time after the last edit before a document is audited again. */
const DEBOUNCE_MS = 300;
/** How long the audit result stays in the status bar. */
const STATUS_MS = 3000;
const LANGUAGE_ID = "markdown";
const ENABLE_SETTING = "augeron.enable";
const COMMAND_AUDIT = "augeron.audit";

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

/**
 * Starts Augeron. The audit runs in this process through @augeron/core, so there is no language server.
 * Markdown is audited on open, on save, and 300 ms after the last edit. Closing a file clears its diagnostics.
 */
export function activate(context: vscode.ExtensionContext): void {
  const collection = vscode.languages.createDiagnosticCollection("augeron");
  const timers = new Map<string, ReturnType<typeof setTimeout>>();

  /** Audits one document and replaces its diagnostics. Returns how many diagnostics it now has. */
  const audit = (doc: vscode.TextDocument): number => {
    const items = toDiagnostics(doc.getText()).map(toVscodeDiagnostic);
    collection.set(doc.uri, items);
    return items.length;
  };

  /** Audits a Markdown document now, or clears its diagnostics when Augeron is turned off. */
  const refresh = (doc: vscode.TextDocument): void => {
    if (doc.languageId !== LANGUAGE_ID) return;
    if (!isEnabled()) {
      collection.delete(doc.uri);
      return;
    }
    audit(doc);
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
        refresh(doc);
      }, DEBOUNCE_MS),
    );
  };

  context.subscriptions.push(
    collection,
    new vscode.Disposable(() => {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    }),
    vscode.workspace.onDidOpenTextDocument(refresh),
    vscode.workspace.onDidChangeTextDocument((event) => scheduleRefresh(event.document)),
    vscode.workspace.onDidSaveTextDocument((doc) => {
      cancelPending(doc);
      refresh(doc);
    }),
    vscode.workspace.onDidCloseTextDocument((doc) => {
      cancelPending(doc);
      collection.delete(doc.uri);
    }),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (!event.affectsConfiguration(ENABLE_SETTING)) return;
      for (const doc of vscode.workspace.textDocuments) refresh(doc);
    }),
    vscode.commands.registerCommand(COMMAND_AUDIT, () => {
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
      const count = audit(doc);
      vscode.window.setStatusBarMessage(
        `Augeron: ${count} ${count === 1 ? "finding" : "findings"}`,
        STATUS_MS,
      );
    }),
  );

  for (const doc of vscode.workspace.textDocuments) refresh(doc);
}

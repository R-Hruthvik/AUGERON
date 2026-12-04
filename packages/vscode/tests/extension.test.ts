import type { ExtensionContext, TextDocument } from "vscode";
import { Uri } from "vscode";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { activate } from "../src/extension.js";

// The vscode module is not installed in this package. This fake covers only the API that extension.ts calls.
type FakeDiagnostic = { code?: unknown; severity: number; message: string; source?: string };

const state = vi.hoisted(() => ({
  files: new Map<string, string>(),
  folders: [] as Array<{ uri: unknown; name: string; index: number }>,
  documents: [] as unknown[],
  listeners: new Map<string, Array<(arg: unknown) => void>>(),
  collections: new Map<string, Map<string, FakeDiagnostic[]>>(),
  commands: new Map<string, (...args: unknown[]) => unknown>(),
  activeEditor: undefined as { document: unknown } | undefined,
  logs: [] as string[],
  reads: 0,
  holdNextRead: false,
  release: undefined as (() => void) | undefined,
}));

vi.mock("vscode", () => {
  class Uri {
    constructor(
      readonly scheme: string,
      readonly path: string,
    ) {}
    static file(path: string): Uri {
      return new Uri("file", path);
    }
    static joinPath(base: Uri, ...parts: string[]): Uri {
      return new Uri(base.scheme, [base.path, ...parts].join("/"));
    }
    with(change: { scheme: string }): Uri {
      return new Uri(change.scheme, this.path);
    }
    toString(): string {
      return `${this.scheme}://${this.path}`;
    }
  }

  class Disposable {
    constructor(private readonly onDispose?: () => void) {}
    dispose(): void {
      this.onDispose?.();
    }
  }

  class FileSystemError extends Error {
    constructor(
      message: string,
      readonly code: string,
    ) {
      super(message);
    }
  }

  class Range {
    constructor(
      readonly startLine: number,
      readonly startCharacter: number,
      readonly endLine: number,
      readonly endCharacter: number,
    ) {}
  }

  class Diagnostic {
    code?: unknown;
    source?: string;
    constructor(
      readonly range: Range,
      readonly message: string,
      readonly severity: number,
    ) {}
  }

  const listen = (name: string) => (listener: (arg: unknown) => void) => {
    const list = state.listeners.get(name) ?? [];
    list.push(listener);
    state.listeners.set(name, list);
    return new Disposable();
  };

  const encoder = new TextEncoder();

  return {
    Uri,
    Disposable,
    FileSystemError,
    Range,
    Diagnostic,
    DiagnosticSeverity: { Error: 0, Warning: 1, Information: 2, Hint: 3 },
    workspace: {
      get workspaceFolders() {
        return state.folders;
      },
      get textDocuments() {
        return state.documents;
      },
      getWorkspaceFolder(uri: Uri) {
        return state.folders.find(
          (folder) => uri.scheme === "file" && uri.path.startsWith(`${(folder.uri as Uri).path}/`),
        );
      },
      getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback }),
      fs: {
        stat: async (uri: Uri) => {
          const text = state.files.get(uri.path);
          if (text === undefined) throw new FileSystemError(`${uri.path} not found`, "FileNotFound");
          return { type: 1, ctime: 0, mtime: 0, size: new TextEncoder().encode(text).byteLength };
        },
        readFile: async (uri: Uri) => {
          state.reads += 1;
          const text = state.files.get(uri.path);
          if (state.holdNextRead) {
            state.holdNextRead = false;
            await new Promise<void>((resolve) => {
              state.release = resolve;
            });
          }
          if (text === undefined) throw new FileSystemError(`${uri.path} not found`, "FileNotFound");
          return encoder.encode(text);
        },
      },
      createFileSystemWatcher: () => ({
        onDidChange: listen("watch:change"),
        onDidCreate: listen("watch:create"),
        onDidDelete: listen("watch:delete"),
        dispose: () => undefined,
      }),
      onDidOpenTextDocument: listen("doc:open"),
      onDidChangeTextDocument: listen("doc:change"),
      onDidSaveTextDocument: listen("doc:save"),
      onDidCloseTextDocument: listen("doc:close"),
      onDidChangeConfiguration: listen("config"),
    },
    languages: {
      createDiagnosticCollection: (name: string) => {
        const items = new Map<string, FakeDiagnostic[]>();
        state.collections.set(name, items);
        return {
          set: (uri: Uri, diagnostics: FakeDiagnostic[]) => items.set(uri.toString(), diagnostics),
          delete: (uri: Uri) => items.delete(uri.toString()),
          dispose: () => undefined,
        };
      },
    },
    window: {
      createOutputChannel: () => ({
        appendLine: (line: string) => state.logs.push(line),
        dispose: () => undefined,
      }),
      setStatusBarMessage: () => new Disposable(),
      get activeTextEditor() {
        return state.activeEditor;
      },
    },
    commands: {
      registerCommand: (name: string, handler: (...args: unknown[]) => unknown) => {
        state.commands.set(name, handler);
        return new Disposable();
      },
    },
  };
});

const SPEC_TEXT = "# Cache\n\nThe cache SHALL respond fast, as needed.\n";
const SPEC = Uri.file("/ws/spec.md");
const CONFIG = Uri.file("/ws/.augeron.json");

function document(uri: Uri, getText: () => string = () => SPEC_TEXT): TextDocument {
  return { uri, languageId: "markdown", isClosed: false, getText } as unknown as TextDocument;
}

function start(documents: TextDocument[]): void {
  state.documents = documents;
  const context = { subscriptions: [] as unknown[] };
  activate(context as unknown as ExtensionContext);
}

function fire(name: string, arg: unknown): void {
  for (const listener of state.listeners.get(name) ?? []) listener(arg);
}

function diagnosticsOf(collection: string, uri: Uri): FakeDiagnostic[] {
  return state.collections.get(collection)?.get(uri.toString()) ?? [];
}

const auditCodes = (uri: Uri): unknown[] => diagnosticsOf("augeron", uri).map((item) => item.code);

beforeEach(() => {
  state.files.clear();
  state.folders = [{ uri: Uri.file("/ws"), name: "ws", index: 0 }];
  state.documents = [];
  state.listeners.clear();
  state.collections.clear();
  state.commands.clear();
  state.activeEditor = undefined;
  state.logs = [];
  state.reads = 0;
  state.holdNextRead = false;
  state.release = undefined;
});

describe("extension wiring", () => {
  it("re-reads .augeron.json on watcher change, create, and delete", async () => {
    start([document(SPEC)]);
    await vi.waitFor(() => expect(auditCodes(SPEC)).toHaveLength(2));

    state.files.set(CONFIG.path, '{"disable":["AMBIGUOUS_TERM"]}');
    fire("watch:change", CONFIG);
    await vi.waitFor(() => expect(auditCodes(SPEC)).toEqual([]));

    state.files.delete(CONFIG.path);
    fire("watch:delete", CONFIG);
    await vi.waitFor(() => expect(auditCodes(SPEC)).toHaveLength(2));

    state.files.set(CONFIG.path, '{"disable":["AMBIGUOUS_TERM"]}');
    fire("watch:create", CONFIG);
    await vi.waitFor(() => expect(auditCodes(SPEC)).toEqual([]));
  });

  it("shows a persistent warning on an invalid .augeron.json until the file is fixed", async () => {
    state.files.set(CONFIG.path, '{"disable":["NOT_A_FLAG"]}');
    start([document(SPEC)]);
    await vi.waitFor(() => expect(diagnosticsOf("augeron-config", CONFIG)).toHaveLength(1));
    await vi.waitFor(() => expect(auditCodes(SPEC)).toHaveLength(2));

    const [problem] = diagnosticsOf("augeron-config", CONFIG);
    expect(problem?.severity).toBe(1);
    expect(problem?.code).toBe("CONFIG_INVALID");
    expect(problem?.message).toContain("Augeron did not apply this config");
    expect(problem?.message).toContain("disable[0]");

    state.files.set(CONFIG.path, '{"disable":["AMBIGUOUS_TERM"]}');
    fire("watch:change", CONFIG);
    await vi.waitFor(() => expect(diagnosticsOf("augeron-config", CONFIG)).toEqual([]));
    await vi.waitFor(() => expect(auditCodes(SPEC)).toEqual([]));
  });

  it("does not publish a config problem from a load that a reload overtook", async () => {
    state.files.set(CONFIG.path, '{"disable":["NOT_A_FLAG"]}');
    state.holdNextRead = true;
    start([document(SPEC)]);

    // The first read has captured the invalid text and is now held. The reload reads the valid file and finishes first.
    state.files.set(CONFIG.path, "{}");
    fire("watch:change", CONFIG);
    await vi.waitFor(() => expect(auditCodes(SPEC)).toHaveLength(2));

    state.release?.();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(diagnosticsOf("augeron-config", CONFIG)).toEqual([]);
  });

  it("does not audit git: virtual documents", async () => {
    const diffDocument = document(SPEC.with({ scheme: "git" }));
    start([document(SPEC), diffDocument]);
    await vi.waitFor(() => expect(auditCodes(SPEC)).toHaveLength(2));
    fire("doc:open", diffDocument);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(diagnosticsOf("augeron", diffDocument.uri)).toEqual([]);
  });

  it("logs a failed refresh and keeps the previous diagnostics", async () => {
    let broken = false;
    const flaky = document(SPEC, () => {
      if (broken) throw new Error("disk gone");
      return SPEC_TEXT;
    });
    start([flaky]);
    await vi.waitFor(() => expect(auditCodes(SPEC)).toHaveLength(2));

    broken = true;
    fire("doc:open", flaky);
    await vi.waitFor(() => expect(state.logs).toEqual(["Augeron error: disk gone"]));
    expect(auditCodes(SPEC)).toHaveLength(2);
  });
});

describe("config size cap", () => {
  it("does not read a .augeron.json over 64 KiB, and shows a persistent warning that names the limit", async () => {
    const oversize = `{"glossary":["${"a".repeat(70_000)}"]}`;
    state.files.set(CONFIG.path, oversize);
    start([document(SPEC)]);

    await vi.waitFor(() => expect(diagnosticsOf("augeron-config", CONFIG)).toHaveLength(1));
    const [problem] = diagnosticsOf("augeron-config", CONFIG);
    expect(problem?.severity).toBe(1);
    expect(problem?.message).toContain(`file is ${oversize.length} bytes, over the 65536-byte limit`);
    expect(state.reads).toBe(0);
    // The audit runs with no config, so the default flags are still reported.
    await vi.waitFor(() => expect(auditCodes(SPEC)).toHaveLength(2));
  });
});

describe("augeron.audit command", () => {
  it("logs a rejected audit instead of rejecting the command", async () => {
    const flaky = document(SPEC, () => {
      throw new Error("disk gone");
    });
    start([]);
    state.activeEditor = { document: flaky };

    const handler = state.commands.get("augeron.audit");
    expect(handler).toBeDefined();
    await expect(handler?.()).resolves.toBeUndefined();
    expect(state.logs).toEqual(["Augeron error: disk gone"]);
  });
});

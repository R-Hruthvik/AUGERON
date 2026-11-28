/**
 * Tool logic for the Augeron MCP server. Pure functions over @augeron/core, with no SDK or stdio
 * imports, so tests can call them directly. index.ts registers these functions with the SDK.
 * Analysis lives in core. This file validates input, picks what to send back, and enforces limits.
 */
import { z } from "zod";
import {
  BROWSER_TOKENS,
  BUILTIN_REGISTRY,
  COORDINATE_PATTERN,
  checkPipeline,
  createWorkbenchState,
  flattenNodes,
  parseDocument,
  patchNode,
  projectTree,
  runPipeline,
  serializeTree,
  splitPipeline,
  verifyAudit,
  type CommandEntry,
  type CommandRegistry,
  type DocumentTree,
  type FlagType,
  type ProjectedNode,
  type ViewSpecCode,
} from "@augeron/core";

// ---------------------------------------------------------------------------
// Limits. The zod schemas below and the handlers both enforce each one.
// ---------------------------------------------------------------------------

/** Largest Markdown source, in UTF-8 bytes. */
export const MAX_MARKDOWN_BYTES = 204_800;
/** Largest replacement for augeron_patch_node, in UTF-8 bytes. */
export const MAX_REPLACEMENT_BYTES = 20_480;
/** Longest pipeline line, in characters. */
export const MAX_PIPELINE_CHARS = 2_000;
/** Most "->" stages in one augeron_run_pipeline call. */
export const MAX_PIPELINE_STAGES = 10;
/** Largest serialized response, in UTF-8 bytes. A larger response is replaced by an error. */
export const MAX_RESPONSE_BYTES = 1_048_576;

const encoder = new TextEncoder();

/** UTF-8 byte length of a string. A multi-byte character counts as its encoded size. */
export function utf8Bytes(text: string): number {
  return encoder.encode(text).byteLength;
}

export function markdownSizeError(markdown: string): string | null {
  const bytes = utf8Bytes(markdown);
  return bytes > MAX_MARKDOWN_BYTES
    ? `markdown is ${bytes} bytes. The limit is ${MAX_MARKDOWN_BYTES} bytes (200 KB).`
    : null;
}

export function replacementSizeError(replacement: string): string | null {
  const bytes = utf8Bytes(replacement);
  return bytes > MAX_REPLACEMENT_BYTES
    ? `replacement is ${bytes} bytes. The limit is ${MAX_REPLACEMENT_BYTES} bytes (20 KB).`
    : null;
}

/** Counts stages with core's splitPipeline, so the count matches how core splits the line. */
export function pipelineStageError(pipeline: string): string | null {
  const stages = splitPipeline(pipeline).length;
  return stages > MAX_PIPELINE_STAGES
    ? `Pipeline has ${stages} stages. The limit is ${MAX_PIPELINE_STAGES} per call. Split it into two calls.`
    : null;
}

export function coordinateError(coord: string): string | null {
  return COORDINATE_PATTERN.test(coord)
    ? null
    : `coord must be a § address such as §1.2a. Got "${coord}".`;
}

/** The text the server sends for a payload. index.ts sends this same text, so the size check measures what goes out. */
export function serializeResponse(payload: unknown): string {
  return JSON.stringify(payload, null, 2);
}

const PIPELINE_RESPONSE_ADVICE = "Narrow the pipeline, or leave out includeTree.";
const PATCH_RESPONSE_ADVICE = "Shorten the document or the replacement.";
const DOCUMENT_RESPONSE_ADVICE = "Shorten the document.";

/**
 * Returns the result unchanged when its serialized payload fits in maxBytes. Otherwise it returns an
 * error result with no payload, so an oversized response is never sent.
 */
export function limitResponse(
  result: ToolResult,
  advice: string,
  maxBytes: number = MAX_RESPONSE_BYTES,
): ToolResult {
  const bytes = utf8Bytes(serializeResponse(result.payload));
  if (bytes <= maxBytes) return result;
  return {
    payload: { error: `Response would be ${bytes} bytes. The limit is ${maxBytes} bytes. ${advice}` },
    isError: true,
  };
}

export interface ToolResult {
  payload: unknown;
  isError: boolean;
}

export interface ToolOptions {
  /** Largest allowed serialized response in bytes. Defaults to MAX_RESPONSE_BYTES. Tests pass a small value. */
  maxResponseBytes?: number;
}

function failure(error: string): ToolResult {
  return { payload: { error }, isError: true };
}

// ---------------------------------------------------------------------------
// Command metadata derived from the core registry
// ---------------------------------------------------------------------------

/** Display hints for commands that take an argument. The registry has no argument metadata. */
const ARG_HINTS: Readonly<Record<string, string>> = {
  "View.Spec": "(a|h|f|u|r)",
  "View.Brief": "(n)",
  "Spec.Ledger": "(n)",
  "Find.Look": "(text)",
  "Link.Back": "(§x)",
  "Help.Show": "(Module.Action)",
  "Outline.Move": "(§x)",
};

/** A command runs here when it has a handler. Control commands need browser history or log state. */
function isServerCommand(entry: CommandEntry): boolean {
  return entry.control === undefined && entry.handler !== undefined && !entry.needsWorkbench;
}

/** A command honors targetCoord when its catalog scope includes the selection. */
function honorsTargetCoord(entry: CommandEntry): boolean {
  return isServerCommand(entry) && entry.scope.includes("Selection");
}

function commandCatalog(registry: CommandRegistry): string {
  const entries = [...registry.values()];
  const lines = entries.filter(isServerCommand).map((entry) => {
    const token = `${entry.token}${ARG_HINTS[entry.token] ?? ""}`;
    const mutates = entry.mutatesTree ? "yes" : "no";
    return `- ${token}: ${entry.description} Mutates tree: ${mutates}. Scope: ${entry.scope}.`;
  });
  const unavailable = entries.filter((entry) => !isServerCommand(entry)).map((entry) => entry.token);
  return [
    "Commands available in this server:",
    ...lines,
    `Not available here (they need browser history or log state): ${unavailable.join(", ")}.`,
    `Browser-only tokens are not available here either: ${BROWSER_TOKENS.map((entry) => entry.token).join(", ")}.`,
  ].join("\n");
}

function targetCoordNote(registry: CommandRegistry): string {
  const honoring = [...registry.values()].filter(honorsTargetCoord).map((entry) => entry.token);
  return `Honored by: ${honoring.join(", ")}. Other commands ignore it. A selected heading covers its whole subtree.`;
}

// ---------------------------------------------------------------------------
// Input schemas
// ---------------------------------------------------------------------------

function reject(ctx: z.RefinementCtx, message: string | null): void {
  if (message !== null) ctx.addIssue({ code: z.ZodIssueCode.custom, message });
}

const markdownSchema = z
  .string()
  .superRefine((text, ctx) => reject(ctx, markdownSizeError(text)))
  .describe(
    "NLS Markdown source, at most 200 KB (204800 UTF-8 bytes). Headings become § coordinates, and body paragraphs get letter suffixes.",
  );

const viewSpecSchema = z
  .enum(["a", "h", "f", "u", "r"])
  .describe("a = all, h = headings, f = first sentence, u = unverified claims, r = requirements and issues.");

export const parseDocumentInput = {
  markdown: markdownSchema,
};

export const projectViewSpecInput = {
  markdown: markdownSchema,
  viewSpec: viewSpecSchema,
};

export const runPipelineInput = {
  markdown: markdownSchema,
  pipeline: z
    .string()
    .min(1)
    .max(MAX_PIPELINE_CHARS)
    .describe(
      `One or more Module.Action tokens separated by ->, for example View.Spec(u) -> Cite.Verify. At most ${MAX_PIPELINE_CHARS} characters and ${MAX_PIPELINE_STAGES} stages.`,
    ),
  targetCoord: z
    .string()
    .optional()
    .describe(`Optional § coordinate to select before the pipeline runs, for example §2.1b. ${targetCoordNote(BUILTIN_REGISTRY)}`),
  includeTree: z
    .boolean()
    .optional()
    .describe("Set to true to include updatedTree (the full DocumentTree) in the response. Defaults to false."),
};

export const patchNodeInput = {
  markdown: markdownSchema,
  coord: z
    .string()
    .superRefine((text, ctx) => reject(ctx, coordinateError(text)))
    .describe("The § address of the node to replace, for example §1.2a for a paragraph or §1.2 for a heading."),
  replacement: z
    .string()
    .superRefine((text, ctx) => reject(ctx, replacementSizeError(text)))
    .describe(
      "The new text for the node. It must be one paragraph, or one heading of the same kind as the target. At most 20 KB (20480 UTF-8 bytes).",
    ),
};

export const verifyAuditInput = {
  markdown: markdownSchema,
};

export type RunPipelineInput = z.infer<z.ZodObject<typeof runPipelineInput>>;
export type PatchNodeInput = z.infer<z.ZodObject<typeof patchNodeInput>>;

// ---------------------------------------------------------------------------
// Tool descriptions
// ---------------------------------------------------------------------------

export const PARSE_DOCUMENT_DESCRIPTION =
  "Parse Markdown into an Augeron DocumentTree. Returns each node's § coordinate, semantic role, depth, citations, flags, and the indexByCoord map. The Markdown is limited to 200 KB.";

export const PROJECT_VIEW_SPEC_DESCRIPTION =
  "Apply one non-destructive View-Spec (a, h, f, u, or r) to a document. Returns the visible nodes as a tree. The source text is not changed. The Markdown is limited to 200 KB.";

export const RUN_PIPELINE_DESCRIPTION =
  "Run an Oberon command chain such as 'Spec.Audit -> Outline.ExtractTasks' against a Markdown document. " +
  "All stages are validated first. Stages run left to right, and the first error stops the chain. " +
  "A call takes at most 10 stages and a document at most 200 KB (204800 UTF-8 bytes). " +
  "The payload is lean by default. It holds logTitle and logBody (the log text), affectedCoordinates (the coordinates each handler reported, deduplicated across stages in first-seen order), mutated (true when the Markdown text changed), and flags (every flag on every node of the resulting tree, in document order, each with coordinate, type, message, and relatedCoordinate when the flag has one). " +
  "updatedMarkdown is added only when mutated is true. updatedTree, the full DocumentTree, is added only with includeTree: true. error is set when a stage fails. " +
  "A response over 1 MiB (1048576 bytes) is replaced by an error. " +
  "targetCoord selects one § node before the chain runs. A selected heading covers its whole subtree. " +
  "A command that reports no coordinates adds none, even when its output mentions nodes (for example System.Export). " +
  "Browser-only tokens fail validation here, and history and workbench commands are refused. In both cases no stage runs.\n\n" +
  commandCatalog(BUILTIN_REGISTRY);

export const PATCH_NODE_DESCRIPTION =
  "Replace one paragraph or one heading in a Markdown document, then re-parse and re-audit the result. " +
  "Use it for a single edit, such as rewriting one requirement, when the whole document does not need to go through a pipeline. " +
  "The replacement must be exactly one paragraph, or one heading of the same kind as the target: a heading replaces only a heading, and a paragraph replaces only a paragraph. " +
  "A replacement that breaks this rule is refused, and the tool returns isError with core's message. " +
  "Returns updatedMarkdown (the whole document after the change), affectedCoordinates (the patched node's new coordinate plus every node whose flags changed), and flags (every flag in the result, in document order, each with coordinate, type, message, and relatedCoordinate when the flag has one). " +
  "Limits: markdown 200 KB, replacement 20 KB (20480 bytes), and a response of at most 1 MiB.";

export const VERIFY_AUDIT_DESCRIPTION =
  "Check coordinate bijection (each node has one unique § coordinate, and indexByCoord maps back to it). Also returns every CONTRADICTION and BROKEN_REF flag from a Spec.Audit pass, as JSON. The Markdown is limited to 200 KB.";

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

interface SimpleProjectedNode {
  coordinate: string;
  role: string;
  displayText: string;
  truncated: boolean;
  collapsed: boolean;
  children: SimpleProjectedNode[];
}

function simplify(nodes: readonly ProjectedNode[]): SimpleProjectedNode[] {
  return nodes.map((projected) => ({
    coordinate: projected.node.coordinate,
    role: projected.node.role,
    displayText: projected.displayText,
    truncated: projected.truncated,
    collapsed: projected.collapsed,
    children: simplify(projected.children),
  }));
}

/** One flag with the node it sits on. relatedCoordinate appears only when the flag has one. */
export interface FlagRecord {
  coordinate: string;
  type: FlagType;
  message: string;
  relatedCoordinate?: string;
}

/** Every flag on every node of the tree, in document order. Flags come from core and are only reshaped here. */
export function listFlags(tree: DocumentTree): FlagRecord[] {
  return flattenNodes(tree).flatMap((node) =>
    node.flags.map((flag) => ({
      coordinate: node.coordinate,
      type: flag.type,
      message: flag.message,
      ...(flag.relatedCoordinate !== undefined ? { relatedCoordinate: flag.relatedCoordinate } : {}),
    })),
  );
}

export function parseDocumentTool(input: { markdown: string }): ToolResult {
  const problem = markdownSizeError(input.markdown);
  if (problem !== null) return failure(problem);
  return limitResponse(
    { payload: parseDocument(input.markdown), isError: false },
    DOCUMENT_RESPONSE_ADVICE,
  );
}

export function projectViewSpecTool(input: { markdown: string; viewSpec: ViewSpecCode }): ToolResult {
  const problem = markdownSizeError(input.markdown);
  if (problem !== null) return failure(problem);
  const tree = parseDocument(input.markdown);
  const projected = projectTree(tree, input.viewSpec);
  const visibleIds = new Set<string>();
  const collect = (nodes: readonly ProjectedNode[]): void => {
    for (const node of nodes) {
      visibleIds.add(node.node.id);
      collect(node.children);
    }
  };
  collect(projected);
  return limitResponse(
    {
      payload: {
        viewSpec: input.viewSpec,
        totalNodeCount: flattenNodes(tree).length,
        visibleNodeCount: visibleIds.size,
        nodes: simplify(projected),
      },
      isError: false,
    },
    DOCUMENT_RESPONSE_ADVICE,
  );
}

export function verifyAuditTool(input: { markdown: string }): ToolResult {
  const problem = markdownSizeError(input.markdown);
  if (problem !== null) return failure(problem);
  return limitResponse(
    { payload: verifyAudit(parseDocument(input.markdown)), isError: false },
    DOCUMENT_RESPONSE_ADVICE,
  );
}

export interface PipelineRun {
  updatedTree: DocumentTree;
  logTitle: string;
  logBody: string;
  affectedCoordinates: string[];
  error?: string;
}

export interface PipelineSelection {
  selectedNodeIds: readonly string[];
  selectedText: string;
  activeViewSpec: ViewSpecCode;
}

/**
 * Runs an Oberon pipeline through core's runPipeline, so validation, ordering and log text match the web app.
 * The MCP server only adds its own policy, and every policy check runs before any stage: the stage limit,
 * then the refusal of browser-only and history commands.
 */
export async function executePipeline(
  start: DocumentTree,
  line: string,
  selection: PipelineSelection,
  registry: CommandRegistry,
): Promise<PipelineRun> {
  const logTitle = line.trim();
  const failValidation = (error: string): PipelineRun => ({
    updatedTree: start,
    logTitle,
    logBody: "",
    affectedCoordinates: [],
    error,
  });

  const stageError = pipelineStageError(line);
  if (stageError !== null) return failValidation(stageError);

  const checked = checkPipeline(line, registry);
  if ("error" in checked) return failValidation(checked.error);
  for (const { command, entry } of checked.stages) {
    const token = `${command.module}.${command.action}`;
    if (entry.control !== undefined || entry.needsWorkbench) {
      return failValidation(`${token} is not available in augeron_run_pipeline. It needs browser history or log state.`);
    }
    if (!entry.handler) return failValidation(`${entry.token} has no handler.`);
  }

  const initial = createWorkbenchState(start);
  const state = {
    ...initial,
    activeViewSpec: selection.activeViewSpec,
    selectedNodeIds: [...selection.selectedNodeIds],
    selectedText: selection.selectedText,
  };
  const result = await runPipeline(state, line, registry);
  return {
    updatedTree: result.state.history.present,
    logTitle,
    logBody: result.sections.join("\n\n"),
    affectedCoordinates: [...result.affectedCoordinates],
    ...(result.error !== undefined ? { error: result.error } : {}),
  };
}

export async function runPipelineTool(input: RunPipelineInput, options: ToolOptions = {}): Promise<ToolResult> {
  const problem = markdownSizeError(input.markdown);
  if (problem !== null) return failure(problem);

  const tree = parseDocument(input.markdown);
  const initial = createWorkbenchState(tree);
  let selection: PipelineSelection = {
    selectedNodeIds: initial.selectedNodeIds,
    selectedText: initial.selectedText,
    activeViewSpec: initial.activeViewSpec,
  };

  if (input.targetCoord !== undefined) {
    const id = tree.indexByCoord[input.targetCoord];
    const node = id === undefined ? undefined : flattenNodes(tree).find((candidate) => candidate.id === id);
    if (node === undefined) {
      return failure(`${input.targetCoord} is not in this document's coordinate index.`);
    }
    selection = { ...selection, selectedNodeIds: [node.id], selectedText: node.rawText };
  }

  const before = serializeTree(tree);
  const run = await executePipeline(tree, input.pipeline, selection, BUILTIN_REGISTRY);
  const after = serializeTree(run.updatedTree);
  const mutated = after !== before;
  const payload = {
    logTitle: run.logTitle,
    logBody: run.logBody,
    affectedCoordinates: run.affectedCoordinates,
    mutated,
    flags: listFlags(run.updatedTree),
    ...(mutated ? { updatedMarkdown: after } : {}),
    ...(input.includeTree === true ? { updatedTree: run.updatedTree } : {}),
    ...(run.error !== undefined ? { error: run.error } : {}),
  };
  return limitResponse(
    { payload, isError: run.error !== undefined },
    PIPELINE_RESPONSE_ADVICE,
    options.maxResponseBytes,
  );
}

export function patchNodeTool(input: PatchNodeInput, options: ToolOptions = {}): ToolResult {
  const problem =
    markdownSizeError(input.markdown) ?? coordinateError(input.coord) ?? replacementSizeError(input.replacement);
  if (problem !== null) return failure(problem);

  const tree = parseDocument(input.markdown);
  if (!Object.hasOwn(tree.indexByCoord, input.coord)) {
    return failure(`${input.coord} is not in this document's coordinate index.`);
  }
  const result = patchNode(tree, input.coord, input.replacement);
  if (!result.ok) return failure(result.error);

  return limitResponse(
    {
      payload: {
        updatedMarkdown: serializeTree(result.tree),
        affectedCoordinates: [...result.affectedCoordinates],
        flags: listFlags(result.tree),
      },
      isError: false,
    },
    PATCH_RESPONSE_ADVICE,
    options.maxResponseBytes,
  );
}

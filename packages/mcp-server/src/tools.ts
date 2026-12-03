/**
 * Tool logic for the Augeron MCP server. Pure functions over @augeron/core, with no SDK or stdio
 * imports, so tests can call them directly. server.ts registers these functions with the SDK.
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
  type AuditVerification,
  type BijectionReport,
  type CommandEntry,
  type CommandRegistry,
  type DocNode,
  type DocumentTree,
  type FlaggedItem,
  type FlagType,
  type NodeFlag,
  type ProjectedNode,
  type SemanticRole,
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

/** The text the server sends for a payload. The text block of every response is this string. */
export function serializeResponse(payload: unknown): string {
  return JSON.stringify(payload, null, 2);
}

const PIPELINE_RESPONSE_ADVICE = "Narrow the pipeline, or leave out includeTree.";
const PATCH_RESPONSE_ADVICE = "Shorten the document or the replacement.";
const DOCUMENT_RESPONSE_ADVICE = "Shorten the document.";

export interface ToolResult {
  payload: unknown;
  isError: boolean;
}

/**
 * What a tool sends back over MCP. A success carries the payload twice: once as the JSON text block, for
 * clients that read text, and once as structuredContent. An error carries only the text block, and has no
 * structuredContent key at all.
 */
export interface ToolResponse {
  content: { type: "text"; text: string }[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
  [key: string]: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Builds the response for a result. server.ts returns this object from each tool handler unchanged. */
export function buildResponse(result: ToolResult): ToolResponse {
  const text = { type: "text" as const, text: serializeResponse(result.payload) };
  if (result.isError) return { content: [text], isError: true };
  if (!isRecord(result.payload)) throw new Error("A successful tool result must be a JSON object.");
  return { content: [text], structuredContent: result.payload };
}

/**
 * Bytes the 1 MiB cap is measured on: the UTF-8 size of the payload, counted once. A successful response
 * carries that payload twice, as the text block for older clients and as structuredContent, and a client
 * reads one of them. Counting both would halve the effective cap and refuse a 200 KB Spec.Audit run that
 * the cap was set to allow. The transport's JSON-RPC escaping is not counted.
 */
export function sentBytes(result: ToolResult): number {
  const response = buildResponse(result);
  const text = response.content.reduce((sum, block) => sum + utf8Bytes(block.text), 0);
  const structured =
    response.structuredContent === undefined ? 0 : utf8Bytes(JSON.stringify(response.structuredContent));
  return Math.max(text, structured);
}

/**
 * Returns the result unchanged when its response fits in maxBytes. Otherwise it returns an error result with
 * no payload, so an oversized response is never sent.
 */
export function limitResponse(
  result: ToolResult,
  advice: string,
  maxBytes: number = MAX_RESPONSE_BYTES,
): ToolResult {
  const bytes = sentBytes(result);
  if (bytes <= maxBytes) return result;
  return {
    payload: { error: `Response would be ${bytes} bytes. The limit is ${maxBytes} bytes. ${advice}` },
    isError: true,
  };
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
  response_format: z
    .enum(["concise", "detailed"])
    .default("concise")
    .describe(
      "concise (the default) or detailed. Both return the same payload today, because logBody already holds the full log text.",
    ),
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

export type RunPipelineInput = z.input<z.ZodObject<typeof runPipelineInput>>;
export type PatchNodeInput = z.infer<z.ZodObject<typeof patchNodeInput>>;

// ---------------------------------------------------------------------------
// Output schemas. Each raw shape describes the structuredContent of a successful call. The SDK checks every
// successful result against its shape, so a shape that is too strict breaks the tool at run time. Each
// *ResultSchema is the same shape as a zod object, annotated with the core type it must parse to. A field
// whose schema does not produce that type fails typecheck.
// ---------------------------------------------------------------------------

// Core enums. Each list is checked against core's union in one direction only: a value that core does
// not declare fails to compile. A value core adds later needs a line here.
const flagTypeSchema: z.ZodType<FlagType> = z.enum([
  "UNVERIFIED_CLAIM",
  "CONTRADICTION",
  "AMBIGUOUS_TERM",
  "REQUIREMENT_SMELL",
  "BROKEN_REF",
]);
const roleSchema: z.ZodType<SemanticRole> = z.enum(["Heading", "Requirement", "Claim", "Evidence", "Assumption", "Prose"]);

const nodeFlagSchema: z.ZodType<NodeFlag> = z.object({
  type: flagTypeSchema,
  message: z.string(),
  relatedCoordinate: z.string().optional(),
});

const docNodeSchema: z.ZodType<DocNode> = z.lazy(() =>
  z.object({
    id: z.string(),
    coordinate: z.string(),
    depth: z.number(),
    role: roleSchema,
    rawText: z.string(),
    firstSentence: z.string(),
    hiddenWordCount: z.number(),
    citations: z.array(z.string()),
    flags: z.array(nodeFlagSchema),
    children: z.array(docNodeSchema),
    source: z
      .object({
        startLine: z.number(),
        startColumn: z.number(),
        endLine: z.number(),
        endColumn: z.number(),
        startOffset: z.number(),
        endOffset: z.number(),
      })
      .optional(),
  }),
);

/** The DocumentTree shape. parse_document returns it as its whole result, and run_pipeline nests it. */
const documentTreeShape = {
  id: z.string(),
  title: z.string(),
  version: z.number(),
  rootNodes: z.array(docNodeSchema),
  indexByCoord: z.record(z.string(), z.string()),
};
const documentTreeSchema: z.ZodType<DocumentTree> = z.object(documentTreeShape);

const flagRecordSchema: z.ZodType<FlagRecord> = z.object({
  coordinate: z.string(),
  type: flagTypeSchema,
  message: z.string(),
  relatedCoordinate: z.string().optional(),
});

const projectedNodeSchema: z.ZodType<SimpleProjectedNode> = z.lazy(() =>
  z.object({
    coordinate: z.string(),
    role: z.string(),
    displayText: z.string(),
    truncated: z.boolean(),
    collapsed: z.boolean(),
    children: z.array(projectedNodeSchema),
  }),
);

const bijectionSchema: z.ZodType<BijectionReport> = z.object({
  ok: z.boolean(),
  nodeCount: z.number(),
  indexSize: z.number(),
  invalidCoordinates: z.array(z.string()),
  duplicateCoordinates: z.array(z.string()),
  nodesMissingFromIndex: z.array(z.string()),
  staleIndexEntries: z.array(z.string()),
});

const flaggedItemSchema: z.ZodType<FlaggedItem> = z.object({
  coordinate: z.string(),
  message: z.string(),
  relatedCoordinate: z.string().optional(),
});

/** augeron_parse_document: the whole DocumentTree. */
export const parseDocumentOutput = documentTreeShape;
export const parseDocumentResultSchema = documentTreeSchema;

/** augeron_project_viewspec. */
export const projectViewSpecOutput = {
  viewSpec: viewSpecSchema,
  totalNodeCount: z.number(),
  visibleNodeCount: z.number(),
  nodes: z.array(projectedNodeSchema),
};
export const projectViewSpecResultSchema: z.ZodType<ProjectViewSpecResult> = z.object(projectViewSpecOutput);

/** augeron_run_pipeline. A stage error is sent as an error, so it is not in this shape. */
export const runPipelineOutput = {
  logTitle: z.string(),
  logBody: z.string(),
  affectedCoordinates: z.array(z.string()),
  mutated: z.boolean(),
  flags: z.array(flagRecordSchema),
  updatedMarkdown: z.string().optional(),
  updatedTree: documentTreeSchema.optional(),
};
export const runPipelineResultSchema: z.ZodType<RunPipelineResult> = z.object(runPipelineOutput);

/** augeron_patch_node. */
export const patchNodeOutput = {
  updatedMarkdown: z.string(),
  affectedCoordinates: z.array(z.string()),
  flags: z.array(flagRecordSchema),
};
export const patchNodeResultSchema: z.ZodType<PatchNodeResult> = z.object(patchNodeOutput);

/** augeron_verify_audit: core's AuditVerification. */
export const verifyAuditOutput = {
  ok: z.boolean(),
  bijection: bijectionSchema,
  contradictions: z.array(flaggedItemSchema),
  brokenReferences: z.array(flaggedItemSchema),
};
export const verifyAuditResultSchema: z.ZodType<AuditVerification> = z.object(verifyAuditOutput);

/** The success payload of augeron_project_viewspec. */
export interface ProjectViewSpecResult {
  viewSpec: ViewSpecCode;
  totalNodeCount: number;
  visibleNodeCount: number;
  nodes: SimpleProjectedNode[];
}

/** The success payload of augeron_run_pipeline. */
export interface RunPipelineResult {
  logTitle: string;
  logBody: string;
  affectedCoordinates: string[];
  mutated: boolean;
  flags: FlagRecord[];
  updatedMarkdown?: string;
  updatedTree?: DocumentTree;
}

/** The success payload of augeron_patch_node. */
export interface PatchNodeResult {
  updatedMarkdown: string;
  affectedCoordinates: string[];
  flags: FlagRecord[];
}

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
  "updatedMarkdown is added only when mutated is true. updatedTree, the full DocumentTree, is added only with includeTree: true. When a stage fails, isError is true and the result is only { error }, with no flags and no updated text. " +
  "response_format is 'concise' (the default) or 'detailed'. Both return the same payload today, because logBody already holds the full log text. " +
  "A response over 1 MiB (1048576 bytes) is replaced by an error. The size counts both the text block and the structured copy of the payload. " +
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
  const payload: ProjectViewSpecResult = {
    viewSpec: input.viewSpec,
    totalNodeCount: flattenNodes(tree).length,
    visibleNodeCount: visibleIds.size,
    nodes: simplify(projected),
  };
  return limitResponse(
    {
      payload,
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
  // response_format is not read here. concise and detailed both return the same lean payload, because
  // logBody already holds the full log text. The schema default supplies "concise" to the SDK.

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
  // A failed stage is an execution error. Its result is the message alone, so the flags of the document, which
  // the caller did not ask for on a failed run, are not sent.
  if (run.error !== undefined) return failure(run.error);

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
  };
  return limitResponse({ payload, isError: false }, PIPELINE_RESPONSE_ADVICE, options.maxResponseBytes);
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

  const payload: PatchNodeResult = {
    updatedMarkdown: serializeTree(result.tree),
    affectedCoordinates: [...result.affectedCoordinates],
    flags: listFlags(result.tree),
  };
  return limitResponse(
    {
      payload,
      isError: false,
    },
    PATCH_RESPONSE_ADVICE,
    options.maxResponseBytes,
  );
}

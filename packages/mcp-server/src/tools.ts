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
  MAX_CONFIG_BYTES,
  MAX_FILE_BYTES,
  parseAuditConfig,
  parseDocument,
  patchNode,
  projectTree,
  runPipeline,
  serializeTree,
  splitPipeline,
  verifyAudit,
  type AuditConfig,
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

/** Largest replacement for augeron_patch_node, in UTF-8 bytes. */
export const MAX_REPLACEMENT_BYTES = 20_480;
/** Longest pipeline line, in characters. */
export const MAX_PIPELINE_CHARS = 2_000;
/** Most "->" stages in one augeron_run_pipeline call. */
export const MAX_PIPELINE_STAGES = 10;
/** Largest serialized response, in UTF-8 bytes. A larger response is replaced by an error. */
export const MAX_RESPONSE_BYTES = 1_048_576;
/** Most findings the concise response of augeron_run_pipeline returns. */
export const CONCISE_FLAG_LIMIT = 25;
/** Appended to a log body that was cut to fit the response cap. */
const LOG_CUT_NOTE = "[Log cut to fit the 1 MiB response cap. Run fewer stages to see the rest.]";

const encoder = new TextEncoder();

/** UTF-8 byte length of a string. A multi-byte character counts as its encoded size. */
export function utf8Bytes(text: string): number {
  return encoder.encode(text).byteLength;
}

export function markdownSizeError(markdown: string): string | null {
  const bytes = utf8Bytes(markdown);
  return bytes > MAX_FILE_BYTES
    ? `markdown is ${bytes} bytes. The limit is ${MAX_FILE_BYTES} bytes (200 KB).`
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

/**
 * The line-ending style of a Markdown input. CRLF when the input has at least one CRLF and every LF is part of a
 * CRLF. Otherwise LF, so a mixed file gets LF.
 */
export function lineEndingOf(markdown: string): "\r\n" | "\n" {
  const lineFeeds = markdown.split("\n").length - 1;
  const crlfs = markdown.split("\r\n").length - 1;
  return crlfs > 0 && crlfs === lineFeeds ? "\r\n" : "\n";
}

/**
 * Writes core's output in the input's style. Core returns LF text with no final newline. This sets CRLF when
 * lineEndingOf says so, and adds a final newline only when the input ended with one. Nothing else changes.
 */
export function matchInputFormat(text: string, input: string): string {
  const body = text.replace(/\r\n/g, "\n").replace(/\n+$/, "");
  const withEnding = input.endsWith("\n") ? `${body}\n` : body;
  return lineEndingOf(input) === "\r\n" ? withEnding.replace(/\n/g, "\r\n") : withEnding;
}

/**
 * The optional `config` argument, validated by core's parseAuditConfig. The server never reads .augeron.json, so the
 * client sends its parsed contents. A config over MAX_CONFIG_BYTES (64 KiB, serialized) is refused before it is parsed.
 * An invalid config gives an error with every message, as the CLI prints them, and the config is not applied.
 */
export function parseConfigInput(value: unknown): { config: AuditConfig | undefined; error: string | null } {
  if (value === undefined) return { config: undefined, error: null };
  const bytes = utf8Bytes(JSON.stringify(value) ?? "");
  if (bytes > MAX_CONFIG_BYTES) {
    return {
      config: undefined,
      error: `config is ${bytes} bytes. The limit is ${MAX_CONFIG_BYTES} bytes (64 KiB).`,
    };
  }
  const parsed = parseAuditConfig(value);
  if (parsed.errors.length > 0) {
    return { config: undefined, error: parsed.errors.map((message) => `config: ${message}`).join("\n") };
  }
  return { config: parsed.config, error: null };
}

/**
 * The text the server sends for a payload. The text block of every response is this string. It is compact JSON,
 * with no indentation: an indented tree spends more than a third of its bytes on spaces, and that would push a
 * 200 KB document past the 1 MiB cap.
 */
export function serializeResponse(payload: unknown): string {
  return JSON.stringify(payload);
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
 * Bytes the 1 MiB cap is measured on: the larger of the two copies of a successful payload, the text block and
 * structuredContent. A client reads one copy, so the cap does not add them. Adding them would halve the
 * effective cap and refuse valid 200 KB inputs. The transport's JSON-RPC escaping is not counted.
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

/** The client's .augeron.json contents. z.unknown lets core's parseAuditConfig report every problem in one message list. */
const configSchema = z
  .unknown()
  .optional()
  .describe(
    "Optional parsed contents of the client's .augeron.json, as a JSON object, at most 64 KiB serialized. disable lists flag types to drop, disableRules lists REQUIREMENT_SMELL message prefixes to drop, glossary lists terms treated as defined, and severity is accepted but not used by this server. The server does not read .augeron.json from disk. The client passes its parsed contents here. An invalid config, or one over 64 KiB, returns isError and says why.",
  );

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
    .superRefine((text, ctx) => reject(ctx, coordinateError(text)))
    .optional()
    .describe(`Optional § coordinate to select before the pipeline runs, for example §2.1b. ${targetCoordNote(BUILTIN_REGISTRY)}`),
  includeTree: z
    .boolean()
    .optional()
    .describe("Set to true to include updatedTree (the full DocumentTree) in the response. Defaults to false."),
  response_format: z
    .enum(["concise", "detailed"])
    .default("detailed")
    .describe(
      `detailed (the default) returns every flag in document order. concise returns counts by flag type and the top ${CONCISE_FLAG_LIMIT} findings, with topFindingsLimit and limitedToTopFindings. totalFlags always counts every flag. limitedToTopFindings is true when the concise list leaves findings out. That limit is separate from the 1 MiB cap. truncated is true only when the cap cut the flags or the log. Pass concise for a short summary.`,
    ),
  config: configSchema,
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
  config: configSchema,
};

export const verifyAuditInput = {
  markdown: markdownSchema,
  config: configSchema,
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

const sourceSchema = z.object({
  startLine: z.number(),
  startColumn: z.number(),
  endLine: z.number(),
  endColumn: z.number(),
  startOffset: z.number(),
  endOffset: z.number(),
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
    source: sourceSchema.optional(),
  }),
);

/** The source span of a parse_document node, as [startLine, startColumn, endLine, endColumn, startOffset, endOffset]. */
const sourceTupleSchema: z.ZodType<SourceTuple> = z.tuple([
  z.number(),
  z.number(),
  z.number(),
  z.number(),
  z.number(),
  z.number(),
]);

/**
 * A node in a parse_document response: the DocNode fields without firstSentence, and source as a SourceTuple. The
 * children stay nested.
 */
const parsedNodeSchema: z.ZodType<ParsedNode> = z.lazy(() =>
  z.object({
    id: z.string(),
    coordinate: z.string(),
    depth: z.number(),
    role: roleSchema,
    rawText: z.string(),
    hiddenWordCount: z.number(),
    citations: z.array(z.string()),
    flags: z.array(nodeFlagSchema),
    children: z.array(parsedNodeSchema),
    source: sourceTupleSchema.optional(),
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

/** Flag counts for the concise response. Every flag type is present, even when its count is zero. */
const flagCountsSchema = z.object({
  CONTRADICTION: z.number(),
  BROKEN_REF: z.number(),
  REQUIREMENT_SMELL: z.number(),
  AMBIGUOUS_TERM: z.number(),
  UNVERIFIED_CLAIM: z.number(),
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

/** augeron_parse_document: the nodes that fit under the cap, in document order, with the counts. No coordinate index: each node carries its coordinate and id. */
const parsedTreeShape = {
  id: z.string(),
  title: z.string(),
  version: z.number(),
  rootNodes: z.array(parsedNodeSchema),
  truncated: z.boolean(),
  totalNodes: z.number(),
  returnedNodes: z.number(),
};
export const parseDocumentOutput = parsedTreeShape;
export const parseDocumentResultSchema: z.ZodType<ParseDocumentResult> = z.object(parsedTreeShape);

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
  totalFlags: z.number(),
  returnedFlags: z.number(),
  truncated: z.boolean(),
  flags: z.array(flagRecordSchema).optional(),
  flagCounts: flagCountsSchema.optional(),
  topFindings: z.array(flagRecordSchema).optional(),
  topFindingsLimit: z.number().optional(),
  limitedToTopFindings: z.boolean().optional(),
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

/** The success payload of augeron_run_pipeline. The concise response has topFindings and flagCounts. The detailed response has flags. */
export interface RunPipelineResult {
  logTitle: string;
  logBody: string;
  affectedCoordinates: string[];
  mutated: boolean;
  /** Every flag on every node of the resulting tree. */
  totalFlags: number;
  /** The flag entries sent: the flags, or the top findings in concise mode. */
  returnedFlags: number;
  /** True only when the 1 MiB cap cut the flags or the log. The concise findings limit does not set it. */
  truncated: boolean;
  flags?: FlagRecord[];
  flagCounts?: Record<FlagType, number>;
  topFindings?: FlagRecord[];
  /** Concise only: the most findings topFindings can list. */
  topFindingsLimit?: number;
  /** Concise only: true when totalFlags is above topFindingsLimit, so topFindings leaves some findings out. */
  limitedToTopFindings?: boolean;
  updatedMarkdown?: string;
  updatedTree?: DocumentTree;
}

/** The source span of a parse_document node: [startLine, startColumn, endLine, endColumn, startOffset, endOffset]. */
export type SourceTuple = [number, number, number, number, number, number];

/**
 * A node in a parse_document response. It is a DocNode without firstSentence, with source as a SourceTuple and
 * children nested as before.
 */
export type ParsedNode = Omit<DocNode, "firstSentence" | "children" | "source"> & {
  children: ParsedNode[];
  source?: SourceTuple;
};

/** The success payload of augeron_parse_document. */
export interface ParseDocumentResult {
  id: string;
  title: string;
  version: number;
  rootNodes: ParsedNode[];
  truncated: boolean;
  totalNodes: number;
  returnedNodes: number;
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
  "Parse Markdown into an Augeron DocumentTree, sent as nested nodes. rootNodes lists the top-level nodes. " +
  "Each node has id (unique within the document), coordinate (its § address), depth, role, rawText, hiddenWordCount, citations, " +
  "flags (each with type, message, and relatedCoordinate when it has one), children (the nested child nodes, in the same shape), " +
  "and source when the span is known. source is an array of six numbers, [startLine, startColumn, endLine, endColumn, startOffset, endOffset]. " +
  "Lines and columns are 1-based, offsets are 0-based UTF-16 indexes, and the end is exclusive. " +
  "Breaking change from earlier builds: source is now this array instead of an object, firstSentence is no longer sent, and the top-level indexByCoord map is no longer sent. " +
  "Build the coordinate-to-id map by walking the tree, since each node has both values. " +
  "The Markdown is limited to 200 KB. The response is capped at 1 MiB, and the cap applies to the larger of the text and structured copies. " +
  "When the tree is larger, the nodes come back in document order up to the cap, with truncated: true, totalNodes, and returnedNodes. " +
  "A node past the cut is left out, together with its children. " +
  "Known limit: a document of many short headings can exceed the cap even when it is under 200 KB. Such a response is truncated, so split the document to read the rest.";

export const PROJECT_VIEW_SPEC_DESCRIPTION =
  "Apply one non-destructive View-Spec (a, h, f, u, or r) to a document. Returns the visible nodes as a tree. The source text is not changed. The Markdown is limited to 200 KB.";

export const RUN_PIPELINE_DESCRIPTION =
  "Run an Oberon command chain such as 'Spec.Audit -> Outline.ExtractTasks' against a Markdown document. " +
  "All stages are validated first. Stages run left to right, and the first error stops the chain. " +
  "A call takes at most 10 stages and a document at most 200 KB (204800 UTF-8 bytes). " +
  "Every response carries logTitle, logBody (the full log text), affectedCoordinates (the coordinates each handler reported, deduplicated across stages in first-seen order), mutated (true when the Markdown text changed), totalFlags (the number of flags on every node of the resulting tree), returnedFlags (the number of flag entries sent), and truncated. " +
  "updatedMarkdown is added only when mutated is true. updatedTree, the full DocumentTree, is added only with includeTree: true. " +
  "response_format is 'detailed' (the default) or 'concise'. detailed adds flags, every flag on every node in document order. Each flag has coordinate, type, message, and relatedCoordinate when the flag has one. " +
  "concise adds flagCounts (the count for each flag type), topFindings (at most 25 flags, CONTRADICTION first, then BROKEN_REF, REQUIREMENT_SMELL, AMBIGUOUS_TERM, and UNVERIFIED_CLAIM, each group in document order), topFindingsLimit (25), and limitedToTopFindings (true when totalFlags is above 25, so topFindings leaves some out). " +
  "limitedToTopFindings is not a truncation. truncated is true only when the 1 MiB cap cut something. When a response would exceed the cap, the flags are cut to the most that fit, and truncated is true. The log body is cut only when no flags fit. " +
  "A response is replaced by an error only when even the trimmed payload is over 1 MiB (1048576 bytes), for example when includeTree is set on a large document. The cap applies to the larger of the two copies of the payload, the text block and structuredContent. " +
  "When a stage fails, isError is true and the result is only { error }, with no flags and no updated text. " +
  "config is the client's parsed .augeron.json, as a JSON object, at most 64 KiB serialized. The server does not read .augeron.json from disk, so the client passes its contents here. With config, the stages apply its disable, disableRules, and glossary settings, as the CLI check does. An invalid config, or one over 64 KiB, returns isError with each problem, and no stage runs. " +
  "Line endings: when updatedMarkdown is returned, CRLF input gives CRLF output, and LF input gives LF. updatedMarkdown ends with a newline only when the input did. Still normalized: runs of blank lines between blocks collapse to one blank line, and a leading byte-order mark is dropped. Blank lines inside code fences are kept. " +
  "With includeTree: true, updatedTree.rawText is LF even when the input was CRLF, while updatedMarkdown is CRLF. updatedTree is not converted. " +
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
  "Limits: markdown 200 KB, replacement 20 KB (20480 bytes), config 64 KiB, and a response of at most 1 MiB. " +
  "config is the client's parsed .augeron.json, as a JSON object. It is applied to the re-audit as augeron_run_pipeline applies it, so a disabled flag type is absent from flags. An invalid config, or one over 64 KiB, returns isError with the reason, and the document is not changed. " +
  "This tool has no includeTree option and returns no tree. The LF-in-updatedTree note under augeron_run_pipeline does not apply here. " +
  "Line endings: updatedMarkdown uses CRLF when the input is CRLF throughout, and LF otherwise. It ends with a newline only when the input did. Still normalized: runs of blank lines between blocks collapse to one blank line, and a leading byte-order mark is dropped. Blank lines inside code fences are kept.";

export const VERIFY_AUDIT_DESCRIPTION =
  "Check coordinate bijection (each node has one unique § coordinate, and indexByCoord maps back to it). Also returns every CONTRADICTION and BROKEN_REF flag from a Spec.Audit pass, as JSON. " +
  "config is the client's parsed .augeron.json, as a JSON object, at most 64 KiB serialized. The server does not read .augeron.json from disk, so the client passes its contents here. With config, disable, disableRules, and glossary are applied as the CLI check does. An invalid config, or one over 64 KiB, returns isError with each problem. " +
  "The Markdown is limited to 200 KB.";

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

/**
 * The largest count in [0, max] for which fits(count) is true. fits must be true for small counts and false for
 * large ones, so the search can halve the range. Returns 0 when no count fits.
 */
function largestFitting(max: number, fits: (count: number) => boolean): number {
  let low = 0;
  let high = max;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (fits(mid)) low = mid;
    else high = mid - 1;
  }
  return low;
}

/** The source span as the six-number tuple that parse_document sends. The order is fixed by SourceTuple. */
function sourceTuple(source: NonNullable<DocNode["source"]>): SourceTuple {
  return [source.startLine, source.startColumn, source.endLine, source.endColumn, source.startOffset, source.endOffset];
}

/**
 * The first `remaining.left` nodes of a tree in document order, each with the children that were kept. A node past
 * the cut is dropped with its children. firstSentence is dropped from every node, because it is derived from rawText.
 */
function takeNodes(nodes: readonly DocNode[], remaining: { left: number }): ParsedNode[] {
  const kept: ParsedNode[] = [];
  for (const node of nodes) {
    if (remaining.left <= 0) break;
    remaining.left -= 1;
    const { firstSentence: _firstSentence, children, source, ...rest } = node;
    kept.push({
      ...rest,
      children: takeNodes(children, remaining),
      ...(source === undefined ? {} : { source: sourceTuple(source) }),
    });
  }
  return kept;
}

/**
 * The parse_document payload with the first `count` nodes. No coordinate index is sent: each node carries its own
 * coordinate and id, so the index is built from the nodes by walking the tree.
 */
function parsedPayload(tree: DocumentTree, count: number, totalNodes: number): ParseDocumentResult {
  return {
    id: tree.id,
    title: tree.title,
    version: tree.version,
    rootNodes: takeNodes(tree.rootNodes, { left: count }),
    truncated: count < totalNodes,
    totalNodes,
    returnedNodes: count,
  };
}


/** Order of flag types in the concise findings. Each type keeps document order within its group. */
const FINDING_ORDER: readonly FlagType[] = [
  "CONTRADICTION",
  "BROKEN_REF",
  "REQUIREMENT_SMELL",
  "AMBIGUOUS_TERM",
  "UNVERIFIED_CLAIM",
];

/** The flags reordered by FINDING_ORDER. The sort is stable, so document order holds within each type. */
function topFindings(flags: readonly FlagRecord[]): FlagRecord[] {
  const rank = (type: FlagType): number => FINDING_ORDER.indexOf(type);
  return [...flags].sort((a, b) => rank(a.type) - rank(b.type));
}

/** The number of flags of each type. Every type is present, even when its count is zero. */
function countByType(flags: readonly FlagRecord[]): Record<FlagType, number> {
  const counts: Record<FlagType, number> = {
    CONTRADICTION: 0,
    BROKEN_REF: 0,
    REQUIREMENT_SMELL: 0,
    AMBIGUOUS_TERM: 0,
    UNVERIFIED_CLAIM: 0,
  };
  for (const flag of flags) counts[flag.type] += 1;
  return counts;
}

/** The log text cut to `chars` characters, with a note. The full text is returned when it already fits. */
function cutLog(logBody: string, chars: number): string {
  return chars >= logBody.length ? logBody : `${logBody.slice(0, chars)}\n\n${LOG_CUT_NOTE}`;
}

/**
 * Parses the Markdown and returns the whole tree. When the response would exceed the cap, it returns the longest
 * prefix of the nodes in document order that fits, with truncated set. Invalid input is still an error.
 */
export function parseDocumentTool(input: { markdown: string }, options: ToolOptions = {}): ToolResult {
  const problem = markdownSizeError(input.markdown);
  if (problem !== null) return failure(problem);
  const tree = parseDocument(input.markdown);
  const totalNodes = flattenNodes(tree).length;
  const maxBytes = options.maxResponseBytes ?? MAX_RESPONSE_BYTES;
  const whole: ToolResult = { payload: parsedPayload(tree, totalNodes, totalNodes), isError: false };
  if (sentBytes(whole) <= maxBytes) return whole;
  const count = largestFitting(totalNodes, (candidate) =>
    sentBytes({ payload: parsedPayload(tree, candidate, totalNodes), isError: false }) <= maxBytes,
  );
  const trimmed: ToolResult = { payload: parsedPayload(tree, count, totalNodes), isError: false };
  // When no node fits, trimmed is a success with returnedNodes 0 and truncated true. It is returned as is. The error
  // applies only when even that empty payload is over the cap, for example when a title that JSON escaping inflates
  // is that large. Then the error reports the size of the whole tree.
  return sentBytes(trimmed) <= maxBytes ? trimmed : limitResponse(whole, DOCUMENT_RESPONSE_ADVICE, maxBytes);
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

export function verifyAuditTool(input: { markdown: string; config?: unknown }): ToolResult {
  const problem = markdownSizeError(input.markdown);
  if (problem !== null) return failure(problem);
  const parsed = parseConfigInput(input.config);
  if (parsed.error !== null) return failure(parsed.error);
  return limitResponse(
    { payload: verifyAudit(parseDocument(input.markdown), parsed.config), isError: false },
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
  config?: AuditConfig,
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
  const result = await runPipeline(state, line, registry, { config });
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
  const parsed = parseConfigInput(input.config);
  if (parsed.error !== null) return failure(parsed.error);
  // The schema default supplies "detailed" to the SDK. A direct call without response_format gets the same shape.
  const concise = (input.response_format ?? "detailed") === "concise";

  const tree = parseDocument(input.markdown);
  const initial = createWorkbenchState(tree);
  let selection: PipelineSelection = {
    selectedNodeIds: initial.selectedNodeIds,
    selectedText: initial.selectedText,
    activeViewSpec: initial.activeViewSpec,
  };

  if (input.targetCoord !== undefined) {
    const coordProblem = coordinateError(input.targetCoord);
    if (coordProblem !== null) return failure(coordProblem);
    const id = Object.hasOwn(tree.indexByCoord, input.targetCoord) ? tree.indexByCoord[input.targetCoord] : undefined;
    const node = id === undefined ? undefined : flattenNodes(tree).find((candidate) => candidate.id === id);
    if (node === undefined) {
      return failure(`${input.targetCoord} is not in this document's coordinate index.`);
    }
    selection = { ...selection, selectedNodeIds: [node.id], selectedText: node.rawText };
  }

  const before = serializeTree(tree);
  const run = await executePipeline(tree, input.pipeline, selection, BUILTIN_REGISTRY, parsed.config);
  // A failed stage is an execution error. Its result is the message alone, so the flags of the document, which
  // the caller did not ask for on a failed run, are not sent.
  if (run.error !== undefined) return failure(run.error);

  const after = serializeTree(run.updatedTree);
  const mutated = after !== before;
  const flags = listFlags(run.updatedTree);
  // concise sends the top findings. detailed sends every flag. Both are cut by count when they do not fit the cap.
  const records = concise ? topFindings(flags).slice(0, CONCISE_FLAG_LIMIT) : flags;
  const maxBytes = options.maxResponseBytes ?? MAX_RESPONSE_BYTES;
  const fits = (result: ToolResult): boolean => sentBytes(result) <= maxBytes;
  // truncated means the 1 MiB cap cut the flags or the log. The concise top-findings limit is reported on its own
  // (topFindingsLimit and limitedToTopFindings), so a summary of a document with many findings is not truncated.
  const build = (count: number, logBody: string): ToolResult => ({
    payload: {
      logTitle: run.logTitle,
      logBody,
      affectedCoordinates: run.affectedCoordinates,
      mutated,
      totalFlags: flags.length,
      returnedFlags: count,
      truncated: count < records.length || logBody !== run.logBody,
      ...(concise
        ? {
            topFindingsLimit: CONCISE_FLAG_LIMIT,
            limitedToTopFindings: flags.length > CONCISE_FLAG_LIMIT,
            flagCounts: countByType(flags),
            topFindings: records.slice(0, count),
          }
        : { flags: records.slice(0, count) }),
      ...(mutated ? { updatedMarkdown: matchInputFormat(after, input.markdown) } : {}),
      ...(input.includeTree === true ? { updatedTree: run.updatedTree } : {}),
    },
    isError: false,
  });

  // Cut the flags first. If no flag count fits, cut the log text too, with no flags. If even that does not fit
  // (for example includeTree on a large document), the error reports the size of the response that was asked for.
  const whole = build(records.length, run.logBody);
  if (fits(whole)) return whole;
  const withFlags = build(
    largestFitting(records.length, (count) => fits(build(count, run.logBody))),
    run.logBody,
  );
  if (fits(withFlags)) return withFlags;
  const withLog = build(
    0,
    cutLog(run.logBody, largestFitting(run.logBody.length, (chars) => fits(build(0, cutLog(run.logBody, chars))))),
  );
  return fits(withLog) ? withLog : limitResponse(whole, PIPELINE_RESPONSE_ADVICE, maxBytes);
}

export function patchNodeTool(input: PatchNodeInput, options: ToolOptions = {}): ToolResult {
  const problem =
    markdownSizeError(input.markdown) ?? coordinateError(input.coord) ?? replacementSizeError(input.replacement);
  if (problem !== null) return failure(problem);
  const parsed = parseConfigInput(input.config);
  if (parsed.error !== null) return failure(parsed.error);

  const tree = parseDocument(input.markdown);
  if (!Object.hasOwn(tree.indexByCoord, input.coord)) {
    return failure(`${input.coord} is not in this document's coordinate index.`);
  }
  const result = patchNode(tree, input.coord, input.replacement, parsed.config);
  if (!result.ok) return failure(result.error);

  const payload: PatchNodeResult = {
    updatedMarkdown: matchInputFormat(serializeTree(result.tree), input.markdown),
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

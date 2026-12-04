import type {
  AddressExcerpt,
  AuditConfig,
  CommandContext,
  CommandHandler,
  CommandOutcome,
  DocNode,
  DocumentScore,
  DocumentTree,
  NodeFlag,
  ReviewComment,
  ViewSpecCode,
} from "../types.js";
import { flattenNodes } from "../ast/flatten.js";
import { applyAuditConfig } from "../analyzers/auditConfig.js";
import { branchRange, planDemote, planMove, planPromote, type BranchRange, type OutlinePlan } from "../ast/structure.js";
import { appendMarkdown, parseDocument, rebuildDocument } from "../ast/parser.js";
import { brokenRefFlags, isCodeFence } from "../ast/classifier.js";
import { projectTree, countProjected } from "../viewspec/projector.js";
import { applyFlags, citeVerifyFlags, computeAuditFlags, rawAuditFlags } from "../analyzers/audit.js";
import { scoreDocument } from "../analyzers/score.js";
import { countSuppressed, suppressFlags } from "../analyzers/suppress.js";
import { tightenText } from "../analyzers/tightener.js";
import { buildTaskChecklist } from "../analyzers/extractor.js";
import { DEFAULT_BRIEF_SENTENCES, buildBrief, parseSentenceCount, renderBrief } from "../analyzers/brief.js";
import { buildLedger, renderLedger } from "../analyzers/ledger.js";
import { createRegistry, type CommandEntry, type CommandRegistry } from "./registry.js";
import { COORDINATE_PATTERN } from "../ast/coordinate.js";
import { reviewFingerprint } from "../review/marks.js";
import {
  buildReviewExport,
  COMMENT_ID_PATTERN,
  COMMENT_MAX_CHARS,
  nextCommentSeq,
  renderReviewList,
} from "../review/comments.js";
import { findLiteral, linksTo } from "../analyzers/lookup.js";
import { BROWSER_TOKENS, checkToolText, renderToolCheck } from "./toolCheck.js";

const VIEW_CODES: readonly ViewSpecCode[] = ["a", "h", "f", "u", "r"];

function isViewCode(value: string): value is ViewSpecCode {
  return (VIEW_CODES as readonly string[]).includes(value);
}

/** The flaw paragraphs are built in injectFlawMarkdown below. */

function noChange(tree: DocumentTree, logTitle: string, logBody: string): CommandOutcome {
  return { updatedTree: tree, logTitle, logBody, affectedCoordinates: [], mutated: false };
}

function failure(tree: DocumentTree, logTitle: string, error: string): CommandOutcome {
  return { ...noChange(tree, logTitle, ""), error };
}

/**
 * The fast path for a new read-only command. Give the token, scope and description, and a function that turns the
 * tree (and the argument, if any) into log text. Throw an Error or return a string. The result never changes the
 * tree, so it needs no history snapshot. Add the result to BUILTIN_ENTRIES and it shows up in Help.Show, Tool.Check,
 * the MCP server, the suggestion list, and the Command Rail once it is listed in the web pin list.
 */
export function readCommand(
  spec: Pick<CommandEntry, "token" | "scope" | "description" | "argument" | "example">,
  render: (tree: DocumentTree, arg: string | undefined) => string,
): CommandEntry {
  const handler: CommandHandler = (ctx, arg) => {
    const title = arg === undefined ? spec.token : `${spec.token}(${arg})`;
    try {
      return noChange(ctx.tree, title, render(ctx.tree, arg));
    } catch (error) {
      return failure(ctx.tree, title, error instanceof Error ? error.message : String(error));
    }
  };
  return { ...spec, mutatesTree: false, handler };
}

function countByType(flags: readonly NodeFlag[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const flag of flags) counts.set(flag.type, (counts.get(flag.type) ?? 0) + 1);
  return counts;
}

/**
 * The Spec.Audit summary line, such as "UNVERIFIED_CLAIM: 7, CONTRADICTION: 2 pairs (4 flags)". A contradiction is
 * stored on both nodes of its pair, so the summary counts distinct unordered node pairs and shows the flags beside them.
 */
function auditSummary(nodes: readonly DocNode[]): string {
  const counts = countByType(nodes.flatMap((node) => node.flags));
  const pairs = new Set<string>();
  for (const node of nodes) {
    for (const flag of node.flags) {
      if (flag.type !== "CONTRADICTION") continue;
      pairs.add([node.coordinate, flag.relatedCoordinate ?? node.coordinate].sort().join(" | "));
    }
  }
  return [...counts.entries()]
    .map(([type, count]) => {
      if (type !== "CONTRADICTION") return `${type}: ${count}`;
      const pairWord = pairs.size === 1 ? "pair" : "pairs";
      const flagWord = count === 1 ? "flag" : "flags";
      return `${type}: ${pairs.size} ${pairWord} (${count} ${flagWord})`;
    })
    .join(", ");
}

/**
 * The quality score line, which follows the summary. For example: "Quality score: 72/100 across 4 scored nodes.
 * Lowest: §2a (60), §1b (85)." The Lowest part lists up to three nodes that scored under 100, and it is left out
 * when none did.
 */
function scoreLine(score: DocumentScore): string {
  const scored = score.scoredNodes === 1 ? "node" : "nodes";
  const head = `Quality score: ${score.score}/100 across ${score.scoredNodes} scored ${scored}.`;
  const lowest = score.nodes.filter((node) => node.score < 100).slice(0, 3);
  if (lowest.length === 0) return head;
  return `${head} Lowest: ${lowest.map((node) => `${node.coordinate} (${node.score})`).join(", ")}.`;
}

export const viewSpec: CommandHandler = (ctx, arg) => {
  const code = arg ?? "";
  const title = `View.Spec(${code})`;
  if (!isViewCode(code)) {
    return failure(ctx.tree, title, `View.Spec expects one of a, h, f, u, r. Got "${code}".`);
  }
  // View.Spec(a) is the full view, so it also clears any View.Level clip. Other codes keep it.
  const level = code === "a" ? undefined : ctx.activeLevel;
  const total = flattenNodes(ctx.tree).length;
  const visible = countProjected(projectTree(ctx.tree, code, level));
  return {
    ...noChange(ctx.tree, title, `Visible nodes: ${visible}. Hidden nodes: ${total - visible}.`),
    nextViewSpec: code,
    nextLevel: code === "a" ? null : undefined,
    // A View-Spec replaces the brief, as it does for the level clip.
    nextBrief: null,
  };
};

/** Accepts only digits that form a safe integer of at least 1. Rejects "", "0", "1.5", "-1", and "x". */
function parseLevel(raw: string): number | null {
  if (!/^[0-9]+$/.test(raw)) return null;
  const level = Number(raw);
  return Number.isSafeInteger(level) && level >= 1 ? level : null;
}

/**
 * View.Level(n) clips the projection to heading depth n, as NLS level clipping does. A heading
 * deeper than n is hidden with its whole subtree, and body text follows the heading that owns it.
 * It layers on the active view code, so View.Level(1) -> View.Spec(u) shows unverified claims
 * under level-1 headings only. View.Spec(a) clears the clip. Pure: it never changes the tree.
 */
export const viewLevel: CommandHandler = (ctx, arg) => {
  const raw = arg ?? "";
  const title = `View.Level(${raw})`;
  const level = parseLevel(raw);
  if (level === null) {
    return failure(
      ctx.tree,
      title,
      `View.Level expects a positive integer depth, for example View.Level(1). Got "${raw}".`,
    );
  }
  const total = flattenNodes(ctx.tree).length;
  const visible = countProjected(projectTree(ctx.tree, ctx.activeViewSpec, level));
  return {
    ...noChange(
      ctx.tree,
      title,
      `Showing headings and body text down to level ${level}. Visible nodes: ${visible}. Hidden nodes: ${total - visible}.`,
    ),
    nextLevel: level,
    // View.Level is a clip over the views, so it takes the screen back from the brief.
    nextBrief: null,
  };
};

/**
 * Parses the optional sentence count of View.Brief(n) and Spec.Ledger(n). No argument means the
 * default of 2. An empty or invalid argument is an error, so "View.Brief()" never runs with a guess.
 */
function briefCount(command: string, arg: string | undefined): { count: number } | { error: string } {
  if (arg === undefined) return { count: DEFAULT_BRIEF_SENTENCES };
  const count = parseSentenceCount(arg);
  if (count === null) {
    return { error: `${command} expects a positive integer sentence count, for example ${command}(2). Got "${arg}".` };
  }
  return { count };
}

/**
 * View.Brief(n) shows an excerpt: up to n whole sentences per section, chosen by RFC 2119 keywords,
 * then numbers and definitions, then words shared with the heading. Each sentence shows its §
 * address. It is a projection over the tree, so the text and the coordinates never change.
 */
export const viewBrief: CommandHandler = (ctx, arg) => {
  const title = arg === undefined ? "View.Brief" : `View.Brief(${arg})`;
  const parsed = briefCount("View.Brief", arg);
  if ("error" in parsed) return failure(ctx.tree, title, parsed.error);
  const brief = buildBrief(ctx.tree, parsed.count);
  const kept = brief.sections.flatMap((section) => section.sentences.map((sentence) => sentence.coordinate));
  return {
    ...noChange(ctx.tree, title, renderBrief(brief)),
    affectedCoordinates: [...new Set(kept)],
    nextBrief: parsed.count,
  };
};

/**
 * Spec.Ledger lists every sentence with an RFC 2119 keyword. The optional argument is the brief
 * sentence count that the coverage check uses. It defaults to 2, the same as View.Brief.
 */
export const specLedger: CommandHandler = (ctx, arg) => {
  const title = arg === undefined ? "Spec.Ledger" : `Spec.Ledger(${arg})`;
  const parsed = briefCount("Spec.Ledger", arg);
  if ("error" in parsed) return failure(ctx.tree, title, parsed.error);
  return noChange(ctx.tree, title, renderLedger(buildLedger(ctx.tree, parsed.count)));
};


/**
 * The nodes an audit covers: the selected nodes, and every node under a selected heading. Null when nothing is
 * selected, which means the whole document. A selected paragraph has no children, so it covers only itself.
 */
export function auditScope(tree: DocumentTree, selectedNodeIds: readonly string[]): ReadonlySet<string> | null {
  if (selectedNodeIds.length === 0) return null;
  const selected = new Set(selectedNodeIds);
  const scope = new Set<string>();
  const visit = (nodes: readonly DocNode[], underSelected: boolean): void => {
    for (const node of nodes) {
      const covered = underSelected || selected.has(node.id);
      if (covered) scope.add(node.id);
      visit(node.children, covered);
    }
  };
  visit(tree.rootNodes, false);
  return scope;
}

function inScope(scope: ReadonlySet<string> | null, node: DocNode): boolean {
  return scope === null || scope.has(node.id);
}

/** Fresh flags for nodes in scope. Every other node keeps the flags it already has. */
function scopedFlags(
  tree: DocumentTree,
  fresh: ReadonlyMap<string, NodeFlag[]>,
  scope: ReadonlySet<string> | null,
): Map<string, NodeFlag[]> {
  const flags = new Map<string, NodeFlag[]>();
  for (const node of flattenNodes(tree)) {
    flags.set(node.id, inScope(scope, node) ? (fresh.get(node.id) ?? []) : node.flags);
  }
  return flags;
}

/** The flags with the rule config applied, as computeAuditFlags applies it. Without a config they come back unchanged. */
function withConfig(flags: Map<string, NodeFlag[]>, config: AuditConfig | undefined): Map<string, NodeFlag[]> {
  return config === undefined ? flags : applyAuditConfig(flags, config);
}

export const specAudit: CommandHandler = (ctx) => {
  const scope = auditScope(ctx.tree, ctx.selectedNodeIds);
  const nodes = flattenNodes(ctx.tree);
  const raw = rawAuditFlags(ctx.tree, ctx.config);
  const suppressedFlags = suppressFlags(nodes, raw);
  const filtered = withConfig(suppressedFlags, ctx.config);
  const updatedTree = applyFlags(ctx.tree, scopedFlags(ctx.tree, filtered, scope));
  const covered = flattenNodes(updatedTree).filter((node) => inScope(scope, node));
  const lines: string[] = [];
  const coordinates: string[] = [];
  for (const node of covered) {
    for (const flag of node.flags) {
      lines.push(`- ${node.coordinate} [${flag.type}] ${flag.message}`);
      coordinates.push(node.coordinate);
    }
  }
  const summary = lines.length > 0 ? auditSummary(covered) : "No flags.";
  const score = scoreLine(scoreDocument(ctx.tree, filtered, scope));
  const body = [[summary, score, ...lines].join("\n")];
  // Only comment suppression is counted here. Config-disabled flags are not reported as suppressed.
  const suppressed = countSuppressed(covered, raw, suppressedFlags);
  if (suppressed > 0) body.push(`${suppressed} ${suppressed === 1 ? "flag" : "flags"} suppressed by augeron-disable comments.`);
  return {
    updatedTree,
    logTitle: "Spec.Audit",
    logBody: body.join("\n"),
    affectedCoordinates: coordinates,
    mutated: false,
  };
};

/**
 * True when the tree carries flags that only Spec.Audit sets. Parsing sets BROKEN_REF and
 * UNVERIFIED_CLAIM itself, so those do not count. Same test as the web store's hasAuditFlags.
 */
function hasAuditFlags(tree: DocumentTree): boolean {
  return flattenNodes(tree).some((node) =>
    node.flags.some(
      (flag) =>
        flag.type === "CONTRADICTION" || flag.type === "AMBIGUOUS_TERM" || flag.type === "REQUIREMENT_SMELL",
    ),
  );
}

/**
 * Re-parses markdown for a command that changes text. Parsing drops CONTRADICTION, AMBIGUOUS_TERM, and
 * REQUIREMENT_SMELL, so a tree that carried one of them gets a fresh audit, and the flags survive the rewrite.
 * An unaudited tree stays unaudited. INV-5 still holds for Doc.InjectFlaw, because INV-5 runs Spec.Audit after the injection.
 */
function rebuildKeepingAudit(tree: DocumentTree, markdown: string, config: AuditConfig | undefined): DocumentTree {
  const rebuilt = rebuildDocument(tree, markdown);
  return hasAuditFlags(tree) ? applyFlags(rebuilt, computeAuditFlags(rebuilt, config)) : rebuilt;
}

/** One log line per changed node: "- §1.1b before -> after", whitespace collapsed and cut at 120 characters. */
const TIGHTEN_LINE_MAX = 120;

function tightenLine(coordinate: string, before: string, after: string): string {
  const line = `- ${coordinate} ${before.replace(/\s+/g, " ").trim()} -> ${after.replace(/\s+/g, " ").trim()}`;
  return line.length > TIGHTEN_LINE_MAX ? `${line.slice(0, TIGHTEN_LINE_MAX - 1)}…` : line;
}

export const specTighten: CommandHandler = (ctx) => {
  const scope = ctx.selectedNodeIds.length > 0 ? new Set(ctx.selectedNodeIds) : null;
  const changed: string[] = [];
  const diffLines: string[] = [];
  const texts = flattenNodes(ctx.tree).map((node) => {
    const skip =
      node.role === "Heading" || isCodeFence(node.rawText) || (scope !== null && !scope.has(node.id));
    if (skip) return node.rawText;
    const next = tightenText(node.rawText);
    if (next !== node.rawText) {
      changed.push(node.coordinate);
      diffLines.push(tightenLine(node.coordinate, node.rawText, next));
    }
    return next;
  });
  if (changed.length === 0) {
    return noChange(ctx.tree, "Spec.Tighten", "No filler or passive phrasing found in scope.");
  }
  const updatedTree = rebuildKeepingAudit(ctx.tree, texts.join("\n\n"), ctx.config);
  return {
    updatedTree,
    logTitle: "Spec.Tighten",
    logBody: [`Tightened ${changed.length} node(s): ${changed.join(", ")}.`, ...diffLines].join("\n"),
    affectedCoordinates: changed,
    mutated: true,
  };
};

export const citeVerify: CommandHandler = (ctx) => {
  const scope = auditScope(ctx.tree, ctx.selectedNodeIds);
  const updatedTree = applyFlags(ctx.tree, scopedFlags(ctx.tree, withConfig(citeVerifyFlags(ctx.tree), ctx.config), scope));
  const covered = flattenNodes(updatedTree).filter((node) => inScope(scope, node));
  const counts = countByType(covered.flatMap((node) => node.flags));
  const broken = counts.get("BROKEN_REF") ?? 0;
  const unverified = counts.get("UNVERIFIED_CLAIM") ?? 0;
  return {
    updatedTree,
    logTitle: "Cite.Verify",
    logBody: [
      `Broken references: ${broken}. Unverified claims: ${unverified}.`,
      ...covered.flatMap((node) =>
        node.flags
          .filter((flag) => flag.type === "BROKEN_REF" || flag.type === "UNVERIFIED_CLAIM")
          .map((flag) => `- ${node.coordinate} [${flag.type}] ${flag.message}`),
      ),
    ].join("\n"),
    affectedCoordinates: covered
      .filter((node) => node.flags.some((flag) => flag.type === "BROKEN_REF" || flag.type === "UNVERIFIED_CLAIM"))
      .map((node) => node.coordinate),
    mutated: false,
  };
};

export const outlineExtractTasks: CommandHandler = (ctx) => {
  const scope = new Set(ctx.selectedNodeIds);
  return noChange(ctx.tree, "Outline.ExtractTasks", buildTaskChecklist(ctx.tree, scope, ctx.config));
};

/** The branch of the one selected node. Outline commands need exactly one selected node, so otherwise undefined. */
function selectedBranch(ctx: CommandContext, flat: readonly DocNode[]): BranchRange | undefined {
  if (ctx.selectedNodeIds.length !== 1) return undefined;
  const id = ctx.selectedNodeIds[0];
  return id === undefined ? undefined : branchRange(flat, id);
}

/**
 * Applies an outline plan. The plan's text list is joined and re-parsed. The plan's positions only mean something
 * when the re-parse gives back the same blocks in the same order. Otherwise, for example when text lands inside an
 * unclosed code fence, nothing changes.
 */
function applyOutline(
  tree: DocumentTree,
  title: string,
  plan: OutlinePlan,
  describe: (coordinates: readonly string[]) => string,
  config: AuditConfig | undefined,
): CommandOutcome {
  if (!plan.ok) return failure(tree, title, plan.error);
  if (!plan.changed) return noChange(tree, title, plan.message);
  const rebuilt = rebuildKeepingAudit(tree, plan.texts.join("\n\n"), config);
  const nodes = flattenNodes(rebuilt);
  const sameBlocks =
    nodes.length === plan.texts.length && nodes.every((node, index) => node.rawText === plan.texts[index]);
  if (!sameBlocks) {
    return failure(
      tree,
      title,
      `${title} would change how the text splits into blocks, so nothing changed. An unclosed code fence at the end of the document is the usual cause.`,
    );
  }
  const coordinates: string[] = [];
  for (const index of plan.affected) {
    const node = nodes[index];
    if (node !== undefined) coordinates.push(node.coordinate);
  }
  return {
    updatedTree: rebuilt,
    logTitle: title,
    logBody: describe(coordinates),
    affectedCoordinates: coordinates,
    mutated: true,
  };
}

/** Outline.Promote: one fewer # on the selected heading and every heading under it. Fails on H1. */
export const outlinePromote: CommandHandler = (ctx) => {
  const title = "Outline.Promote";
  const flat = flattenNodes(ctx.tree);
  return applyOutline(ctx.tree, title, planPromote(flat, selectedBranch(ctx, flat)), (coordinates) =>
    `Promoted ${coordinates.length} heading(s): ${coordinates.join(", ")}.`,
    ctx.config,
  );
};

/** Outline.Demote: one more # on the selected heading and every heading under it. Fails if any is H6. */
export const outlineDemote: CommandHandler = (ctx) => {
  const title = "Outline.Demote";
  const flat = flattenNodes(ctx.tree);
  return applyOutline(ctx.tree, title, planDemote(flat, selectedBranch(ctx, flat)), (coordinates) =>
    `Demoted ${coordinates.length} heading(s): ${coordinates.join(", ")}.`,
    ctx.config,
  );
};

/** Outline.Move(§target): moves the selected node and its descendants to just after the target's last line. */
export const outlineMove: CommandHandler = (ctx, arg) => {
  const target = arg ?? "";
  const title = `Outline.Move(${target})`;
  if (!COORDINATE_PATTERN.test(target)) {
    return failure(
      ctx.tree,
      title,
      `Outline.Move expects a § address for the target, for example Outline.Move(§2.1). Got "${target}".`,
    );
  }
  if (!Object.hasOwn(ctx.tree.indexByCoord, target)) {
    return failure(ctx.tree, title, `No paragraph or heading at ${target}.`);
  }
  const flat = flattenNodes(ctx.tree);
  const branch = selectedBranch(ctx, flat);
  const from = branch === undefined ? "" : (flat[branch.start]?.coordinate ?? "");
  return applyOutline(ctx.tree, title, planMove(flat, branch, target), (coordinates) =>
    `Moved ${from} to after ${target}. Now at ${coordinates[0] ?? ""}.`,
    ctx.config,
  );
};

/**
 * Doc.InjectFlaw appends a conflicting latency pair and a broken reference. Appending never moves
 * existing coordinates, but a new node can take the coordinate of an existing dangling reference,
 * which removes that BROKEN_REF flag. The command counts D dangling reference occurrences and
 * injects K = floor(D/2) + 1 copies of a "under 50 ms" requirement next to one "at 200 ms"
 * requirement. Each copy gets one flag from the anchor, and the anchor gets one per copy up to the
 * per-node cap. The broken-reference flag adds 1 more, and at most D flags can be removed, so the
 * net count rises by at least K + min(K, cap) + 1 - D. K = D + 1 keeps that above zero for any D.
 */
function injectFlawMarkdown(tree: DocumentTree): { markdown: string; target: string } {
  // A § inside a code fence is an example, not a reference, so it is not counted.
  const danglingOccurrences = flattenNodes(tree).reduce(
    (sum, node) => sum + (isCodeFence(node.rawText) ? 0 : brokenRefFlags(node.rawText, tree.indexByCoord).length),
    0,
  );
  const copies = danglingOccurrences + 1;
  for (let attempt = 0; ; attempt += 1) {
    // The target must not exist after injection. Each try has a different candidate, so this ends.
    const target = `§${99 + attempt}.99z`;
    const paragraphs = [
      ...Array.from({ length: copies }, () => "The system SHALL keep latency under 50 ms."),
      `The system SHALL keep latency at 200 ms. Retention MUST be 30 days, as noted in ${target}.`,
    ];
    const markdown = appendMarkdown(tree, paragraphs.join("\n\n"));
    const parsed = parseDocument(markdown);
    if (!Object.hasOwn(parsed.indexByCoord, target)) return { markdown, target };
  }
}

export const docInjectFlaw: CommandHandler = (ctx) => {
  const { markdown, target } = injectFlawMarkdown(ctx.tree);
  return {
    updatedTree: rebuildKeepingAudit(ctx.tree, markdown, ctx.config),
    logTitle: "Doc.InjectFlaw",
    logBody: `Appended a latency conflict pair and a broken reference to ${target}.`,
    affectedCoordinates: [],
    mutated: true,
  };
};

/**
 * Audited Markdown: every node preceded by its § anchor, then an Audit Summary table.
 * Pure. Shared by the System.Export log entry and the browser file download.
 */
export interface AuditedExport {
  markdown: string;
  nodeCount: number;
  flagCount: number;
}

export function buildAuditedExport(tree: DocumentTree, config?: AuditConfig): AuditedExport {
  const flagsById = computeAuditFlags(tree, config);
  const body = flattenNodes(tree)
    .map((node) => `<!-- ${node.coordinate} -->\n${node.rawText}`)
    .join("\n\n");
  const rows = flattenNodes(applyFlags(tree, flagsById)).flatMap((node) =>
    node.flags.map(
      (flag) =>
        `| ${node.coordinate} | ${flag.type} | ${flag.message.replace(/\|/g, "\\|")} |`,
    ),
  );
  const summary =
    rows.length > 0
      ? ["## Audit Summary", "", "| Coordinate | Flag | Message |", "| --- | --- | --- |", ...rows].join("\n")
      : "## Audit Summary\n\nNo flags.";
  return {
    markdown: `${body}\n\n${summary}\n`,
    nodeCount: flattenNodes(tree).length,
    flagCount: rows.length,
  };
}

export const systemExport: CommandHandler = (ctx) => {
  return noChange(ctx.tree, "System.Export", buildAuditedExport(ctx.tree, ctx.config).markdown);
};

/**
 * Review.Mark(§x) and Review.Clear(§x) change only the review marks, never the text. The mark stores the
 * paragraph's fingerprint, so it stops counting when that paragraph changes.
 */
function reviewCommand(token: "Review.Mark" | "Review.Clear", mark: boolean): CommandHandler {
  return (ctx, arg) => {
    const coord = arg ?? "";
    const title = `${token}(${coord})`;
    if (!COORDINATE_PATTERN.test(coord)) {
      return failure(ctx.tree, title, `${token} expects a § address such as §1.2a. Got "${coord}".`);
    }
    const node = flattenNodes(ctx.tree).find((candidate) => candidate.coordinate === coord);
    if (node === undefined) return failure(ctx.tree, title, `No paragraph or heading at ${coord}.`);
    const reviews: Record<string, string> = { ...ctx.reviews };
    if (mark) {
      reviews[coord] = reviewFingerprint(node.rawText);
      return {
        ...noChange(ctx.tree, title, `Marked ${coord} reviewed. The document text is unchanged.`),
        nextReviews: reviews,
      };
    }
    const had = Object.hasOwn(reviews, coord);
    delete reviews[coord];
    return {
      ...noChange(
        ctx.tree,
        title,
        had ? `Cleared the review mark on ${coord}. The document text is unchanged.` : `${coord} had no review mark.`,
      ),
      nextReviews: reviews,
    };
  };
}

const reviewMark = reviewCommand("Review.Mark", true);
const reviewClear = reviewCommand("Review.Clear", false);

/**
 * Review.Comment(text) adds an open comment on the one selected node. The comment stores the node's fingerprint, so it
 * shows as stale once that paragraph changes. Comments never change the text or the undo history.
 */
export const reviewComment: CommandHandler = (ctx, arg) => {
  // The section title repeats the token with its argument, as the log entry's title does, so the log view
  // strips it and the collapsed line shows "Added c1 on §1a" instead of the bare token.
  const title = `Review.Comment(${arg ?? ""})`;
  const text = (arg ?? "").trim();
  if (text === "") {
    return failure(ctx.tree, title, "Review.Comment expects the comment text, for example Review.Comment(needs a source).");
  }
  if (text.length > COMMENT_MAX_CHARS) {
    return failure(
      ctx.tree,
      title,
      `Review.Comment text is ${text.length} characters. The limit is ${COMMENT_MAX_CHARS}.`,
    );
  }
  const selected = ctx.selectedNodeIds.length === 1 ? ctx.selectedNodeIds[0] : undefined;
  const node = selected === undefined ? undefined : flattenNodes(ctx.tree).find((candidate) => candidate.id === selected);
  if (node === undefined) {
    return failure(ctx.tree, title, "Review.Comment needs one selected node. Select a heading or paragraph first.");
  }
  const comments = ctx.comments ?? [];
  const seq = nextCommentSeq(comments);
  const comment: ReviewComment = {
    id: `c${seq}`,
    coordinate: node.coordinate,
    fingerprint: reviewFingerprint(node.rawText),
    text,
    status: "open",
    seq,
  };
  return {
    ...noChange(ctx.tree, title, `Added ${comment.id} on ${node.coordinate}. The document text is unchanged.`),
    nextComments: [...comments, comment],
  };
};

/** Review.Resolve(c3) and Review.Reopen(c3) change one comment's status by id. The text never changes. */
function reviewStatusCommand(token: "Review.Resolve" | "Review.Reopen"): CommandHandler {
  const status = token === "Review.Resolve" ? "resolved" : "open";
  const done = token === "Review.Resolve" ? "Resolved" : "Reopened";
  return (ctx, arg) => {
    const id = (arg ?? "").trim();
    const title = `${token}(${id})`;
    if (!COMMENT_ID_PATTERN.test(id)) {
      return failure(ctx.tree, title, `${token} expects a comment id such as ${token}(c3). Got "${id}".`);
    }
    const comments = ctx.comments ?? [];
    const found = comments.find((comment) => comment.id === id);
    if (found === undefined) return failure(ctx.tree, title, `No review comment ${id}. Review.List shows the ids.`);
    if (found.status === status) return noChange(ctx.tree, title, `${id} is already ${status}.`);
    return {
      ...noChange(ctx.tree, title, `${done} ${id} on ${found.coordinate}. The document text is unchanged.`),
      nextComments: comments.map((comment) => (comment.id === id ? { ...comment, status } : comment)),
    };
  };
}

const reviewResolve = reviewStatusCommand("Review.Resolve");
const reviewReopen = reviewStatusCommand("Review.Reopen");

/** Review.List: the summary line, then every comment, open first. Read-only. */
export const reviewList: CommandHandler = (ctx) =>
  noChange(ctx.tree, "Review.List", renderReviewList(ctx.tree, ctx.comments ?? []));

/** Review.Export: the Markdown review summary. The web app downloads it. Read-only. */
export const reviewExport: CommandHandler = (ctx) =>
  noChange(ctx.tree, "Review.Export", buildReviewExport(ctx.tree, ctx.comments ?? []).markdown);

/** One line per hit: the § address, then the excerpt. Used by Find.Look and Link.Back. */
function formatHits(hits: readonly AddressExcerpt[]): string {
  return hits.map((hit) => `- ${hit.coordinate}  ${hit.excerpt}`).join("\n");
}

/** Find.Look(text): a literal, case-insensitive search. Empty text is an error, so it never matches everything. */
export const findLook: CommandHandler = (ctx, arg) => {
  const title = arg === undefined ? "Find.Look" : `Find.Look(${arg})`;
  const needle = (arg ?? "").trim();
  if (needle === "") {
    return failure(ctx.tree, title, "Find.Look expects the text to search for, for example Find.Look(retention).");
  }
  const hits = findLiteral(ctx.tree, needle);
  const body =
    hits.length === 0
      ? `No paragraph or heading contains "${needle}".`
      : `${hits.length} ${hits.length === 1 ? "match" : "matches"} for "${needle}".\n${formatHits(hits)}`;
  return { ...noChange(ctx.tree, title, body), affectedCoordinates: hits.map((hit) => hit.coordinate) };
};

/** Link.Back(§x): every paragraph or heading whose text refers to §x. An address that does not exist is an error. */
export const linkBack: CommandHandler = (ctx, arg) => {
  const coordinate = arg ?? "";
  const title = `Link.Back(${coordinate})`;
  if (!COORDINATE_PATTERN.test(coordinate)) {
    return failure(ctx.tree, title, `Link.Back expects a § address such as §1.2a. Got "${coordinate}".`);
  }
  if (!Object.hasOwn(ctx.tree.indexByCoord, coordinate)) {
    return failure(ctx.tree, title, `No paragraph or heading at ${coordinate}.`);
  }
  const hits = linksTo(ctx.tree, coordinate);
  const body =
    hits.length === 0
      ? `No paragraph refers to ${coordinate}.`
      : `${hits.length} ${hits.length === 1 ? "paragraph refers" : "paragraphs refer"} to ${coordinate}.\n${formatHits(hits)}`;
  return { ...noChange(ctx.tree, title, body), affectedCoordinates: hits.map((hit) => hit.coordinate) };
};

/** The full list for Help.Show with no argument, grouped by module in catalog order. */
function helpList(): string {
  const modules: string[] = [];
  for (const entry of BUILTIN_ENTRIES) {
    const module = entry.token.split(".")[0] ?? "";
    if (!modules.includes(module)) modules.push(module);
  }
  const lines = ["Core commands, grouped by module. Help.Show(Module.Action) describes one."];
  for (const module of modules) {
    lines.push("", module);
    for (const entry of BUILTIN_ENTRIES.filter((candidate) => candidate.token.startsWith(`${module}.`))) {
      lines.push(`  ${entry.token}  ${entry.description} Mutates tree: ${entry.mutatesTree ? "yes" : "no"}.`);
    }
  }
  lines.push("", `Browser only, not in this list: ${BROWSER_TOKENS.map((entry) => entry.token).join(", ")}.`);
  return lines.join("\n");
}

/** The description of one command, for Help.Show(Module.Action). */
function helpEntry(entry: CommandEntry): string {
  return [
    entry.token,
    entry.description,
    `Argument: ${entry.argument ?? "none"}.`,
    `Mutates tree: ${entry.mutatesTree ? "yes" : "no"}.`,
    `Scope: ${entry.scope}.`,
    `Example: ${entry.example ?? entry.token}`,
  ].join("\n");
}

/** Help.Show(Module.Action) or Help.Show for the full list. Takes the bare token, such as "View.Spec". */
export const helpShow: CommandHandler = (ctx, arg) => {
  const title = arg === undefined ? "Help.Show" : `Help.Show(${arg})`;
  if (arg === undefined) return noChange(ctx.tree, title, helpList());
  const name = arg.trim();
  if (name === "") {
    return failure(ctx.tree, title, "Help.Show expects Module.Action, for example Help.Show(View.Spec). With no argument it lists every command.");
  }
  const entry = BUILTIN_ENTRIES.find((candidate) => candidate.token === name);
  if (entry === undefined) {
    return failure(ctx.tree, title, `No core command named ${name}. Help.Show with no argument lists them all.`);
  }
  return noChange(ctx.tree, title, helpEntry(entry));
};

/** Tool.Check: checks the System.Tool pad. Only the browser knows the pad, so the MCP server does not run it. */
export const toolCheck: CommandHandler = (ctx) => {
  const title = "Tool.Check";
  if (ctx.padText === undefined) {
    return failure(ctx.tree, title, "Tool.Check reads the System.Tool pad, so it runs in the browser.");
  }
  return noChange(ctx.tree, title, renderToolCheck(checkToolText(ctx.padText, BUILTIN_REGISTRY)));
};

const BUILTIN_ENTRIES: readonly CommandEntry[] = [
  readCommand(
    { token: "Doc.Stats", scope: "Full Doc", description: "Count headings, body paragraphs, words, and open flags. Never changes the text." },
    (tree) => {
      const nodes = flattenNodes(tree);
      const headings = nodes.filter((node) => node.role === "Heading").length;
      const words = nodes.reduce((sum, node) => {
        const text = node.rawText.replace(/^#+\s*/, "").trim();
        return sum + (text === "" ? 0 : text.split(/\s+/).length);
      }, 0);
      const flags = nodes.reduce((sum, node) => sum + node.flags.length, 0);
      return `${headings} headings, ${nodes.length - headings} paragraphs, ${words} words, ${flags} flags.`;
    },
  ),
  { token: "View.Spec", mutatesTree: false, scope: "Full Doc", argument: "one of a, h, f, u, r", example: "View.Spec(u)", description: "Switch the View-Spec filter. View.Spec(a) also clears the View.Level clip. Any View.Spec turns off View.Brief.", handler: viewSpec },
  { token: "View.Level", mutatesTree: false, scope: "Full Doc", argument: "a positive heading depth n", example: "View.Level(1)", description: "Clip the view to heading depth n, as NLS level clipping does. Combines with the active view code. Turns off View.Brief.", handler: viewLevel },
  { token: "View.Brief", mutatesTree: false, scope: "Full Doc", argument: "sentences per section n, default 2", example: "View.Brief(2)", description: "Excerpt view. Keeps up to n whole sentences per section (default 2), picked by RFC 2119 keyword, then numbers and definitions, then heading words. Each sentence shows its § address. Never changes the text.", handler: viewBrief },
  { token: "Spec.Ledger", mutatesTree: false, scope: "Full Doc", argument: "sentences per section n, default 2", example: "Spec.Ledger(2)", description: "Lists every sentence with an RFC 2119 keyword: address, modal, condition, and whether View.Brief(n) keeps it. Never changes the text.", handler: specLedger },
  { token: "Review.Mark", mutatesTree: false, scope: "Coordinate", argument: "a § address", example: "Review.Mark(§4.3a)", description: "Mark one § paragraph reviewed. The mark is kept outside the text and stops counting when that paragraph changes.", handler: reviewMark, needsWorkbench: true },
  { token: "Review.Clear", mutatesTree: false, scope: "Coordinate", argument: "a § address", example: "Review.Clear(§4.3a)", description: "Remove the review mark from one § paragraph. The text is unchanged.", handler: reviewClear, needsWorkbench: true },
  { token: "Review.Comment", mutatesTree: false, scope: "Selection node", argument: "the comment text, up to 2000 characters", example: "Review.Comment(needs a source)", description: "Add an open comment to the one selected paragraph or heading. It shows in the margin, and it is marked stale when that paragraph changes. The text is unchanged.", handler: reviewComment, needsWorkbench: true },
  { token: "Review.Resolve", mutatesTree: false, scope: "Review comments", argument: "a comment id such as c3", example: "Review.Resolve(c3)", description: "Mark one review comment resolved. The comment stays in the list. The text is unchanged.", handler: reviewResolve, needsWorkbench: true },
  { token: "Review.Reopen", mutatesTree: false, scope: "Review comments", argument: "a comment id such as c3", example: "Review.Reopen(c3)", description: "Mark one resolved review comment open again. The text is unchanged.", handler: reviewReopen, needsWorkbench: true },
  { token: "Review.List", mutatesTree: false, scope: "Review comments", example: "Review.List", description: "List every review comment, open first, with its id, § address and status. Marks a comment stale when its paragraph changed, or orphaned when its address no longer exists.", handler: reviewList, needsWorkbench: true },
  { token: "Review.Export", mutatesTree: false, scope: "Review comments", example: "Review.Export", description: "Write a Markdown review summary: open and resolved comments, each with its § address and the first sentence of its paragraph. The web app downloads it as augeron-review.md.", handler: reviewExport, needsWorkbench: true },
  { token: "Spec.Audit", mutatesTree: false, scope: "Selection or Full Doc", description: "Flag contradictions, broken references, unverified claims, and vague terms. With a selection, checks the selected nodes and the subtree of any selected heading. Other nodes keep their flags.", handler: specAudit },
  { token: "Spec.Tighten", mutatesTree: true, scope: "Selection or Full Doc", description: "Strip filler phrases such as \"it is important to note that\", \"basically\", and \"very\", and rewrite \"in order to\" as \"to\". Modal verbs are never changed.", handler: specTighten },
  { token: "Cite.Verify", mutatesTree: false, scope: "Selection or Full Doc", description: "Check § references and citations. With a selection, checks the selected nodes and the subtree of any selected heading. Other nodes keep their flags.", handler: citeVerify },
  { token: "Outline.ExtractTasks", mutatesTree: false, scope: "Selection or Full Doc", description: "Extract a prioritized task checklist.", handler: outlineExtractTasks },
  { token: "Outline.Promote", mutatesTree: true, scope: "Selection heading branch", description: "Move the selected heading and every heading under it up one level, removing one #. Fails on H1.", handler: outlinePromote },
  { token: "Outline.Demote", mutatesTree: true, scope: "Selection heading branch", description: "Move the selected heading and every heading under it down one level, adding one #. Fails if any of them is already H6.", handler: outlineDemote },
  { token: "Outline.Move", mutatesTree: true, scope: "Selection node or branch", argument: "a § address for the target", example: "Outline.Move(§2.1)", description: "Move the selected heading or paragraph, with everything under it, to just after the target. A heading target means its whole subtree. Heading levels stay the same, so the tree follows from them.", handler: outlineMove },
  { token: "Doc.InjectFlaw", mutatesTree: true, scope: "Full Doc", description: "Demo helper: inject a conflict and a broken reference.", handler: docInjectFlaw },
  { token: "System.Undo", mutatesTree: true, scope: "History Stack", description: "Restore the previous snapshot.", control: "undo" },
  { token: "System.Redo", mutatesTree: true, scope: "History Stack", description: "Reapply the last undone snapshot.", control: "redo" },
  { token: "System.ClearLog", mutatesTree: false, scope: "System.Log", description: "Clear log entries, keeping the welcome block.", control: "clearLog" },
  { token: "System.Export", mutatesTree: false, scope: "Full Doc", description: "Export Markdown with § anchors and an audit summary.", handler: systemExport },
  { token: "Find.Look", mutatesTree: false, scope: "Full Doc", argument: "the text to find, matched ignoring case", example: "Find.Look(retention)", description: "Acme-style Look. Lists every paragraph and heading that contains the text, with its § address and an excerpt. Never changes the text.", handler: findLook },
  { token: "Link.Back", mutatesTree: false, scope: "Full Doc", argument: "a § address", example: "Link.Back(§4.3a)", description: "Lists every paragraph and heading that refers to the § address, with an excerpt. Never changes the text.", handler: linkBack },
  { token: "Help.Show", mutatesTree: false, scope: "Command Catalog", argument: "a Module.Action token, or none for the full list", example: "Help.Show(Find.Look)", description: "Describes one command: what it does, its argument, whether it changes the tree, and an example. With no argument, lists every command by module.", handler: helpShow },
  { token: "Tool.Check", mutatesTree: false, scope: "System.Tool pad", description: "Checks every line of the System.Tool pad. Each token and -> pipeline must parse and name a known command. Reports what each line reads and whether it changes the tree. Never runs the pad.", handler: toolCheck, needsWorkbench: true },
  { token: "System.History", mutatesTree: false, scope: "System.Log", description: "Lists the core commands that ran this session, one per line. In the browser it also appends them to System.Tool as a block you can click to run again. Never changes the text.", control: "history", needsWorkbench: true },
];

export const BUILTIN_REGISTRY: CommandRegistry = createRegistry(BUILTIN_ENTRIES);

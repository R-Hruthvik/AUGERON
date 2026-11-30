/**
 * Builds the Augeron MCP server with its five tools registered. Kept apart from the stdio entry point so
 * tests can connect a client to it through an in-memory transport.
 */
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import {
  PARSE_DOCUMENT_DESCRIPTION,
  PATCH_NODE_DESCRIPTION,
  PROJECT_VIEW_SPEC_DESCRIPTION,
  RUN_PIPELINE_DESCRIPTION,
  VERIFY_AUDIT_DESCRIPTION,
  buildResponse,
  parseDocumentInput,
  parseDocumentOutput,
  parseDocumentTool,
  patchNodeInput,
  patchNodeOutput,
  patchNodeTool,
  projectViewSpecInput,
  projectViewSpecOutput,
  projectViewSpecTool,
  runPipelineInput,
  runPipelineOutput,
  runPipelineTool,
  verifyAuditInput,
  verifyAuditOutput,
  verifyAuditTool,
} from "./tools.js";

/** Every tool is a pure function of its input, so each one is read-only and idempotent and reaches no outside system. */
const READ_ONLY_HINTS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

export function createServer(): McpServer {
  const server = new McpServer({ name: "augeron", version: "0.1.0" });

  server.registerTool(
    "augeron_parse_document",
    {
      title: "Parse NLS document",
      description: PARSE_DOCUMENT_DESCRIPTION,
      inputSchema: z.object(parseDocumentInput),
      outputSchema: z.object(parseDocumentOutput),
      annotations: { title: "Parse NLS document", ...READ_ONLY_HINTS },
    },
    (input) => buildResponse(parseDocumentTool(input)),
  );

  server.registerTool(
    "augeron_project_viewspec",
    {
      title: "Project a View-Spec",
      description: PROJECT_VIEW_SPEC_DESCRIPTION,
      inputSchema: z.object(projectViewSpecInput),
      outputSchema: z.object(projectViewSpecOutput),
      annotations: { title: "Project a View-Spec", ...READ_ONLY_HINTS },
    },
    (input) => buildResponse(projectViewSpecTool(input)),
  );

  server.registerTool(
    "augeron_run_pipeline",
    {
      title: "Run an Oberon pipeline",
      description: RUN_PIPELINE_DESCRIPTION,
      inputSchema: z.object(runPipelineInput),
      outputSchema: z.object(runPipelineOutput),
      annotations: { title: "Run an Oberon pipeline", ...READ_ONLY_HINTS },
    },
    async (input) => buildResponse(await runPipelineTool(input)),
  );

  server.registerTool(
    "augeron_patch_node",
    {
      title: "Replace one paragraph or heading",
      description: PATCH_NODE_DESCRIPTION,
      inputSchema: z.object(patchNodeInput),
      outputSchema: z.object(patchNodeOutput),
      annotations: { title: "Replace one paragraph or heading", ...READ_ONLY_HINTS },
    },
    (input) => buildResponse(patchNodeTool(input)),
  );

  server.registerTool(
    "augeron_verify_audit",
    {
      title: "Verify an audit",
      description: VERIFY_AUDIT_DESCRIPTION,
      inputSchema: z.object(verifyAuditInput),
      outputSchema: z.object(verifyAuditOutput),
      annotations: { title: "Verify an audit", ...READ_ONLY_HINTS },
    },
    (input) => buildResponse(verifyAuditTool(input)),
  );

  return server;
}

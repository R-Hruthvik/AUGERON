import { describe, expect, it } from "vitest";
import { shouldAuditDocument } from "../src/documentScope.js";

function doc(scheme: string, languageId = "markdown") {
  return { uri: { scheme }, languageId };
}

describe("shouldAuditDocument", () => {
  it("audits a saved Markdown file and an unsaved Markdown buffer", () => {
    expect(shouldAuditDocument(doc("file"))).toBe(true);
    expect(shouldAuditDocument(doc("untitled"))).toBe(true);
  });

  it("skips the git: side of a diff, so its findings do not appear twice", () => {
    expect(shouldAuditDocument(doc("git"))).toBe(false);
  });

  it("skips other virtual schemes", () => {
    expect(shouldAuditDocument(doc("vscode-notebook-cell"))).toBe(false);
    expect(shouldAuditDocument(doc("output"))).toBe(false);
  });

  it("skips files that are not Markdown", () => {
    expect(shouldAuditDocument(doc("file", "plaintext"))).toBe(false);
    expect(shouldAuditDocument(doc("file", "json"))).toBe(false);
  });
});

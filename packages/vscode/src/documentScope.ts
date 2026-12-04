/** The language Augeron audits. */
export const MARKDOWN_LANGUAGE_ID = "markdown";

/**
 * True for a Markdown document that Augeron should audit. Only real files and unsaved buffers qualify. Virtual documents,
 * such as the git: side of a diff, are skipped so their findings do not appear twice.
 */
export function shouldAuditDocument(doc: { readonly uri: { readonly scheme: string }; readonly languageId: string }): boolean {
  if (doc.languageId !== MARKDOWN_LANGUAGE_ID) return false;
  return doc.uri.scheme === "file" || doc.uri.scheme === "untitled";
}

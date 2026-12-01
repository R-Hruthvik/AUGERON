import { describe, it, expect } from "vitest";
import { computeAuditFlags, flattenNodes, parseDocument, tightenText } from "../src/index.js";
import { smellFlags } from "../src/analyzers/smells.js";

const R2 = "INCOSE R2";

/** REQUIREMENT_SMELL messages for one node's text. */
function smells(text: string): string[] {
  return smellFlags(text).map((flag) => flag.message);
}

/** The R2 passive messages for one node's text. */
function passiveOf(text: string): string[] {
  return smells(text).filter((message) => message.startsWith(R2));
}

describe("INCOSE R2 passive voice with no actor", () => {
  it("flags SHALL be followed by a participle with no actor", () => {
    expect(passiveOf("Expired sessions SHALL be terminated.")).toEqual([
      'INCOSE R2 passive "be terminated": name who acts.',
    ]);
  });

  it("does not flag when a by-phrase names the actor", () => {
    expect(passiveOf("Expired sessions SHALL be terminated by the gateway.")).toEqual([]);
  });

  it("does not flag a by-phrase that starts with a link or bracket", () => {
    expect(passiveOf("Keys SHALL be rotated by [the vault](docs/vault.md) monthly.")).toEqual([]);
  });

  it("does not flag a by-phrase that comes after the participle, later in the sentence", () => {
    expect(passiveOf("Expired sessions SHALL be terminated after 30 minutes by the gateway.")).toEqual([]);
  });

  it("does not flag a by-phrase that starts with a bracketed link, as an actor", () => {
    expect(passiveOf("Keys SHALL be rotated by [Conformance Tests](docs/tests.md).")).toEqual([]);
  });

  it.each(["default", "design", "convention", "contract", "policy", "hand"])(
    'still flags when "by %s" follows the participle, because it names no actor',
    (word) => {
      expect(passiveOf(`Sessions SHALL be terminated by ${word}.`)).toEqual([
        'INCOSE R2 passive "be terminated": name who acts.',
      ]);
    },
  );

  it('does not flag "be able"', () => {
    expect(passiveOf("The client SHALL be able to retry.")).toEqual([]);
  });

  it("flags SHALL NOT or MUST NOT followed by a participle", () => {
    expect(passiveOf("Keys MUST NOT be written to disk.")).toEqual(['INCOSE R2 passive "be written": name who acts.']);
  });

  it("flags an irregular participle", () => {
    expect(passiveOf("Logs SHALL be kept for 90 days.")).toEqual(['INCOSE R2 passive "be kept": name who acts.']);
  });

  it.each(["shown", "led", "cut", "let", "sent"])("flags the irregular participle %s", (word) => {
    expect(passiveOf(`Reports SHALL be ${word} daily.`)).toEqual([`INCOSE R2 passive "be ${word}": name who acts.`]);
  });

  it("flags a lowercase shall, because the modal gate counts it", () => {
    expect(passiveOf("Expired sessions shall be terminated.")).toEqual([
      'INCOSE R2 passive "be terminated": name who acts.',
    ]);
  });

  it("flags uppercase BE", () => {
    expect(passiveOf("Logs SHALL BE kept for 90 days.")).toEqual(['INCOSE R2 passive "be kept": name who acts.']);
  });

  it("flags be treated as, because only the listed fixed phrases are excluded", () => {
    expect(passiveOf("Each token SHALL be treated as secret.")).toEqual([
      'INCOSE R2 passive "be treated": name who acts.',
    ]);
  });

  it.each([
    ["The service SHALL be based on the spec.", "be based on"],
    ["The parser SHALL be used to read config.", "be used to"],
    ["The client SHALL be required to log in.", "be required to"],
    ["The client SHALL be allowed to retry.", "be allowed to"],
    ["The client SHALL be expected to retry.", "be expected to"],
    ["The client SHALL be supposed to retry.", "be supposed to"],
    ["The client SHALL be interested in updates.", "be interested"],
    ["The client SHALL be aware of limits.", "be aware"],
    ["The client SHALL be compliant with RFC 9110.", "be compliant"],
  ])("does not flag the fixed phrase in %j (%s)", (sentence) => {
    expect(passiveOf(sentence)).toEqual([]);
  });

  it("does not flag a participle-looking word that is not a participle", () => {
    expect(passiveOf("The retry count SHALL be between 1 and 5.")).toEqual([]);
    expect(passiveOf("The port SHALL be open.")).toEqual([]);
  });

  it("does not flag a sentence with no modal", () => {
    expect(passiveOf("Expired sessions are terminated.")).toEqual([]);
  });

  it("does not flag SHOULD, MAY, or uppercase WILL", () => {
    expect(passiveOf("Logs SHOULD be kept for 90 days.")).toEqual([]);
    expect(passiveOf("Logs MAY be kept for 90 days.")).toEqual([]);
    expect(passiveOf("Logs WILL be kept for 90 days.")).toEqual([]);
  });

  it("ignores a passive phrase inside a code span", () => {
    expect(smells("Use `Expired sessions SHALL be terminated.` as an example.")).toEqual([]);
  });

  it("keeps every R2 message under 70 characters", () => {
    const sentences = [
      "Expired sessions SHALL be terminated.",
      "Keys MUST NOT be written to disk.",
      "Logs SHALL be kept for 90 days.",
      "Reports SHALL be sent daily.",
    ];
    for (const sentence of sentences) {
      for (const message of passiveOf(sentence)) {
        expect(message.length).toBeLessThan(70);
      }
    }
  });

  it("is not changed by Spec.Tighten", () => {
    const sentence = "Expired sessions SHALL be terminated.";
    expect(tightenText(sentence)).toBe(sentence);
  });

  it("is hidden by augeron-disable-next REQUIREMENT_SMELL", () => {
    const md = [
      "# A",
      "",
      "<!-- augeron-disable-next REQUIREMENT_SMELL -->",
      "",
      "Expired sessions SHALL be terminated.",
      "",
      "Keys MUST NOT be written to disk.",
      "",
    ].join("\n");
    const tree = parseDocument(md);
    const flags = computeAuditFlags(tree);
    const nodes = flattenNodes(tree);
    const first = nodes.find((node) => node.rawText.startsWith("Expired"));
    const second = nodes.find((node) => node.rawText.startsWith("Keys"));
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    expect(flags.get(first?.id ?? "")).toEqual([]);
    expect((flags.get(second?.id ?? "") ?? []).map((flag) => flag.message)).toEqual([
      'INCOSE R2 passive "be written": name who acts.',
    ]);
  });
});

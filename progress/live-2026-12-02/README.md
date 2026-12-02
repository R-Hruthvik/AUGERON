# Live test, 2026-12-02

Index of the live evaluation of Augeron. Start with `EVALUATION.md`.

| File | What it holds |
|---|---|
| `EVALUATION.md` | Two-reviewer report: live test summary, per-user verdicts, expert and examiner scorecards, top 10 issues, strengths, and where the testers may be unfair. |
| `web.md` | First-time user test of the web workbench in headless Chrome: entry, commands, edit and paste, keyboard, robustness, mobile, axe. |
| `engine.md` | Engine test on 11 public specs: per-file results, precision (sampled and in-scope), recall on 12 injected defects, noise, determinism, scale. |
| `integrations.md` | Fresh clone quickstart, released MCPB bundle (sha256 check), MCP stdio calls, headless Kiro CLI run, `augeron check` CLI cases, Crew gate cases. |
| `custom-spec.md` | Planted payments spec with contradictions and broken refs, used for the web test. |
| `probe-contra.md` | Four same-subject conflicts across two sections, used to probe contradiction detection. |
| `recall-injected.md` | The k8s-1412 KEP copy with 12 injected defects, used for the recall test. |
| `shots/web-01-entry.png` | Entry veil at 1440×813. |
| `shots/web-02-workbench.png` | Workbench after the first Spec.Audit, desktop. |
| `shots/web-03-help.png` | Help output and a CONTRADICTION flag on §2.1b, desktop. |
| `shots/web-04-kep-audit.png` | KEP template pasted and audited (125 nodes). |
| `shots/web-05-mobile.png` | Workbench at 390×844. |

Corpus specs (11 public documents, 70,081 words) are in `/tmp/live/specs/`, outside the repo. They are not committed. The engine test also referenced `out/` and `recall/` directories in `/tmp`, also not committed.

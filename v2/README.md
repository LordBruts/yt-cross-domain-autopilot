# YT Autopilot v2: AI × Radiography in the GymRamp style

A weekly, evidence-based video about AI and radiography: GymRamp's HyperFrame boards, a radiography
brand ("AI × RADIOGRAPHY"), a claim gate that refuses fabrication, a free storyboard pre-check, a
human approval email, then a **private** YouTube upload.

- Spec: [../SPEC-gymramp-style.md](../SPEC-gymramp-style.md). Plan: [../PLAN-gymramp-style.md](../PLAN-gymramp-style.md).
- Build record, every ruling and every live test: [LEDGER.md](LEDGER.md).
- **Live since 2026-10-30.** The old `YT Cross-Domain Autopilot — AI × Radiology` (`vFoTYNEVvcJ0I399`)
  is deactivated and kept.

## Workflows (local n8n, `config/deployed.json`)

| Workflow | Id | Nodes | Active | Role |
|---|---|---|---|---|
| YT · Autopilot | `dUqf7SNAtGbDDqv1` | 45 | yes | Fridays 09:00 Africa/Lagos; the orchestrator |
| YT · Pick Topic | `enpUTWh2WDhaHCHy` | 9 | yes | topic from the content-engine archive, no repeat within 12 weeks |
| YT · Research Topic | `3EVhAXPS8cCbNSHo` | 11 | yes | Europe PMC + news archive → evidence pack with APA citations |
| YT · Evidence Analysis | `Jiy7iq62H3JMeYp3` | 7 | yes | relevance, angle, produce or not (≥ 3 relevant sources) |
| YT · Build Script | `c3UVrLGfL09Lpp4I` | 43 | yes | writer → gate → revision → judge → editor rewrite → storyboard pre-check → pacing rewrite |
| YT · Produce Video | `5Yh0o00K6WgtQAEH` | 11 | yes | POST /video/jobs on the shared worker (8101), poll, QA retries |
| YT · Upload | `9MV1G4uJ4KqFlHqH` | 8 | yes | native YouTube node, private, thumbnail best-effort |
| YT · Error Handler | `kq22FX0zNHajbbAI` | 3 | no (not needed) | "Production stopped" email |

Sub-workflows have only Execute Workflow triggers: active means *publishable*, never self-firing. n8n
refuses to activate the orchestrator while any of them is unpublished.

## Flow

```
Fri 09:00 → Config → Pick Topic → Create Video (yt_autopilot DB)
  → Research → Analysis ──(not enough evidence)──► "Not produced" email
  → Build Script:
       Write Script → Claim Gate ──blocked──► Revise Script → Claim Gate · Retry ──blocked──► (blocked)
       → Judge Script (other vendor) ──"fix" findings──► Revise · Editor → Claim Gate · Editor → Judge · Recheck
       → Finalize → Storyboard Precheck (worker, free) ──problems──► Revise · Pacing → gate → pre-check
       → Return Script
     ──blocked──► "Needs changes before production" email (no voice credits spent)
  → Save Script → Produce Video (pre-check → ElevenLabs + Scribe → storyboard → render → QA,
       up to 3 attempts, narration reused across attempts)
  → Review email (preview attached, form link on the ngrok domain, login "reviewer";
       if the preview cannot be downloaded, the same email goes out without it)
  → Wait For Decision (up to 6 days)
       approve → Upload (private) → "Uploaded" email
       changes / regenerate → next version or re-render
       expired → "Review expired" email
```

## Decisions worth knowing

- **Length:** 340–380 narration words (≈ 2½ min). The gate allows up to 418, which still fits the
  3,000-character voice cap at the measured 7 characters a word.
- **Intro:** at most 30 words, no figures, ending in a "what…, why…, and how…" roadmap. The title page
  holds while it is spoken.
- **Takeaways:** at most 15 words, no markers, no figures. They are read aloud word for word as the
  recap; the sections carry the citations.
- **Figures are written in digits** so the gate can check them; spelled-out ones ("thirty percent",
  "doubled", "one in five") are blocked uncited all the same.
- **Citations:** at least 3 different sources; markers `[E01]` (studies) and `[N01]` (news) only. The
  reference list is computed from the evidence rows, so an invented reference cannot exist.
- **The judge never blocks.** Its "fix" findings get one rewrite, which must pass the gate again;
  everything else goes to the reviewer under "Statements worth a second look".
- **Visuals come from sentence forms.** The storyboard draws a list, a study card, a contrast chip, a
  "That means" link or a do/don't pair only for sentences in those forms. The writer is taught them,
  and the free pre-check refuses a section that would show plain text only.
- **No overall execution timeout** (`-1`). See the traps.
- **Uploads stay private.** The ElevenLabs free tier grants no commercial rights.
- **No `<` or `>` reaches YouTube.** Study titles carry them ("<5 mSv"); the description library swaps
  them for ‹ ›.

## Traps found while building (all have tests)

- **A wait-tracker resume keeps the original start time.** n8n cancels a resumed run at once if
  `executionTimeout` has elapsed, so with 3600 s an unanswered review was cancelled silently at
  day 6. A form approval is not affected. Proven with executions 811/812.
- **`$('X').first()` with no argument reads the output that links X to the current node.** If that
  link is an error output, it is empty on success (execution 796). Use `first(0)`; test-wiring scans for it.
- **CTEs share one snapshot.** `Upsert Sources` could not see its own inserts, so every new source lost
  its id. New ids now come from `RETURNING`.
- **QA retries re-voiced the script** (up to 3 × ~2,700 credits). The worker now reuses an earlier
  attempt's narration when the text and voice settings hash the same.
- **The storyboard refused still screens after the voice was paid for.** The worker now runs the same
  check on estimated timings first, for free (`POST /video/jobs/precheck`).
- **captions_visible** failed short captions on the dark title (34–43 changed pixels against a 54-pixel
  bar). It is now an absolute 12-pixel floor; no-caption noise measured 0.
- **The reviser, told to "keep the structure", rewrote a fine intro.** Both rewrite steps now carry
  the writer's full rules.
- **`continueRegularOutput` on a download is not a fallback for an email attachment.** The Gmail node
  throws on a missing binary, so a failed preview download used to cost the whole review (found by
  the final review). Download Preview now has an error output to a no-attachment review email.

## Running things

```bash
node v2/scripts/build-workflows.js          # regenerate the 8 *.workflow.json
node v2/scripts/deploy.js                   # upload (attaches credentials), never activates
node v2/scripts/deploy.js --verify          # read back; "ACTIVE" lines are expected when live
node v2/scripts/test-subworkflow.js         # live: topic → script on webhook copies (OpenRouter cents)
node v2/scripts/run-once.js                 # live: one full run now (spends credits); --restore after
node v2/scripts/reset-form-password.js      # new review password, in place (YT_FORM_PASSWORD env)
```

Offline suites: `test-guards.js`, `test-code.js`, `test-gate.js`, `test-wiring.js`, `sh test-schema.sh`.
The shared worker: `python -m unittest discover -s tests` in `gymramp-course-factory-hyperframe/worker`
(run with `VIDEO_JOBS` unset), plus `tests/video-production` there.

## Verification status (2026-10-31)

| Check | Result |
|---|---|
| Offline suites | all pass (guards, code, gate, wiring, schema); worker 70/70; video-production 106/106 |
| n8n validate | 8/8 valid, 0 errors, 0 warnings |
| Live research → script | passes, including the judge rewrite and the pacing rewrite |
| Voiced render | ElevenLabs + Scribe, QA pass (render ≈ 95 s for a 3-minute video) |
| Full run | execution 804: review email → approval → private upload `idv2n95MG8M` → "Uploaded" email |
| Review expiry at day 6 | fixed by reasoning and probe; not yet observed on a real 6-day wait |
| Final whole-build review | 0 critical; 3 important fixed test-first and deployed (preview fallback, spelled-out figures, `<` `>`); 12 minors deferred in [LEDGER.md](LEDGER.md) |
| Review without a preview | wiring test and live read-back only; not yet run in a real execution |

## Known limits

- Fewer study cards than GymRamp's own videos when a topic has few population-level studies.
- Takeaways render as plain lines. GymRamp's recap has a BUT chip and a role checklist.
- No radiography-specific infographics yet (sensitivity/specificity bars, a workflow pipeline, dose
  markers). That is a change to GymRamp's shared planner.
- `deploy.js --verify` reports every live workflow as a PROBLEM ("ACTIVE"), so it exits 1 while the
  pipeline is live. Read the lines rather than the exit code.
- The worker code is built into the `gymramp-hf-video-worker` image (rebuilt 2026-12-19). After
  changing `worker/*.py`, rebuild the image: changes made with `docker cp` are lost when the
  container is recreated.

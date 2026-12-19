# Spec: YT Autopilot rebuilt the GymRamp way

**Status:** draft for review. Nothing in it is built.
**Date:** 2026-10-30
**Workflow:** `YT Cross-Domain Autopilot — AI × Radiology` (`vFoTYNEVvcJ0I399`), active, weekly 09:00 Lagos.
**Model:** GymRamp AI Course Factory, HyperFrame build (`workflows/gymramp-course-factory-hyperframe`).

## 1. Intent

**What you asked for:** the YouTube videos should follow GymRamp's structure and patterns,
specifically the HyperFrame style. They should still be about AI and radiography, and stay about
the current length.

**Decisions made with you on 2026-10-30:**

| Topic | Decision |
|---|---|
| Video style | GymRamp **HyperFrame** faceless boards: pages that build while the narration speaks, two-word captions burned in last |
| Facts | **Both** Europe PMC studies (GymRamp's research step) **and** the Radiography engine's news archive (the Autopilot's current grounding) |
| Publishing | **You approve every video** from a review email before anything goes to YouTube |
| Brand | **Its own radiography colour set**, with GymRamp's layouts, motion and typography |
| Renderer | **Shared** with GymRamp: the existing `gymramp-hf-video-worker` (port 8101) |
| Length | About 3 minutes, as now (GymRamp's sample runs 160 s) |

**Assumptions, not yet confirmed by you:**
- The schedule stays weekly at 09:00 Lagos.
- Uploads stay **private** after approval, because of the licensing in 5.4.
- GymRamp's course-only outputs (PowerPoint, worksheet, quiz, exam, LMS) are not part of a
  YouTube video.

**Success looks like:**
- A weekly email with a ~3-minute video in GymRamp's visual style, about AI × radiography.
- Every on-screen claim and narrated statistic traces to a stored source.
- The video ends on a sources page.
- One click approves it, and it uploads.
- Nothing reaches YouTube without that click.

## 2. What exists today, and the gap

| | YT Autopilot now | GymRamp HyperFrame |
|---|---|---|
| Facts | News archive (`content_engine`) plus competitor YouTube transcripts | Europe PMC + ClinicalTrials.gov evidence pack, `[E03]` markers |
| Script | One LLM call, then an editorial gate (regex) and a judge from a different vendor | Writers cite markers only, then the Citation & Claim Gate (zero LLM calls) |
| Picture | Pexels stock clips plus ASS karaoke captions, via ffmpeg in `yt-media-worker` (8099) | Designed motion-graphics boards, rendered by HyperFrames |
| Review | None; uploads private automatically | HTML review email, then a Wait form: Approve / Request changes / Regenerate video |
| Records | None per video | Postgres: sources, versions, claims, assets, reviews, renders |

**The gap that matters most:** GymRamp's own n8n pipeline does **not** produce the HyperFrame
video yet.
- `GymRamp HF · Produce Media` calls `POST /courses/render`, which makes the plain slide video
  (Pillow frames plus narration).
- The HyperFrame samples were made by hand inside the worker:
  `storyboard/build.py → rendering/run_job.py` (build → lint → render → timeline → QA).
- Nothing exposes that chain over HTTP.

**So the first piece of work is a job API around it on the 8101 worker.** GymRamp can then use
the same API.

## 3. The pipeline

Sub-workflows follow GymRamp's split. Each one is small, typed, and testable in isolation with
`test-subworkflow.js`.

```
YT · Autopilot (main)
  Weekly 09:00 → Config → Create Video (videos + video_versions v+1)
  → [YT · Pick Topic]       news archive → one AI × radiography topic + its archive items
  → [YT · Research Topic]   Europe PMC → ranked evidence pack, upserted into sources
  → [YT · Evidence Analysis] enough to make a video?
        no  → Record Not Produced → Email "No video this week"            (nothing else spent)
  → [YT · Build Script]     sections + YouTube title/description → Claim Gate
        blocked → Email "Needs changes before production"                (no voice credits)
  → [YT · Produce Video]    narration → HyperFrame render on 8101 → video QA (≤ 3 attempts)
        QA failed after 3 → Email "Video held for manual review"
  → Mark In Review → Email "Ready for your review" → Wait (form, basic auth, ≤ 6 days)
  → Normalize Decision → Record Review
        Approve            → [YT · Upload] → Email "Uploaded"
        Request changes    → Record → Email confirms; version closed, no upload
        Regenerate video   → back to [YT · Produce Video] only, same review gate
        Wait timed out     → Record "expired" → Email; no upload
  every fallible node's error output → Mark Failed → Email "Production stopped"
  anything that escapes → YT · Error Handler workflow
```

### 3.1 Pick Topic
- Reuses the existing `Postgres · Content Memory` query, which already has the right guards:
  - it always returns one row;
  - it balances 8 AI items with 8 radiography items;
  - it allows at most 3 items per outlet;
  - it skips items marked "no concrete findings".
- One structured LLM call picks one intersection topic and the archive items that support it.
  Its output is checked against a JSON Schema.
- **Dropped:** the YouTube channel search, the batch statistics call and the transcript fetch. That
  research fed competitor title formulas into the writer, which led to the made-up claims in
  execution 654. It is also intermittently IP-blocked. YouTube quota per run falls from about 2,151
  units to about 1,650.
- **Repeat guard:** a topic used in the last 12 weeks (`videos.topic_key`) is excluded.

### 3.2 Research Topic
- Copies GymRamp's Research Topic pattern:
  - a planner writes Europe PMC queries;
  - one `search?resultType=core` call per query, which returns the abstract, DOI, PMID, PMCID,
    publication type and the open-access flag;
  - results are ranked, and deduplicated on DOI, PMID or NCT id
    (`INSERT … ON CONFLICT DO NOTHING RETURNING`).
- **Evidence pack:** each study gets a marker `[E01]`…, and each archive item `[N01]`…. Every
  marker carries a citation line, a URL, a year and a type.
- ClinicalTrials.gov is **not** used. Trial registrations are rarely the story on this channel.
  It can be added later as a switch.

### 3.3 Evidence Analysis
- Follows GymRamp's analyst: the model proposes, and code applies the policy.
- **Produce** only when at least `min_relevant_sources` (default 3) items are relevant, including
  at least one study. Otherwise record "not produced" and send a short email that names the topic
  and why.

### 3.4 Build Script
**Writer output** (JSON Schema, auto-fix parser):

| Part | Contents |
|---|---|
| Title page | Video title and a one-line subtitle |
| 5–7 sections | Each has `title`, `bullets[]` (on-screen fragments), `notes` (the narration) and `refs[]` |
| Takeaways | Key takeaways and their narration |
| YouTube metadata | `seo.title` (< 60 characters), `seo.description`, `seo.tags[]` |

- That is the shape of GymRamp's `CoursePackage.slides`, so the storyboard code takes it unchanged.
- **Target length:** 340–380 narration words, about 2½ minutes; the gate allows up to 418, which still fits the 3,000-character voice cap at 7 characters a word. (Was 430–470, which assumed ~6 characters a word; the first live script measured 7.0, so 470 words came to ~3,300 characters, over the 3,000 voice cap. Changed 2026-10-30, then to 340–380 after a 439-word script passed the length check and failed the budget.)
- **The Claim Gate is one Code node with zero LLM calls.** It combines:
  - GymRamp's checks: `UNKNOWN_MARKER`, `FREETEXT_CITATION`, `UNCITED_STATISTIC`, cure and
    "clinically proven" language, `INVENTED_EXPERIENCE`, and the narration budget;
  - the Autopilot's fabrication checks: invented percentages, first-person deployment stories,
    measured outcomes, and radiologist used where the audience is radiographers.
- **References are computed** from source rows and renumbered by first appearance.
- **Every narration sentence** is stored in `claims` with its markers.
- **The judge (a different vendor) stays as a second layer.** Its findings are advisory and are
  shown in the review email.
- **A blocked script spends no voice credits.** One automatic revision round is allowed, as now.
  After that, the "Needs changes" email goes out.
- **The parse step tolerates stray trailing commas,** which fixes today's execution 781 failure.

### 3.5 Produce Video (calls 8101, polls like GymRamp's Produce Media)
1. **Narration.**
   - One clip per section, ElevenLabs `eleven_multilingual_v2`.
   - It is all-or-nothing: if ElevenLabs fails anywhere, the whole video falls back to edge-tts,
     so the voice never changes mid-video.
   - `MAX_TTS_CHARS` refuses the whole job before anything is paid for.
2. **Word timings come from ElevenLabs Scribe transcripts of each narration clip, as in GymRamp.**
   - The same transcripts drive the storyboard and QA's narration-vs-script check. That check
     reads these cached transcripts; it does not transcribe the render again.
   - **Fallback when Scribe is unavailable:** the TTS timings.
     - ElevenLabs character timings are folded to words by `fold_characters_to_words`. It lives
       in the YT worker's `alignment.py`, which has 13 tests, and it moves into the shared worker
       together with those tests.
     - The edge-tts route uses its `WordBoundary` events.
     - The QA report then says the narration check was not independent.
3. **Storyboard:** `build.py --layout boards`, using deterministic rules only.
   GymRamp's optional AI refinement step (`llm_pass.py`) was never built, so the storyboard step
   makes no AI call.
4. **Render:** `run_job.py` runs build → lint → render → timeline → QA, with the existing
   transient-failure retries.
5. **QA:** GymRamp's four families (technical, editorial, visual, content).
   - Up to 3 attempts, then `needs_manual_review`.
6. **Thumbnail:** the title page's first full frame, exported as a PNG.
   - The channel is not verified, so `thumbnails/set` returns 403. It stays
     `continueRegularOutput`, as now.

### 3.6 Review and Upload
- **Review email:**
  - built from GymRamp's `email-kit.js`;
  - preview video link and storyboard link;
  - QA summary;
  - flagged or advisory statements;
  - every claim with its source;
  - the YouTube title and description exactly as they will be uploaded.
- **Wait form** (basic auth, as GymRamp): Approve and upload · Request changes · Regenerate video,
  plus comments.
- **The wait limit is 6 days,** so a review cannot overlap next week's run.
- **Upload:**
  - the native YouTube node, with the video id read from `uploadId`, not `id`;
  - private;
  - the description ends with the computed references and the ElevenLabs credit line when
    ElevenLabs voiced it;
  - then the thumbnail attempt.
- **Wiring rule, enforced by a test:** the YouTube upload node is unreachable from any trigger
  without passing the approval node. This is the same check as GymRamp's `test-wiring.js`.

## 4. Changes to the shared video worker (8101)

All changes are additive. GymRamp's `/courses/render` and its defaults do not change.

| Change | Detail |
|---|---|
| `POST /video/jobs` | Body: `{ brand, slug, version, attempt, title, subtitle, intro_notes, sections[], takeaways[], takeaways_notes, references[], references_notes, tts_provider, transcribe }`. Runs 3.5 steps 1–5 in a background thread. Idempotent per `(slug, version, attempt)`, so an n8n retry never pays twice |
| `GET /video/jobs/{id}` | `status`, `stage` (`narration → storyboard → render → timeline → qa`), `attempt`, `qa_result`, `tts_provider`, `tts_fallback_reason`, `tts_characters_charged`, `files[]` |
| `GET /video/jobs/{id}/files/{name}` | Whitelisted: `final.mp4`, `preview.mp4`, `thumbnail.png`, `storyboard.json`, `video_qa.json`, `VIDEO_QA_REPORT.md` |
| Brand selection | `brand: "radiography"` sets `VP_BRAND_DIR=video-production/brand/radiography` for that job's subprocesses. The three brand loaders (`components.Tokens`, `timeline._brand`, `qa/checks.py`) read it and fall back to today's `video-production/brand/`, so GymRamp is untouched with no file moves |
| Radiography brand | A new `brand/radiography/{colors,typography,spacing,motion}.json`. Typography, spacing and motion copied from GymRamp; colours new (5.2) |
| Video length | `max_video_seconds` stays 1200. The writer's word target holds the length |

**Not changed:**
- the layout engine (`boards.py`), components, captions and QA thresholds;
- GymRamp's n8n workflows. Wiring GymRamp's Produce Media to `/video/jobs` is a separate decision
  for later.

## 5. Brand, licensing, cost

### 5.1 Look
- GymRamp's boards layout, Montserrat typography, motion tokens and two-word upper-case captions.
- The page order follows the script: hero and roadmap → sections → key takeaways → sources.

### 5.2 Radiography colours
These are a starting point; you can adjust them in review.

| Role | Colour |
|---|---|
| Ink | navy `#0B1F33`, the same as GymRamp, for contrast |
| Accent | clinical teal `#0FA3A3` |
| Accent soft | `#D7F2F1` |
| Accent deep | `#0B6E6E` |

- **Contrast:** small text on the accent must reach ≥ 3:1. The QA visual check already measures
  this, and it is what failed GymRamp's attempt 1.
- **Evidence-type colours** come from GymRamp's set.

### 5.3 Data: a new database
- **Database `yt_autopilot`,** owned by role `yt_autopilot`, on `postgres-db`. Tables and
  sequences are owned by that role (the CLAUDE.md trap).
- **Tables:**
  - `videos`, `video_versions`;
  - `sources`, `video_sources`, `claims`;
  - `video_renders`, `assets`, `reviews`, `uploads`.
- **The schema follows GymRamp's** `sql/schema.sql` and `sql/video-schema.sql`, renamed from
  courses to videos.
- **A new n8n Postgres credential, "YT Autopilot Postgres",** is created over the API with its
  password passed in an env var, never written to a file.

### 5.4 Licensing, unchanged
- ElevenLabs' free tier grants no commercial rights and requires credit.
- The build guard that refuses `PRIVACY_STATUS ≠ private` stays.
- Making videos public is your step on YouTube, after upgrading the plan or switching to edge-tts.

### 5.5 Cost per video
- **ElevenLabs:**
  - narration ~2,700 characters;
  - Scribe transcripts of the narration ~200 credits (about 1.1 per second of audio);
  - total ~2,900 of 10,000 a month, **shared with GymRamp**. That's about 3 ElevenLabs videos a
    month; edge-tts covers the rest.
  - "Regenerate video" re-renders and re-runs QA. It does not re-voice unless the script changed.
- **OpenRouter:** topic, planner, analyst, writer and judge, a few cents per
  run.
- **YouTube:** about 1,650 units per upload, against a 10,000-a-day limit.

## 6. Error handling
- Every fallible node gets an error output, then Mark Failed, then the "Production stopped" email,
  which states the real error in plain English.
- Postgres queries always return exactly one row (the CLAUDE.md trap).
- The Code node after any `continueRegularOutput` node rebuilds the item.
- Cross-node references use `.first()`. The build refuses to write if `).item.json` appears.
- The render call has no `retryOnFail`, and a build guard enforces it, as now. Polling is safe to
  retry.
- **A long render does not time out the workflow:**
  - the render runs in the worker;
  - n8n polls every 20 s, up to the configured maximum;
  - `executionTimeout` is set from one measured Mac render (8.1), not guessed.

## 7. Testing

| Test | Cost | When |
|---|---|---|
| Claim Gate suite: positive, negative and real-payload cases, code extracted from the generated workflow, `$input` mocked to throw | $0 | Every build |
| Wiring test: upload unreachable without approval; Switch outputs = rules + 1; every fallible node wired | $0 | Every build |
| GymRamp video tests (`tests/video-production`, 6 files) and GymRamp's worker tests, before and after the worker change | $0 | Worker change |
| `/video/jobs` with `tts_provider: edge` and Scribe off, on a fixture script | $0 (no paid calls) | Worker change |
| Each sub-workflow in isolation via `test-subworkflow.js` | OpenRouter cents | With your OK |
| One real ElevenLabs render, which measures the Mac render time | ~2,900 ElevenLabs credits | With your OK |
| One full run to the review email, then Approve → private upload | Credits above + YouTube quota | With your OK |

## 8. Build order

1. **Worker:**
   - `POST/GET /video/jobs`, brand selection and the radiography brand;
   - GymRamp tests before and after;
   - the $0 edge-tts fixture render;
   - **measure the render time on the Mac.**
2. **Database** and its credential.
3. **Sub-workflows:**
   - Pick Topic → Research Topic → Evidence Analysis → Build Script with the Claim Gate → Produce
     Video → Upload;
   - each validated, then checked with `n8n_get_workflow`, then tested in isolation.
4. **Main workflow:** review email, Wait form, decision branches, Error Handler, wiring test.
5. **The full run, with your OK.**
6. **Cut-over:**
   - deactivate the old Autopilot and activate the new one, both with your OK;
   - the old workflow is kept, inactive, not deleted.

**Until step 6 the current Autopilot keeps its schedule.** Its next run is 6 Nov. Applying the
trailing-comma parse fix to it first is optional, and only with your OK.

## 9. Open points
- **Render time on the Mac is unknown.** On the old Windows host a 160 s render took about 6
  minutes plus QA. If one Mac render exceeds 30 minutes, the schedule or quality settings get
  revisited before cut-over.
- **The radiography colours** in 5.2 are a proposal.

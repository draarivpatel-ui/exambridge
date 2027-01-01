# ExamBridge

Four finals and 1,350 minutes left. How do you protect your weakest topic?

**Division: Middle & High School**

- Live Demo: https://aariv.xyz/exambridge/
- Public Repo: https://github.com/draarivpatel-ui/exambridge
- Demo Video: https://youtu.be/mfrnZaDMtV0

You have 1,350 minutes left before four exams. Does spacing your review protect your weakest topic better than splitting your time evenly?

Try it. Open the sample schedule at https://aariv.xyz/exambridge/ and drag the daily cap to 135 minutes. Both plans get the same 1,350 minutes, but the weakest topic goes from 70.9% projected recall with an equal split to 88.9% with the spaced plan. The spaced plan picks the days and gives the topics that need it more of the time.

The lead depends on your cap. It is 18.0 points at 135 minutes a day, nothing at 180 to 210, and 6 to 7 points from 225 up. Cramming is shown too, but it uses only 38% to 53% of the study minutes of the spaced plan, so its lower score comes from less time as well as late timing.

Every schedule in the app is a made up sample. These are planning estimates from a fixed memory formula, not predicted grades.

ExamBridge is an original, offline-first finals-week planner built for Cosmo Hacks 2026 and the Tech for Student and Community Life theme. It combines three student-centered tools in one warm campus notebook interface:

- an exact-constraint study schedule optimizer for finals week
- an FSRS-inspired forgetting and spaced-recall model
- a study-pod overlap and reciprocal peer-teaching planner

The project has zero runtime dependencies, zero development dependencies, and no network-required assets. It is designed to keep working when campus Wi-Fi does not.

## AI disclosure footer in v27

A visible footer below the planner carries the AI disclosure line: AI coding tools wrote most of the code and tests. The footer uses the muted ink color at WCAG AA contrast in both themes with a subtle border-top, adds no horizontal overflow at 390px or 1280px, and stays hidden in the print stylesheet so the study brief still fits one page on Letter or A4. The service worker caches nine entries in `exambridge-cache-v27`.

## Earlier exams and review reminders in v26

Try **Exam 1 day earlier** in What-If Exam Shock. The preview names the course and shows both dates. It counts original reviews that would finish too late, even if the planner finds a replacement. The course forecast and next unfinished review reflect all selected shocks. Clear the preview to keep the original plan, or apply it to update the schedule.

Under **Export & Share**, turn on **10 min alerts** before downloading **Calendar file**. Each unfinished review gets a display reminder with the topic, duration and a prompt to explain it from memory. Completed blocks and exam markers stay silent. Reminders are off by default and depend on the importing calendar's alarm settings.

Markdown briefs preserve literal backticks. Invalid clock values display `--:--`. The v26 release cached nine entries in `exambridge-cache-v26`.

## Phone controls and export in v25

On phones, the preset gets its own row so the full name fits. Switching presets asks before replacing an edited plan or draft. Use **Export & Share** in the header to jump to the print and download controls without losing an incoming plan link. Local saving and offline access are reported separately. The default study brief fits one page on Letter or A4 in Chromium. Longer custom plans may need more pages.

The v25 release used `exambridge-cache-v25`.

## Strategy and print updates in v24

The three strategy buttons show the estimated recall of the weakest topic and the total study minutes for each plan. Switching plans updates the comparison, next study block and jump destination together. A strategy with no available blocks shows no forecast in the picker.

The study brief uses a light print palette in both screen themes, half-inch side margins and unbroken time ranges. The service worker uses `exambridge-cache-v24`.

## Changes in v23

v23 fixed every P0, P1, and P2 defect from an independent adversarial judge audit: share links and plan files now carry the active strategy so a recipient sees the identical schedule; both exam-move paths share one strict interval-collision guard that covers finished blocks in any course, all other exams, and overnight sittings; previews are cleanly separated from committed plans in every export; reset restores the original strategy and dates; quiz calibration reports Mean Absolute Error alongside signed bias and flags canceling errors as mixed evidence; self-rated and verified recall are distinguished everywhere; the pod matcher never invents ratings for unrated subjects; and `__proto__`/`toString` topic IDs score cleanly through null-prototype maps.

v23.1 finishes the remaining first-screen UI items: a dated Next Study Block readout with quick-jump buttons to Edit exams, Edit availability, and the Stress-Test Comparator sits directly under the hero; the next-block search no longer skips an unfinished block on the inspected day; a visible Sample date badge (for example "Sample: May 2026") sits under the preset selector; the preset select fills its grid cell; every section helper hint moved from below its heading to sit beside the action or control it explains; and coincident study-pod map markers stagger across five vertical slots on narrow phones instead of overlapping.

Versions 13 through 22 each shipped with regression tests and a service-worker cache bump. v13 added the What-If Exam Shock stress simulator and zero-backend share links. v14 added the Bottleneck Advisor with one-click recovery proof. v15 added the Daily Check-In missed-day simulator and cognitive load heatmap. v16 added the Mastery Quick-Check and Forgetting-Curve Recalibrator with the Calibration Strip. v17 fixed a Calibration Strip right-edge label clipping bug. v18 fixed five judge-ranked trust faults. v19 fixed every defect in an independent judge audit. v20 fixed all five remaining code blockers from a second independent re-audit. v21 fixed all four P1 blockers from the independent final re-audit: tested-topic existence validation for syllabus binding (deleted or ID-replaced tested topics now fall back to the self-rated quiz instead of scoring against absent IDs), factual per-topic time movement reporting without mastery inference (a 24-course all-wrong audit), effective per-day cap display in the daily breakdown table (personal availability limits now show the real cap, not the stale global maximum), and shock preview staleness guards (synchronous invalidation on any workspace edit, live snapshot verification before Apply shock, and Apply Recovery disabled while a shock preview is active). v22 added the Stress-Test Comparator.

## Why ExamBridge stands out

- Cross-checked against brute-force enumeration on small instances. For workspaces with at most four topics and six candidate slots the optimizer exhaustively enumerates every assignment, and the test suite cross-checks it against a separately written brute-force enumeration that shares the same validity and scoring functions. On those instances the plan is the verified best under the shared objective, not a heuristic guess.
- A heavy proof burden with zero dependencies. The regression suite runs on the built-in Node test runner with zero runtime and zero development dependencies. Every export is verified byte by byte: RFC 4180 CSV with formula-injection neutralization, RFC 5545 calendar with byte-aware folding and DST-safe UTC, and escaping-safe Markdown.
- Spaced beats cram on the measured presets. Across all six curated presets the spaced plan lifts weakest-topic recall past both an equal split of the same slots and a last-minute cram baseline, with the cram gap ranging from 2.1 to 5.9 points (see the preset table below). The cram baseline uses each preset's own `cramWindowHours` (26 to 32 hours), so the comparison measures spacing against a realistic last-minute window, not an arbitrary time budget. These are measured results on the six curated presets, not a guarantee for every workspace.
- Offline first by construction. No network-required assets, no remote fonts or scripts, a stale-while-revalidate service worker, and local-only autosave.

## Run locally

Open `index.html` directly in a modern browser for the core planner. For service-worker offline caching, serve the folder with any local static file server and open it from that local server. One dependency-free option on many systems is:

```sh
python3 -m http.server 8000
```

No package installation is required. In particular, do not run `npm install`; there is nothing to install.

## Verify

```sh
npm run check
npm test
```

The check script verifies JavaScript syntax, the empty dependency objects, offline asset paths, PNG signatures, absence of external scheme strings in runtime code (documentation files may reference project URLs), and absence of UTF-8 en or em dash bytes. In v27, `npm test` passes 229 tests with 5253 assertions (`EXACT_ASSERTION_COUNT=5253`). The project check covers 19 files, including eight JavaScript files, with zero errors.

Useful regeneration command:

```sh
npm run icons
```

## What changed in v23

- **Share links and plan files carry the active strategy (P0-1).** Share links are now version 2 and include the sender's strategy, so a recipient loads the identical schedule instead of silently re-planning under their own strategy. Version 1 links still decode: they carry no strategy, so the recipient keeps their current one, which is stated clearly in the load banner. Plan-file JSON exports use the same versioned envelope. A regression test verifies all nine sender/recipient strategy combinations produce bit-identical ordered block IDs, minutes, weakest recall, and exam recall after load.
- **One strict interval-collision guard for both exam moves (P0-2).** Surprise Quiz Compression and What-If Exam Shock now share a single interval check covering every completed block in any course, every other exam sitting, and overnight sittings that spill past midnight. Conflicting moves are rejected before ranking, the next feasible exam is tried, and the result is verified strictly re-importable. Post-exam windows are never treated as schedulable study days.
- **Previews separated from committed plans in every export (P1-3).** Markdown and print exports label recovery as a proposal with the exact metric it improves, never "Recovery applied". When a what-if shock preview is active, exports recompute the advisor against the committed workspace so a preview diagnosis never mixes into the printed plan. Zero-capacity plans show "no study" consistently across metrics, comparator, and PDF.
- **Reset restores strategy and dates (P1-4).** The stress-test baseline snapshot now captures the original strategy and start date. Reset restores both, and the frozen comparison formats dates with the baseline's own start date.
- **Honest quiz calibration (P1-5).** Mean Absolute Error is reported alongside signed bias, and canceling large errors are flagged as mixed evidence rather than "calibrated". Self-rated and verified recall are distinguished in the calibration strip legend, SVG accessible names, UI, and PDF. Three mismatched question-to-topic bindings were replaced with subject-accurate prompts.
- **Pod matcher never invents ratings (P1-6).** Peer tutoring requires an explicit learner rating and an explicit teacher rating for the subject. "Mastery-lift points" is renamed "rating-gap minutes" to describe what it actually computes (rating gap x scheduled minutes). The independent-suggestions warning now appears in Markdown too.
- **Null-prototype maps end to end (P1-7).** `Object.create(null)` is used in the UI confidence map and engine canonical fingerprinting, so `__proto__` and `toString` topic IDs score cleanly in live Quick-Check.
- **Polish (P1-8, P2).** The hero names both strategies explicitly with percentage-point differences. The preset select fills its grid cell. PDF date/time tokens stay together with `white-space: nowrap`. The service worker cache is bumped to `exambridge-cache-v23`.
- Added 13 regression tests covering the audit repairs. The v23 release used `exambridge-cache-v23`.

## What changed in v22

- **Stress-Test Comparator.** One button compares the current plan with three disruptions: a 2-day flu outage (two zero-study days in a row, midweek when the plan allows), a busy club or lab crunch (35% less daily capacity for four days), and a surprise quiz compression (the soonest exam that can move lands two days earlier). Nothing is computed or drawn until the student opens it.
- **Every number is scheduler output.** Each card shows the weak-topic mastery floor, exam-day recall, and a study-minutes sparkline from a full optimizer run. Baseline minutes are split exactly once into kept in the same slot, rescheduled, and uncovered, so the three always add up to the baseline total. Review a topic gains beyond its baseline is listed separately and never hides another topic's uncovered time.
- **Apply and reset.** Simulate & Apply commits the disrupted week, so the timeline, heatmap, advisor, and exports all follow it. Reset to baseline restores the earlier plan exactly, even after a reload, because the baseline is saved beside the workspace. If the student edits the plan in between, the reset button says it will drop those edits before it is pressed.
- **Measured on the four-person study pod preset** (baseline 2655 minutes, 90.0% floor):

| Disruption | Weak-topic floor | Kept | Rescheduled | Uncovered | Extra added | New total |
| --- | --- | --- | --- | --- | --- | --- |
| 2-Day Flu Outage | 82.7% | 1170 min | 945 min | 540 min | 45 min | 2160 min |
| Busy Club / Lab Crunch | 88.8% | 1170 min | 945 min | 540 min | 45 min | 2160 min |
| Surprise Quiz Compression | 85.6% | 1170 min | 1170 min | 315 min | 360 min | 2700 min |

The flu and crunch rows share the same minute totals because each takes 540 minutes of study room out of the week in whole blocks; the days, topics, and floors differ. A disruption that cannot happen on the current plan says why instead of showing numbers.

- Added 8 regression tests (197 total, 4933 assertions), including an independent recount of the minute split across all six presets and all three strategies.
- Service worker cache bumped to `exambridge-cache-v22`.

## What changed in v21

- **Tested-topic existence validation for syllabus binding (P1-1).** Built-in concept checks now verify that every topic ID referenced by the questions still exists in the course, not just that existing topics carry matching names. Deleting a tested topic or replacing its ID falls back cleanly to the self-rated quiz instead of asking off-syllabus questions and reporting 100% verified recall against absent topic IDs. Both deletion and ID-replacement paths have dedicated regression tests.
- **Factual per-topic time movement reporting (P1-2).** The calibration results no longer say "Freed X min from mastered topics, absorbed Y min into weak topics." The optimizer can shift minutes between tested topics for many reasons (spacing, other courses' needs); a topic losing minutes was not necessarily mastered. The UI now reports each tested topic's time change factually by name, and shows these rows even when the course net is zero. A dedicated 24-course all-wrong audit verifies the engine's topic-level data is accurate across every default course.
- **Effective per-day cap in the daily breakdown table (P1-3).** The daily table now shows each day's effective cap from `dailyCapMinutes` (which respects personal availability limits and pinned work), not the stale global maximum. Setting day 0 availability to 90 minutes shows "90 min / 90 cap" instead of "90 min / 300 cap". The over-cap flag and load ratio also use the effective cap.
- **Shock preview staleness guards (P1-4).** Three fixes: (1) any workspace edit now synchronously clears the shock selection, preview, and snapshot, so a stale preview can never overwrite a newer cap edit; (2) Apply shock verifies the live workspace and strategy match the snapshot captured when the preview was generated, refusing to commit if anything changed; (3) Apply Recovery is disabled while a shock preview is active, because the recovery was computed against the shocked workspace and committing it would silently apply the unapproved shock.
- Added 11 regression tests (189 total, 4434 assertions) covering all four P1 fix areas, including a 24-course all-wrong calibration audit.
- Service worker cache bumped to `exambridge-cache-v21`.

## What changed in v20

- **Synchronous dual-preview invalidation with pending-timer cancellation.** Any workspace or cap input event now invalidates BOTH the Check-In and Calibration previews synchronously, not after the 160ms debounce. Apply Calibration cancels any pending debounced recompute before committing, so a stale timer can never wipe a freshly created Exact Undo snapshot. Apply also verifies the live normalized workspace and strategy match what was scored, not just the form responses.
- **Actionable calibration form rebuild.** When a strategy switch, block-length change, or workspace edit invalidates a scored calibration, the form rebuilds to the Start Quick-Check state. The student never sees a dead enabled Score button or a prompt saying "press Score" when only Start exists.
- **Tested-topic name validation for syllabus binding.** Built-in concept checks now verify that every TESTED topic still carries its expected display name, not just the course name. Renaming "Limits and continuity" to "French vocabulary" falls back cleanly to the self-rated quiz instead of awarding 100% verified from a Calculus question. Self-rated results are labeled "Self-rated" in both the UI and the PDF; "verified" is reserved strictly for actual concept-check results.
- **Assessed-evidence-only calibration fingerprints.** The repeat-submission fingerprint now covers only the concept-check answers (or self-rated quiz score) plus confidence ratings for TESTED topics. Changing only an untested topic's confidence no longer grants a second mastery increase. When a repeat is detected, the UI shows "Already applied (0.00 day delta)" instead of advertising before/after changes that did not happen.
- **Bounded fingerprint history by encoded length.** Stored calibration fingerprints are trimmed by actual joined character length (200-character budget under the 240-character meta validation ceiling), not by entry count. Eleven or more consecutive submissions never overflow the limit and lock a course out of calibration.
- **Tested-topic-level minute attribution.** Freed and absorbed study minutes are computed strictly across tested topic IDs of the calibrated course, never netted at course level. Getting every question wrong can no longer report "45 min freed from mastered topics" when tested topics actually gained minutes.
- **Shock toggle-off advisor refresh.** Toggling the last active shock button off now refreshes the Bottleneck Advisor back to the live workspace instead of leaving stale preview diagnostics active.
- **Honest advisor rejection reasons.** Rejected recovery attempts now report the actual failed criterion (for example "did not reduce overloaded day 3 load" or "pushed day 5 into overload") instead of a blanket "no recall gain".
- **Availability editor horizon refresh with focus preservation.** The editor refresh key now includes the exam horizon and start date, so moving an exam day immediately renders the new day rows. Keyboard focus is preserved across cap and time-input edits.
- **Pod pairing independence labels.** Study-pod pairings are explicitly labeled as independent peer-study suggestions, not reserved blocks in solo conflict checks, in both the UI and the print brief.
- **Exact plot/scale alignment at all viewports.** The calibration scale header row reserves the exact same bias column width as data rows, and the 0%, 50%, and 100% labels are positioned at their exact SVG dot coordinates using absolute positioning. Verified at 320x700, 390x844, and 1280x800 in both themes.
- **Readable daily breakdown table.** A plain HTML table alongside the heatmap shows daily totals, course mix, sleep headroom, and fatigue flags in accessible text form.
- **Accessible radio groups and mobile jump link.** Calibration radio groups use aria-labelledby pointing to their full question prompts. A Jump to Next Block link gives mobile users a one-tap path past the long timeline.
- **Share-link privacy warning.** A visible warning next to Copy share link explains that the link carries the full plan, roster, and schedule inside the URL fragment.
- Added 6 regression tests (178 total, 4121 assertions) covering all five re-audit fix areas.
- Service worker cache bumped to `exambridge-cache-v20`.

## What changed in v19

- **Topic-matched missed-day recovery with hard conservation bounds.** `simulateMissedDay` now matches recovered work to missed work by topic (courseId::topicId), never by net minute delta alone. `recoveredMinutes` is bounded by `missedMinutes` and `recoveredBlockCount` by `missedBlockCount`. Any additional net scheduled minutes the optimizer added are reported separately as `extraScheduledMinutes`, never inflated into recovered minutes. Completed pinned blocks are excluded from all future counts. A new `no_recovery` edge state replaces `partial_recovery` when nothing was rescheduled, and `zero_remaining_capacity` now counts only future unfinished work, not completed history.
- **Advisor overload relief that actually relieves.** An overload suggestion must strictly reduce the diagnosed day's load (not merely leave it unchanged) and must not push any other day past 85% of its effective cap (`min(maxDailyStudyMinutes, availabilityDayCap)`). Added study time is explicitly disclosed in the recovery message. Risk candidates are ranked by category priority first (recall deficits before overload) before raw numeric severity, so a real recall deficit is never masked by a heavy day.
- **Synchronous check-in preview invalidation and full-snapshot Apply verification.** Any input event invalidates the check-in preview immediately, not after the 160ms debounce. Apply cancels pending timers and compares the full canonical workspace snapshot plus selected day and strategy. A new confirmed Apply cleanly replaces a retained undo snapshot instead of stranding the button disabled.
- **Calibration stale-DOM elimination.** Strategy switches, block-length changes, and workspace edits now clear both the calibration state and every visible calibration DOM element (strip, deltas, status, score readout) through a single `invalidateCalibrationDisplay` helper. Old Spaced deltas can never linger over a Cram plan.
- **Distinct Untested topic rendering.** Untested topics render as "Untested" with `--` for verified recall and bias throughout the on-screen UI, never coerced from `null * 100` to `0%`. The printed calibration summary shows the course-level verified recall and overall classification but omits per-topic rows. Self-ratings are labeled distinctly from verified recall.
- **Syllabus-bound diagnostics with clean fallback.** Built-in concept checks verify that the course name and tested topic names still match the expected syllabus labels. A renamed course (Calculus to French) or edited topic name falls back cleanly to the self-rated quiz. Identical repeated submissions are detected by a deterministic fingerprint and skipped instead of compounding stability indefinitely. Calibration minute reallocation counts only the assessed course.
- **Prototype-safe ID lookups.** `Object.hasOwn()` guards all course and topic ID lookups, so a course id of `toString` no longer throws and a topic id of `unit one` updates its slider label correctly. Calibration sliders use numeric indexes for element IDs and DOM sibling traversal for value labels.
- **Feasible-day sick day and actual sleep-hours display.** The sick-day shock picks the first day with a genuinely free block-sized window (after blocked commitments, exams, and sleep guard), not just the first day with an availability entry. The protect-sleep shock displays the actual computed sleep hours (for example 7.75h to 8.75h) instead of a static "9h" label. The advisor diagnoses the shock preview workspace when a stress test is active, with a clear scope label.
- **Shared plot/scale grid and stacked mobile rows.** The calibration dot plot and its percentage scale share one grid column and coordinate system, so the 50% dot aligns directly above the 50% label. At 320px and 390px the calibration rows stack vertically (name on top, plot and bias below) with zero text bounding-box overlap. The topic-result detail also stacks below the name at narrow widths.
- **Raw retrievability labeling.** The day inspector now says "raw retrievability stays above 90% for about N days" instead of "recall stays above 90%", clarifying that the duration describes the raw power-law curve, not the pressure-adjusted exam-day forecast.
- Service worker cache bumped to `exambridge-cache-v19`.

## What changed in v18
- **Daily Check-In preview isolation and honest recovery counts.** Simulating a missed day is now a pure preview that never mutates the workspace or autosave. A separate Apply Re-plan button commits the re-plan only after verifying the preview inputs still match the live workspace. The engine now counts every unfinished block through the cutoff day (not just on the selected day) and reports exact recovered versus lost minutes and blocks, so a dropped block is never called recovered.
- **Balanced concept-check answer keys and topic-scoped calibration.** The 72 built-in concept-check questions across 24 courses now have exactly 18 correct answers at each of positions A, B, C, and D, and no course has all three answers at the same position, so choosing one letter throughout never earns a perfect score. Every question binds to a specific topicId, and calibration only adjusts topics with at least one linked question. Untested topics keep their exact original stability bit-for-bit. Per-topic verified recall is computed from the checks linked to each topic.
- **Stale-state elimination.** Switching strategy (Spaced / Equal Split / Cram) now re-renders the cognitive load heatmap, the check-in panel, and the calibration panel, and clears any stale preview. Changing a concept-check answer, confidence slider, or quiz slider invalidates the scored calibration preview immediately. Changing the selected subject clears the session and preview. Apply Calibration re-collects live form responses and refuses to commit if they differ from the scored preview.
- **Overload-honest Bottleneck Advisor.** When the diagnosed bottleneck is an overloaded study day, the recovery search never extends availability windows or raises the global cap. It only tries raising caps on other days so the optimizer can spread blocks onto slack days, skips the flagged day entirely, and rejects any candidate that would increase the flagged day's load. The no-recovery message for overload suggests spreading or reducing load instead of adding capacity.
- **Readable mobile calibration labels and one-page print brief.** The Calibration Strip now uses stacked HTML rows with readable HTML topic-name and bias labels (0.80-0.85rem) alongside a compact safe-DOM SVG plot, instead of SVG text that scaled down to 4.7px on a 390px phone. The meaningless diagonal reference is removed. Both the heatmap and calibration strip repaint on theme changes. The print stylesheet uses compact font sizes (7.8pt body, 6.8pt tables) and 0.35in margins with `size: auto` so the default brief fits one page on both US Letter and A4.
- **Prize-eligibility division header.** `Division: Middle & High School` now appears at the top of README.md and DEVPOST_SUBMISSION_PACK.md.
- Added 16 regression tests (160 total, 3990 assertions) covering all five judge-ranked fixes.
- Service worker cache bumped to `exambridge-cache-v18`.

## What changed in v17

- Fixed a visual clipping bug in the v16 Score Calibration SVG chart (Calibration Strip) by widening its right gutter (later superseded in v18 when bias labels moved to stacked HTML rows beside the SVG plot).
- Added one regression test (144 total, 3679 assertions) that parses the `renderCalibrationStrip` layout constants from the shipped source and verifies the widest possible bias label (`-100%` at 9px bold) plus a minimum 18px right gutter always fits inside the SVG viewBox width.
- Service worker cache bumped to `exambridge-cache-v17`.

## What changed in v16

- Added the Interactive Mastery Quick-Check & Live Forgetting-Curve Recalibrator ("Prove Your Readiness"). Students chronically overestimate or underestimate how well they know each exam topic, so the new panel lets a student pick any active exam subject and complete a 3-question rapid diagnostic. Default preset subjects use built-in deterministic concept checks (three questions per course, each with four options, a correct answer, and a difficulty weight); custom user exams fall back transparently to a self-rated quiz score from 0 to 100%.
- The engine computes exact Calibration Bias per topic (overconfident, calibrated, or underconfident, with a +/-10% threshold) and a bounded, deterministic mastery adjustment. Overconfidence lowers a topic's initial stability because actual mastery is weaker than the student believes; underconfidence raises it. The proportional shift is capped at 35% and the result is clamped strictly to the engine's valid stability bounds (0.05 to 120 days), matching workspace validation.
- The panel previews and applies the real ExamBridge deterministic optimizer live. Before and after Apply Calibration it shows exact Expected Exam-Day Recall per exam and overall, factual per-topic study-time changes (refined in v21 to report moved minutes by topic without inferring mastery), and proof that the sleep-guard and zero-clash invariants still hold. One click on Apply Calibration commits the calibrated workspace; Exact Undo restores the prior mastery and schedule bit-for-bit through an engine-normalized snapshot.
- A pure-DOM SVG Confidence vs Verified Recall Calibration Strip renders each topic as a row with a hollow confidence dot, a filled verified-recall dot, and a color-coded bias line (accent for overconfident, teal for underconfident, muted for calibrated; v18 moved topic and bias labels to readable HTML rows and removed the earlier diagonal reference). All colors resolve from the same CSS custom properties as the rest of the app, meeting WCAG AA contrast (text >= 4.5:1, bars/borders >= 3.0:1) in both light and dark themes. All buttons and controls keep >= 44x44px touch targets on mobile.
- The calibration summary is included in the print brief, and a `beforeprint` listener renders the brief on native Cmd+P / Ctrl+P so the print path stays complete and compact without passing through the Print brief button. `#plan=` hash sharing preserves and recomputes calibration cleanly because the panel always runs on the loaded workspace.
- Added 27 regression tests (143 total, 3672 assertions) covering calibration bias math and classification thresholds, deterministic mastery clamping to engine bounds, concept-check scoring, real optimizer before/after recall proof with exact parity against direct scheduleWorkspace calls, Exact Undo bit-for-bit restoration, sleep-guard and zero-clash preservation across all six presets, custom-exam self-rated fallback, determinism across repeated runs, all three strategies, input-workspace immutability, the app-level panel wiring, safe-DOM SVG construction (zero unsafe innerHTML), narrow-viewport and touch-target CSS rules, and print rules.
- Service worker cache bumped to `exambridge-cache-v16`.

## What changed in v15

- Added the Daily Check-In missed-day simulator with exact before/after recall deltas and one-click Exact Undo. Picking a day re-runs the real deterministic optimizer on a copy where that day is marked missed, showing exact deltas for weakest-topic recall, exam-day recall, study time, and block count. Edge states (day beyond horizon, day already past, day already skipped, no blocks that day, already caught up, zero remaining capacity) report honest messages instead of failing.
- Added the exam-week cognitive load and burnout heatmap SVG rendered with safe DOM (createElementNS only). Each day column shows scheduled minutes as a stacked subject-mix bar, sleep-guard headroom as a marker, and a peak-fatigue warning triangle when the day load exceeds the daily cap or the latest block ends at or past the sleep cutoff.
- Added 26 regression tests (116 total, 2306 assertions) covering missed-day simulation math, edge-state honesty, sleep-guard and zero-clash preservation, Exact Undo bit-for-bit restoration, heatmap data derivation, determinism, and the app-level panel wiring.
- Service worker cache bumped to `exambridge-cache-v15`.

## What changed in v14

- Added the Interactive Bottleneck & One-Click Recovery Advisor with live before/after recall proof. The advisor runs the real deterministic optimizer on the active workspace (and any active Exam Shock scenario), scores every candidate bottleneck, and surfaces the single highest-risk finding in a compact Diagnostic Card. Three bottleneck types are detected with exact engine math: an under-reviewed high-weight exam (largest weighted target gap), a forgetting cliff (a topic whose recall decays past 1.5 stability periods before the exam while still below target), and an overloaded study day (at or above 85% of the daily cap). Recall deficits always outrank overload warnings by construction, so a heavy day never masks an under-reviewed exam.
- One click on Apply Suggested Recovery tries deterministic workspace tweaks (extending a study window before the bottleneck exam, raising a day cap, or raising the global cap), re-runs the real optimizer on each candidate, and keeps only a tweak whose exact recomputed recall delta is strictly positive. The card shows the exact before vs after deltas for exam-day recall, weakest-topic recall, and the bottleneck course itself, all at the same one-decimal precision as the metric cards. Undo Recovery restores the pre-recovery workspace exactly; the snapshot is taken through the engine so it survives the strict plain-object validation on the way back.
- When a schedule has zero study time, the advisor says so plainly instead of pretending to diagnose an empty plan. When every course meets its target and no day is overloaded, it reports an honest all-clear. When no available tweak improves predicted recall, it says so and lists the attempts that were tried.
- The bottleneck diagnostic and recovery proof are included in the exported Markdown brief and the print sheet. Share links (#plan=) preserve and recompute the diagnosis cleanly because the advisor always runs on the loaded workspace.
- Added eleven regression tests (90 total, 1945 assertions) covering under-reviewed and overloaded bottleneck detection with exact optimizer parity, recall-deficit dominance over overload warnings, one-click recovery math with exact before/after deltas, deterministic recovery across all six presets and all three strategies, undo restoration of every block and metric, zero-availability and all-clear honesty, shock-workspace interaction, Markdown export escaping, the app-level apply/undo flow through the shipped UI code, and the advisor panel CSS rules for narrow viewports and touch targets.
- Service worker cache bumped to `exambridge-cache-v14`.

## What changed in v13

- Added the What-If Exam Shock stress simulator. Four realistic finals-week shocks (sick day, exam moved 1 day earlier for the hardest upcoming course, daily cap cut by 60 minutes, 9h sleep protected by shifting sleep start 1 hour earlier) can be toggled in any combination. Each toggle re-runs the real deterministic optimizer on a shocked copy of the workspace and shows exact before vs after deltas for weakest-topic recall, exam-day recall, total study minutes, and courses below target recall, all at the same one-decimal precision as the metric cards. Toggling never touches the saved workspace; only the explicit Apply shock to workspace button commits the shocked copy, and Clear stress test resets the panel. Shocks that cannot apply (no open day left, no exam that can move earlier, cap already at its 30 minute floor, sleep already at its 10 hour ceiling, finished blocks stranded after a moved exam) report a clear not-applicable reason instead of failing.
- Added zero-backend shareable plan links. Copy share link serializes the whole validated workspace into a `#plan=...` URL hash using the same hand-written strict UTF-8 and base64url codec as the study-pod invites, with a 16000 character size cap and a clear status message. On boot a `#plan=...` hash is parsed through the strict workspace importer: a valid link shows a non-destructive banner that only loads the plan when the student presses Load plan, and a malformed or oversized link shows an accessible error notice while the autosave stays untouched. Nothing is ever uploaded.
- The print brief now produces a clean one-page finals card with a study-pod pairing sheet (day, time, teacher, learner, topic) and a pod teaching load table, plus ink-friendly print rules that strip background fills and shadows and pin text to a dark ink color on a white page.
- Added ten regression tests (79 total, 1798 assertions) covering all four shock transforms and their exact optimizer deltas, zero-availability and floor/ceiling shock safety, `#plan=` encode/decode round-trips including UTF-8 names and every curated preset, malformed/oversized/hostile hash rejection, the strict importer rejecting finished blocks that no longer fit the schedule, shock toggle preview isolation from the autosave, non-destructive `#plan=` boot behavior, share-link copy round-trip, the print pairing sheet, and the narrow-viewport and print CSS rules.
- Service worker cache bumped to `exambridge-cache-v13`.

## What changed in v12

- Hardened form controls against intrinsic-minimum overflow. Date inputs, selects, text and number inputs, textareas, and range sliders now carry `min-width: 0` and `max-width: 100%`, so they can always shrink inside narrow grid tracks on any browser instead of risking horizontal page overflow on phone viewports. Verified in headless Chromium at 320, 360, 390, 430, and 1280px wide in both light and dark themes, with the course and pod editors open: no horizontal scroll at any width, and canvas widths scale below the viewport.
- The hero strip and the comparison caption now report percentages at the same one-decimal precision as the metric cards, so the headline and the cards never disagree about the same value.
- A workspace with zero available study time now says "No study time available" in the hero and the metric cards instead of showing a raw decay percentage that could be mistaken for a real forecast. The scheduling engine math is unchanged.
- Added four regression tests (69 total, 1647 assertions) covering the form-control shrink rules, canvas logical-width scaling at narrow viewports, hero and card percentage parity, and the zero-availability message.
- Service worker cache bumped to `exambridge-cache-v12`.

## Math and algorithms

### Retrievability

Raw memory retrievability uses the required power-law curve:

```text
R(t, S) = (1 + t / (9S))^-1
```

Here `t` is days since the last review and `S` is memory stability in days. By construction, `R(0, S) = 1` and `R(9S, S) = 0.5`.

### Stability update

A focused review block updates stability with multiplicative factors for:

- duration, using a diminishing logarithmic duration response
- topic difficulty
- current recall timing, with the strongest gain in the 0.70 to 0.90 recall band
- spacing, so same-day massed review yields sharply diminished returns
- review count, so repeated exposure remains positive but diminishing
- a hard stability ceiling, keeping the update strictly bounded

Stability inputs must be at least 0.05 days, so a tiny value can never round to zero. The raw gain is capped below the 365-day ceiling before the headroom factor is applied, which keeps every update strictly below 365 days and strictly increasing in the starting stability, even for a 1000-minute review.

Because raw recency can make a late cram look misleadingly strong, the exam-day prediction also applies a pressure-robustness factor based on stability and difficulty. The raw curve remains available as `retrievability`; the reported `examRecall` is the pressure-adjusted probability used for planning. The recall chart plots this same pressure-adjusted value through each exam's real start time, so the curve at the exam point equals the headline number.

### Schedule optimizer

The scheduler first materializes exact 30-minute or 45-minute candidate blocks from availability, class and work conflicts, daily caps, exam times, and the sleep guard. Every exam blocks its whole sitting for every course and every strategy: 90 minutes by default, or a course's optional `examDurationMinutes` (15 to 480) in the workspace JSON, including the part of a late exam that runs past midnight. Touching availability windows are merged before short pieces are dropped, blocked commitments are rounded outward to whole minutes so a short one never disappears, and candidate starts step by the greatest common divisor of the block length and the minimum spacing (at least 15 minutes) plus one right-aligned start per window. Candidates may overlap; every strategy assigns at most one of any overlapping set. Assignments never overlap blocked windows, never exceed daily caps, and repeat reviews obey minimum spacing. Slot timestamps are always recomputed from the day and minute fields, so a forged timestamp cannot move a block past an exam. Recall targets are course-level by default and can optionally be overridden on individual topics.

For instances with at most four topics and six candidate slots, ExamBridge exhaustively enumerates assignments. The test suite cross-checks this optimizer with a separately written brute-force enumeration that shares the same validity and scoring functions, so the two paths cross-check enumeration completeness rather than providing fully independent verification. Larger instances use a deterministic hybrid: marginal-gain greedy construction, an equal-time feasible seed, and steepest single-slot local improvement under the exact objective. The strategy comparison then reports weakest-topic recall, exam recall, daily balance (Jain's index of daily study minutes, shown as a percent with the peak day), the time the last study block ends, and total minutes for the spaced plan, an equal split of the same slots, and a cram baseline. The cram baseline is labeled by its real window: each preset's `cramWindowHours` (26 to 32 hours), so the study-pod preset shows "Cram (last 30h)".

### Study-pod matcher

Weekly free time is converted to absolute minute offsets. Pairwise and full-pod intersections are exact at minute resolution. Peer teaching matches a confident student scoring 4 or 5 with a classmate scoring 1 or 2. Small pods use branch-and-bound selection for maximum total mastery lift with teaching-load spread as the tie-break. Capacity only counts overlap pieces long enough for a whole session, and every candidate selection is confirmed by an exact placement search before it can win: starts are drawn from overlap starts plus whole session lengths, which is a complete set because any feasible plan can be shifted earlier onto those times. Larger or over-constrained pods use a deterministic balanced-greedy fallback.

## Finals week, day by day

Plans change during finals, so ExamBridge tracks what really happened:

- **Mark done.** Click any day on the timeline, then press Mark done on each block you finished. Ticking a block never reshuffles the rest of the week. A finished block is pinned: it keeps its exact time in every strategy, still counts toward that day's study cap, keeps minimum spacing from other reviews of its topic, and stays in the plan even if you later change the block length, daily cap, availability, or strategy. A progress bar counts finished blocks.
- **Missed a day? Re-plan remaining.** One button treats every unfinished block up to the selected day as not done, keeps your finished blocks as fixed history (they seed each topic's memory state), and re-optimizes every later day before each exam. Recall, the timeline, the recall chart, and the calendar export update at once, and a note says how exam-day recall moved. Undo re-plan and Clear progress are always one click away.
- **Take a day off.** Any future day can be closed so no study lands on it.

Progress lives in the workspace JSON under an optional `progress` object (`completed`, `skippedDays`, `replanFromDay`) with strict validation: finished blocks must name a real topic, may not overlap, and may not end after that course's exam. Importing JSON is stricter still: every finished block must also fit that day's free time, stay clear of exams, blocked commitments, and protected sleep, match the study block length, and stay within the day's cap. Your own autosaved plan is never thrown out for this. If you finish a block and later tighten your sleep or free hours, the block stays and the day inspector notes that it is outside your current free time, and exporting such a plan warns that the file will not import until they agree again.

## Share a study pod with one link

Copy study-pod invite link builds a link whose `#pod=` fragment holds the pod roster (names, weekly free windows, and topic confidence) plus a summary of the exam dates, encoded as compact base64url JSON. A study-group leader can text that one link to classmates, and each device opens the same pod and builds the same peer-teaching plan. There is no server: the fragment after `#` never leaves the browser in a page request. Opening a link only shows a join banner; nothing changes until the student presses Join this pod, and joining replaces only the pod roster, never the student's own courses or plan. Invite links are decoded with a strict hand-written base64url and UTF-8 decoder (canonical encoding only, no overlong UTF-8, no surrogates), a length cap, a prototype-key scan, and the same validation rules as a saved workspace. Because the link carries classmates' first names and free times, share it only inside your pod. A link only opens on other devices when ExamBridge itself is opened from a shared web address, such as a hosted copy; when the app runs from a file on disk or a local server, the link only opens on that same computer, and the app says so instead of claiming the link is ready to send.

## Student-friendly inputs

- Recall targets are entered as percents, such as 83, and stored as 0.83.
- Familiarity is a 1 to 5 picker (1 = Just saw it, 5 = Confident) mapped to memory stability in days behind the scenes. An imported exact stability is never rewritten unless the student picks a new level.
- The week start date picker moves the whole plan to the week you choose, and every label and calendar export follows it. Picking a midweek date selects that date's week, so classes and exams keep their weekdays.
- The course and roster editors stay folded until opened, with a count on each (such as 4 courses).
- An emptied number box is treated as an unsaved draft, never as zero or midnight.
- Timeline columns are labeled by weekday and date, such as Mon 05-18, and exam markers use short course labels (Calc, Bio, Hist, CS) instead of clipped names.
- Each classmate has an Add free window helper (day, start time, end time). The free-window text box still works and now accepts weekday names, such as Tue 16:15-18:30; a malformed entry is reported and never silently dropped.

## Preset results

Weakest-topic recall for the spaced plan against an equal split of the same slots and the cram baseline, from `compareStrategies` on each preset:

| Preset | Spaced plan | Equal split | Cram |
| --- | --- | --- | --- |
| AP finals crunch | 88.9% | 77.1% | 83.1% |
| STEM midterms | 90.2% | 84.4% | 86.0% |
| Student athlete | 86.3% | 84.2% | 83.6% |
| Commuter and part-time | 84.8% | 82.4% | 80.4% |
| Four-person study pod | 90.0% | 83.3% | 84.7% |
| Sleep-first recovery | 87.2% | 83.4% | 85.1% |

The optimizer maximizes weighted exam-day recall, not the weakest topic directly, so the weakest-topic lead is a measured result on these presets rather than a guarantee for every workspace. For the same reason, raising the daily cap on the four-person study pod from 135 to 180 minutes lets the weakest topic dip from 88.9% to 87.1% while overall weighted exam-day recall rises from 91.7% to 92.2%.

### Weakest-topic lead sweep (6 presets x 15 caps = 90 runs)

Reproduce with `node scripts/lead-sweep.mjs` (daily caps 90 to 300 minutes in steps of 15, comparing Spaced minus Equal split on weakest-topic recall):

| Preset | Min lead | Median lead | Max lead | Ties | Losses |
| --- | ---: | ---: | ---: | ---: | ---: |
| AP finals crunch | 0.0 pts | 11.6 pts | 11.9 pts | 3 | 0 |
| STEM midterms | 4.5 pts | 6.9 pts | 19.5 pts | 0 | 0 |
| Student athlete | 2.0 pts | 2.0 pts | 6.6 pts | 0 | 0 |
| Commuter and part-time | 2.4 pts | 2.4 pts | 18.1 pts | 0 | 0 |
| Four-person study pod | 0.0 pts | 6.7 pts | 18.0 pts | 3 | 0 |
| Sleep-first recovery | 0.0 pts | 6.1 pts | 13.1 pts | 3 | 0 |
| **All 90 runs** | **0.0 pts** | **6.15 pts** | **19.5 pts** | **9** | **0** |

Every preset exam falls on a weekday, and no strategy places a study block during any exam. On every preset the spaced plan's last block ends no later than the equal split's or the cram baseline's. The four-person study pod agrees to stop by 21:15 each night, and its spaced plan ends by 20:45 while using no more study minutes than the equal split. The student athlete's last study block ends by 21:30, inside the 21:45 sleep guard before early practice.

## Exports and offline behavior

ExamBridge includes:

- deterministic canonical JSON workspace import and export with strict validation, including circular-reference, accessor, prototype-key, control-character, and depth checks
- RFC 4180 CSV schedule export with spreadsheet formula-injection neutralization, including full-width `=`, `+`, `-`, and `@` prefixes
- RFC 5545 calendar export in floating local or UTC-marked forms with byte-aware line folding, content-hashed event UIDs, four-digit years, no iTIP `METHOD`, and exam-start marker events when a plan has no study blocks
- a printable Markdown study brief that escapes table pipes, markup, and link brackets
- a compact print stylesheet for a one-page paper brief
- a web app manifest, service worker cache, and locally generated PNG icons; the service worker serves runtime assets stale-while-revalidate from `exambridge-cache-v27` (a cached copy answers at once while the network refreshes it in the background, so updates never freeze behind a cache-first entry) and only retires its own older `exambridge-cache-` caches
- local autosave that only ever stores a workspace that passed validation, so an invalid draft never replaces the last good plan
- a hand-written fixed-Huffman DEFLATE and CRC32 PNG encoder in the icon generator; no image library is used

## Project layout

```text
index.html                  application shell
styles.css                  notebook editorial interface and print layout
src/exambridge_engine.js    scheduling, recall, validation, pod, and export engine
src/presets.js              six curated realistic student presets
src/app.js                  browser interface and canvas visualizations
scripts/check.mjs           dependency and project hygiene checker
scripts/generate-icons.mjs  zero-dependency PNG icon generator
scripts/lead-sweep.mjs      90-run weakest-topic lead sweep across 6 presets and 15 daily caps
tests/exambridge.test.mjs   deterministic test suite
assets/                     generated application icons
```

## Privacy

Workspaces are stored only in browser localStorage unless the student explicitly exports JSON, CSV, calendar, or Markdown files, or copies a study-pod invite link or a full-plan share link. There are no analytics, remote fonts, remote scripts, or external service calls. A `#plan=` share link encodes the entire workspace inside the URL fragment: every course, topic, stability value, availability window, blocked commitment, pod roster with classmate first names and free times, and progress history. Anyone who receives a plan fragment can decode the full data, so share links only inside a trusted pod. The same applies to `#pod=` invite links, which carry the pod roster. Nothing is uploaded to a server; the data travels only inside the link itself.

## AI disclosure

AI coding tools wrote most of the code and tests. The forgetting curve is FSRS-inspired with a fixed formula, not a fitted FSRS model, and the recall forecasts are planning estimates rather than predictions of real exam scores.

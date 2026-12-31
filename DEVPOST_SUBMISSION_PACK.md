# ExamBridge - Devpost Submission Pack

**Division: Middle & High School**

Event: Cosmo Hacks 2026
Theme: Tech for Student and Community Life
App version: v27 (see the changelog in README.md)

## Tagline

Four finals, 11 days: does spacing your review protect your weakest topic better than splitting your time evenly?

## Elevator pitch

You have 1,350 minutes left before four exams. Does spacing your review actually protect your weakest topic better than splitting your time evenly?

Open the default sample schedule at aariv.xyz/exambridge/ and drag the daily cap to 135 minutes. In the exact same 1,350 study minutes, the weakest topic's projected readiness jumps from 70.9% (equal split) to 88.9% (spaced plan), an 18.0-point lead from ordering alone. The lead narrows to 0.0 points at 180-210 minutes per day when time is plentiful. Cramming uses only 38% to 53% of the spaced plan's study minutes across the six sample presets, so its lower score reflects both late timing and fewer total minutes.

Every preset and schedule in ExamBridge is a sample, synthetic scenario. No real student used this app, and no real student data is included. These are planning estimates from a fixed memory formula, not predicted grades.

ExamBridge is an original, offline-first finals-week planner with zero runtime and zero development dependencies. It combines three student-centered tools in one warm campus notebook interface: an exact-constraint study schedule optimizer, an FSRS-inspired forgetting and spaced-recall model, and a study-pod overlap and reciprocal peer-teaching planner. It is designed to keep working when campus Wi-Fi does not, and every headline number it shows can be recomputed by its test suite: 228 tests and 5240 assertions, all passing.

## Inspiration

Finals week breaks students in predictable ways: campus Wi-Fi dies, one sick day collapses a carefully balanced plan, and students chronically overestimate or underestimate how well they know each topic. Existing planners either require accounts and servers or offer heuristic guesses with no proof behind them. We wanted a planner that works offline by construction, shows its math instead of hiding it, and tells the truth when a plan cannot be saved.

## What it does

Core planner:

- Exact-constraint schedule optimizer. It materializes exact 30-minute or 45-minute candidate blocks from availability, class and work conflicts, daily caps, exam times (90 minutes by default, or an optional 15 to 480 minutes per course), and a sleep guard, then compares three strategies on the same slots: a spaced plan, an equal split, and a cram baseline labeled by its real window (26 to 32 hours across the six curated presets). The comparison reports weakest-topic recall, exam-day recall, daily balance (Jain's index), the time the last block ends, and total minutes.
- Cross-checked against brute-force enumeration on small instances. Workspaces with at most four topics and six candidate slots are exhaustively enumerated, and the test suite cross-checks the optimizer against a separately written brute-force enumeration that shares the same validity and scoring functions. Larger instances use a deterministic hybrid: marginal-gain greedy construction, an equal-time feasible seed, and steepest single-slot local improvement.
- FSRS-inspired forgetting model. Raw retrievability uses the power-law curve R(t, S) = (1 + t / (9S))^-1 with bounded multiplicative stability updates (duration, difficulty, recall timing, spacing, review count, and a hard ceiling). Exam-day predictions apply a pressure-robustness factor. These are planning estimates from a fixed formula, not a fitted model.
- Study-pod matcher. Weekly free time is converted to absolute minute offsets with minute-exact intersections. Peer teaching pairs a confident student (4 or 5) with a classmate (1 or 2). Small pods use branch-and-bound selection with exact placement confirmation; larger pods use a deterministic balanced-greedy fallback.
- Progress tracking that respects reality. Mark done pins finished blocks so they keep their exact time in every strategy. Missed a day? Re-plan remaining treats unfinished blocks as not done, keeps finished blocks as fixed history that seeds each topic's memory state, and re-optimizes every later day. Take a day off closes any future day. Import validation is strict, and an invalid draft never replaces the last good autosave.
- Exports and sharing. Canonical JSON workspace export with strict validation (circular-reference, accessor, prototype-key, control-character, and depth checks); RFC 4180 CSV with spreadsheet formula-injection neutralization including full-width prefixes; RFC 5545 calendar with byte-aware line folding, content-hashed event UIDs, and DST-safe UTC; an escaping-safe Markdown brief; a one-page print stylesheet; zero-backend #plan= share links with a 16000 character cap and a strict hand-written base64url codec (nothing is ever uploaded); and #pod= study-pod invite links.
- Offline first by construction. No network-required assets, no remote fonts or scripts, a stale-while-revalidate service worker (exambridge-cache-v27) that only retires its own older caches, and local-only autosave.

Version highlights (full changelog in README.md):

- v13 What-If Exam Shock. Four realistic finals-week shocks (sick day, exam moved 1 day earlier, daily cap cut by 60 minutes, protect more sleep by raising the sleep guard 1 hour up to a 10-hour ceiling) can be toggled in any combination. Each toggle re-runs the real deterministic optimizer on a shocked copy and shows exact before vs after deltas. Shocks that cannot apply report a clear not-applicable reason. v13 also added zero-backend #plan= share links and the print pairing sheet.
- v14 Bottleneck Advisor. Detects three bottleneck types with exact engine math: an under-reviewed high-weight exam, a forgetting cliff (recall decays past 1.5 stability periods before the exam while still below target), and an overloaded study day (at or above 85% of the daily cap). Recall deficits always outrank overload warnings. One-click Apply Suggested Recovery keeps only a tweak whose exact recomputed recall delta is strictly positive, and Undo Recovery restores the prior workspace exactly.
- v15 Daily Check-In. A missed-day simulator with exact before/after recall deltas and one-click Exact Undo, plus the adaptive re-scheduler that re-plans remaining days around finished history. Edge states (day beyond horizon, already past, already skipped, no blocks that day, zero remaining capacity) report honest messages. v15 also added the exam-week cognitive load and burnout heatmap SVG: stacked subject-mix bars per day, sleep-guard headroom markers, and peak-fatigue warnings, rendered with safe DOM.
- v16 Mastery Quick-Check & Forgetting-Curve Recalibrator. A student picks any active exam subject and completes a 3-question rapid diagnostic. Default preset subjects use 72 built-in deterministic concept-check questions across 24 courses (three per course, each with four options, a correct answer, and a difficulty weight); custom user exams fall back transparently to a self-rated quiz score from 0 to 100%. The engine computes exact Calibration Bias per topic (overconfident, calibrated, or underconfident, with a +/-10% threshold) and a bounded, deterministic mastery adjustment: the proportional shift is capped at 35% and the result is clamped strictly to the engine's valid stability bounds of 0.05 to 120 days. The panel previews the real optimizer live with before and after Expected Exam-Day Recall per exam and overall, exact Study Hours Reallocated, and proof that the sleep-guard and zero-clash invariants still hold. One click on Apply Calibration commits the calibrated workspace, and Exact Undo restores the prior mastery and schedule bit-for-bit. A pure-DOM SVG Confidence vs Verified Recall Calibration Strip renders each topic against a perfect-calibration diagonal, meeting WCAG AA contrast in both light and dark themes.
- v17 Calibration Strip right-edge clipping fix. The right-edge bias labels (+10%, -30%, -40%, and even -100% / +100%) could clip the % glyph at the right edge of the SVG card. The Calibration Strip renderer now uses a rightPad of 60 (up from 24) inside the SVG viewBox, so every bias label sits strictly inside the viewBox width with a generous right gutter of at least 18px at any viewport width. Added a regression test that parses the layout constants from the shipped source and verifies the widest possible bias label plus a minimum 18px right gutter always fits inside the SVG viewBox width.
- v18 judge-fault fixes. Five ranked trust faults fixed: (1) Daily Check-In now separates preview from Apply and reports honest recovered versus lost minutes and blocks; (2) concept-check answer keys are evenly balanced 18/18/18/18 across A/B/C/D with per-topic binding so calibration only adjusts tested topics; (3) strategy switches and answer edits immediately invalidate stale heatmap and calibration state; (4) the Bottleneck Advisor never recommends adding workload for an overloaded day; (5) the Calibration Strip uses readable HTML labels on mobile and the print brief fits one page on Letter and A4.
- v19 audit fixes. Fixes from an independent judge audit: topic-matched missed-day recovery with hard conservation bounds and separate extra-scheduled disclosure; advisor overload relief that must strictly reduce the flagged day without pushing another day into overload, with risk-category priority (recall deficits before overload); synchronous check-in preview invalidation with full-workspace snapshot comparison; calibration stale-DOM elimination on strategy and block-length changes; distinct Untested topic rendering (never null-coerced to 0%); syllabus-bound diagnostics with self-rating fallback on renamed courses; compounding-proof calibration fingerprints; prototype-safe ID lookups (toString, unit one); feasible-day sick-day selection; actual computed sleep-hours display; shared plot/scale grid alignment; stacked mobile rows with zero overlap; and assessor-scoped calibration minute reallocation.
- v20 re-audit fixes. All five remaining code blockers from a second independent re-audit: synchronous dual-preview invalidation with pending-timer cancellation before Apply; actionable calibration form rebuild; tested-topic name validation for syllabus binding; assessed-evidence-only fingerprints with bounded history; tested-topic-level minute attribution; shock toggle-off advisor refresh; honest advisor rejection reasons; availability horizon refresh with focus preservation; pod pairing independence labels; exact plot/scale alignment at all viewports; daily breakdown table; aria-labelledby radio groups; Jump to Next Block mobile link; and share-link privacy warning.
- v21 final re-audit fixes. All four P1 blockers from the independent final re-audit: (P1-1) tested-topic existence validation for syllabus binding so deleted or ID-replaced tested topics fall back to the self-rated quiz instead of scoring against absent IDs; (P1-2) factual per-topic time movement reporting without mastery inference, verified by a 24-course all-wrong audit; (P1-3) effective per-day cap display in the daily breakdown table respecting personal availability limits; (P1-4) shock preview staleness guards with synchronous invalidation on edit, live snapshot verification before Apply shock, and Apply Recovery disabled during an active shock preview.
- v22 Stress-Test Comparator. One button runs a 2-day flu outage, a busy club or lab crunch, and a surprise quiz compression through the real scheduler and shows them beside the current plan: weak-topic mastery floor, kept, rescheduled, and uncovered minutes, and a study-minutes sparkline. On the four-person study pod preset the 90.0% floor becomes 82.7%, 88.8%, and 85.6%. Any scenario applies in one click and resets to the exact baseline in one click, even after a reload.
- v23 independent audit repairs. Every P0, P1, and P2 defect from an independent adversarial judge audit fixed: share links and plan files carry the active strategy (all 9 sender/recipient combinations verified bit-identical); both exam moves share one strict interval-collision guard covering finished blocks in any course, all exams, and overnight sittings; previews are separated from committed plans in every export; reset restores the original strategy and dates; calibration reports MAE alongside signed bias with mixed-evidence flagging; self-rated and verified recall are distinguished everywhere; the pod matcher never invents ratings; and `__proto__`/`toString` topic IDs score cleanly through null-prototype maps.
- v26 earlier exam preview. See which course moved, which dates changed and how many original reviews now finish too late. The preview shows the revised course forecast and the next unfinished review under all selected shocks.
- v26 calendar reminders. Students can opt in to a ten-minute reminder before each unfinished study block. Each reminder names the topic and asks the student to explain it from memory before checking their notes.
- v27 AI disclosure footer. A visible footer below the planner states that AI coding tools wrote most of the code and tests. It meets WCAG AA contrast in both themes, adds no horizontal overflow at 390px or 1280px, and is hidden in print so the study brief still fits one page on Letter or A4.

## How we built it

- Vanilla HTML, CSS, and JavaScript with zero runtime and zero development dependencies. The empty dependency objects in package.json are enforced by the check script. No frameworks, no remote fonts or scripts, no build step.
- One deterministic engine module (src/exambridge_engine.js) shared by the browser app and the Node test suite through a UMD wrapper, so the exact same code runs in both.
- Hand-written codecs everywhere: a strict UTF-8 and base64url codec for share links (canonical encoding only, no overlong UTF-8, no surrogates, prototype-key scan, length caps) and a fixed-Huffman DEFLATE plus CRC32 PNG encoder in the icon generator, with no image library.
- The built-in Node test runner (node --test): 228 tests and 5240 assertions, with the exact assertion count printed at the end of every run.
- A project hygiene check (scripts/check.mjs) that verifies JavaScript syntax, the empty dependency objects, offline asset paths, PNG structure (signature, chunk CRCs, inflated size), manifest and service-worker asset existence, absence of external scheme strings in runtime code, and absence of UTF-8 en or em dash bytes in any file.
- Safe DOM only for SVG visualizations (createElementNS); a regression test enforces zero unsafe innerHTML in the calibration strip renderer.

## Challenges we ran into

- Cross-checking enumeration instead of claiming optimality. We built a separately written brute-force enumeration in the test suite that shares the same validity and scoring functions, and made the optimizer exhaustively enumerate small instances so the claim is cross-checked, not marketing.
- Byte-exact exports across spreadsheets and calendars. RFC 4180 formula-injection neutralization had to cover full-width =, +, -, and @ prefixes, and RFC 5545 required byte-aware line folding, content-hashed event UIDs, four-digit years, and DST-safe UTC.
- Share links with zero backend. Links are decoded with a strict hand-written codec that rejects malformed, oversized, and hostile hashes, and opening a link never touches the autosave until the student explicitly loads the plan.
- Honest edge states. Zero study time, shocks that cannot apply, missed days with no remaining capacity, an empty plan to diagnose, and an all-clear advisor each report a plain message instead of failing or pretending.
- Staying offline-first under a hygiene budget. Every runtime asset is local, and the check script rejects external scheme strings in runtime code, which forced hand-written codecs and a hand-rolled PNG encoder.

## Accomplishments that we're proud of

- 228 of 228 tests pass with EXACT_ASSERTION_COUNT=5240 and zero dependencies of any kind.
- The optimizer is cross-checked against a separately written brute-force enumeration on small instances.
- On all six curated presets the spaced plan lifts weakest-topic recall past both the equal split of the same slots and the cram baseline, with the cram gap ranging from 2.1 to 5.9 points (full table in README.md). On the four-person study pod preset the spaced plan reaches 90.0% vs 83.3% while using 45 fewer minutes (2655 vs 2700) and ending by 20:45.
- npm run check passes with zero errors (CHECK_PASSED).
- Ten releases (v13, v14, v15, v16, v17, v18, v19, v20, v21, v22) each shipped with regression tests, exact undo, and a service-worker cache bump, without breaking the suite.

## What we learned

- Deterministic, verifiable math builds more trust than a black-box score: every headline number in the app can be recomputed by the test suite.
- Strict input validation is a feature, not a chore: invalid drafts never replace the last good autosave, and hostile share links are rejected without touching user data.
- Constraints breed craft: zero dependencies forced hand-written codecs, a hand-rolled PNG encoder, and a hygiene check that keeps the project honest.
- Honest failure messages are part of the product. A planner that says "this shock cannot apply" clearly is more trustworthy than one that silently does nothing.

## What's next for ExamBridge

- Offer optional fitted per-student recall parameters, clearly labeled as estimates; the current curve is FSRS-inspired with a fixed formula, not a fitted model.
- Add more curated presets and concept-check courses, each landing with regression tests and a cache bump.

## Built with

Vanilla HTML, CSS, and JavaScript; the built-in Node test runner (node --test); Service Worker and Web App Manifest; Canvas and safe-DOM SVG visualizations; hand-written UTF-8 and base64url codecs; a hand-written fixed-Huffman DEFLATE and CRC32 PNG encoder. Zero runtime dependencies, zero development dependencies.

## Verified numbers

Every number below was measured directly in this repository:

- npm test: 228 tests, 228 pass, 0 fail, and the suite prints EXACT_ASSERTION_COUNT=5240.
- npm run check: CHECK_PASSED with errors=0 (CHECK_SUMMARY files=18 jsChecked=7, counted with this pack present).
- Service worker cache: exambridge-cache-v27 in sw.js, serving nine cached entries stale-while-revalidate.
- Concept checks: 72 built-in questions across 24 default preset courses, three per course.
- Stability bounds: validation and calibration both clamp to 0.05 to 120 days; the calibration shift is capped at 35% with a +/-10% bias threshold.
- Preset results (weakest-topic recall, spaced / equal split / cram): AP finals crunch 88.9% / 77.1% / 83.1%; STEM midterms 90.2% / 84.4% / 86.0%; Student athlete 86.3% / 84.2% / 83.6%; Commuter and part-time 84.8% / 82.4% / 80.4%; Four-person study pod 90.0% / 83.3% / 84.7%; Sleep-first recovery 87.2% / 83.4% / 85.1%.

## Links

The URLs below are written without the scheme prefix because the project hygiene check (scripts/check.mjs) rejects external scheme strings in every file except README.md; the full URLs are listed at the top of README.md.

- Live app: aariv.xyz/exambridge/
- Public repo: github.com/draarivpatel-ui/exambridge
- Demo video: youtu.be/mfrnZaDMtV0

## AI disclosure

AI coding tools wrote most of the code and tests. The forgetting curve is FSRS-inspired with a fixed formula, not a fitted FSRS model, and the recall forecasts are planning estimates rather than predictions of real exam scores.

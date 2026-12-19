# ExamBridge

ExamBridge is an original, offline-first finals-week planner built for Cosmo Hacks 2026 and the Tech for Student and Community Life theme. It combines three student-centered tools in one warm campus notebook interface:

- an exact-constraint study schedule optimizer for finals week
- an FSRS-inspired forgetting and spaced-recall model
- a study-pod overlap and reciprocal peer-teaching planner

The project has zero runtime dependencies, zero development dependencies, and no network-required assets. It is designed to keep working when campus Wi-Fi does not.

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

The check script verifies JavaScript syntax, the empty dependency objects, offline asset paths, PNG signatures, absence of external scheme strings, and absence of UTF-8 en or em dash bytes. The test suite uses the built-in Node test runner and prints its exact assertion count.

Useful regeneration command:

```sh
npm run icons
```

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

The scheduler first materializes exact 30-minute or 45-minute candidate blocks from availability, class and work conflicts, daily caps, exam times, and the sleep guard. Touching availability windows are merged before short pieces are dropped, blocked commitments are rounded outward to whole minutes so a short one never disappears, and candidate starts step by the greatest common divisor of the block length and the minimum spacing (at least 15 minutes) plus one right-aligned start per window. Candidates may overlap; every strategy assigns at most one of any overlapping set. Assignments never overlap blocked windows, never exceed daily caps, and repeat reviews obey minimum spacing. Slot timestamps are always recomputed from the day and minute fields, so a forged timestamp cannot move a block past an exam. Recall targets are course-level by default and can optionally be overridden on individual topics.

For instances with at most four topics and six candidate slots, ExamBridge exhaustively enumerates assignments. The test suite compares this optimizer with an independent brute-force oracle. Larger instances use a deterministic hybrid: marginal-gain greedy construction, an equal-time feasible seed, and steepest single-slot local improvement under the exact objective. The strategy comparison then reports weakest-topic recall, exam recall, daily balance (Jain's index of daily study minutes, shown as a percent with the peak day), the time the last study block ends, and total minutes for the spaced plan, an equal split of the same slots, and a cram baseline. The cram baseline is labeled by its real window: each preset's `cramWindowHours` (26 to 32 hours), so the study-pod preset shows "Cram (last 30h)".

### Study-pod matcher

Weekly free time is converted to absolute minute offsets. Pairwise and full-pod intersections are exact at minute resolution. Peer teaching matches a confident student scoring 4 or 5 with a classmate scoring 1 or 2. Small pods use branch-and-bound selection for maximum total mastery lift with teaching-load spread as the tie-break. Capacity only counts overlap pieces long enough for a whole session, and every candidate selection is confirmed by an exact placement search before it can win: starts are drawn from overlap starts plus whole session lengths, which is a complete set because any feasible plan can be shifted earlier onto those times. Larger or over-constrained pods use a deterministic balanced-greedy fallback.

## Exports and offline behavior

ExamBridge includes:

- deterministic canonical JSON workspace import and export with strict validation, including circular-reference, accessor, prototype-key, control-character, and depth checks
- RFC 4180 CSV schedule export with spreadsheet formula-injection neutralization, including full-width `=`, `+`, `-`, and `@` prefixes
- RFC 5545 calendar export in floating local or UTC-marked forms with byte-aware line folding, content-hashed event UIDs, four-digit years, no iTIP `METHOD`, and exam-start marker events when a plan has no study blocks
- a printable Markdown study brief that escapes table pipes, markup, and link brackets
- a compact print stylesheet for a one-page paper brief
- a web app manifest, service worker cache, and locally generated PNG icons; the service worker only retires its own older `exambridge-cache-` caches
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
tests/exambridge.test.mjs   deterministic test suite
assets/                     generated application icons
```

## Privacy

Workspaces are stored only in browser localStorage unless the student explicitly exports JSON, CSV, calendar, or Markdown files. There are no analytics, remote fonts, remote scripts, or external service calls.

## AI disclosure

ExamBridge was built for Cosmo Hacks 2026 with substantial help from AI coding assistants. The human entrant chose the problem, set the requirements and design direction, and reviewed the results; AI assistants wrote most of the code, tests, styling, and this README, and iterated on them against the automated checks. The forgetting curve is FSRS-inspired with a fixed formula, not a fitted FSRS model, and the recall forecasts are planning estimates rather than predictions of real exam scores.

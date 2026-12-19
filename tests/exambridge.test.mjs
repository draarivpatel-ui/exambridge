import test, { after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const testDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(testDir, "..");
const require = createRequire(import.meta.url);
const engine = require("../src/exambridge_engine.js");
const presets = require("../src/presets.js");

let assertionCount = 0;

function counted() {
  assertionCount += 1;
}

function ok(value, message) {
  counted();
  assert.ok(value, message);
}

function equal(actual, expected, message) {
  counted();
  assert.equal(actual, expected, message);
}

function deepEqual(actual, expected, message) {
  counted();
  assert.deepEqual(actual, expected, message);
}

function almost(actual, expected, tolerance, message) {
  counted();
  assert.ok(Math.abs(actual - expected) <= tolerance, message + " (expected " + expected + ", received " + actual + ")");
}

function greater(actual, minimum, message) {
  counted();
  assert.ok(actual > minimum, message + " (expected > " + minimum + ", received " + actual + ")");
}

function greaterEqual(actual, minimum, message) {
  counted();
  assert.ok(actual >= minimum, message + " (expected >= " + minimum + ", received " + actual + ")");
}

function less(actual, maximum, message) {
  counted();
  assert.ok(actual < maximum, message + " (expected < " + maximum + ", received " + actual + ")");
}

function throwsCounted(callback, matcher, message) {
  counted();
  assert.throws(callback, matcher, message);
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function matchesAvoidDoubleBooking(matches) {
  return matches.every(function firstMatch(first, firstIndex) {
    return matches.every(function secondMatch(second, secondIndex) {
      if (firstIndex >= secondIndex) {
        return true;
      }
      const sharesStudent = [first.teacherId, first.learnerId].includes(second.teacherId) || [first.teacherId, first.learnerId].includes(second.learnerId);
      if (!sharesStudent || first.day !== second.day) {
        return true;
      }
      return first.endMin <= second.startMin || second.endMin <= first.startMin;
    });
  });
}

function smallWorkspace() {
  return {
    meta: {
      name: "Oracle fixture",
      startDate: "2026-01-05"
    },
    settings: {
      blockMinutes: 45,
      maxDailyStudyMinutes: 90,
      sleepGuardHours: 6.5,
      morningHour: 6,
      minSpacingMinutes: 90,
      cramWindowHours: 24,
      examHour: 9
    },
    courses: [
      {
        id: "c1",
        name: "Course One",
        examDay: 2,
        examHour: 9,
        weight: 1,
        targetRecall: 0.8,
        topics: [
          { id: "t1", name: "Topic Alpha", difficulty: 7, stability: 1.2, weight: 1, lastReviewDay: 0 },
          { id: "t2", name: "Topic Beta", difficulty: 5, stability: 1.5, weight: 1, lastReviewDay: 0 }
        ]
      },
      {
        id: "c2",
        name: "Course Two",
        examDay: 3,
        examHour: 9,
        weight: 1,
        targetRecall: 0.8,
        topics: [
          { id: "t3", name: "Topic Gamma", difficulty: 8, stability: 1, weight: 1, lastReviewDay: 0 },
          { id: "t4", name: "Topic Delta", difficulty: 6, stability: 1.4, weight: 1, lastReviewDay: 0 }
        ]
      }
    ],
    availability: [
      { day: 0, maxMinutes: 90, windows: [{ start: 8, end: 10.25 }] },
      { day: 1, maxMinutes: 90, windows: [{ start: 8, end: 10.25 }] }
    ],
    blocked: [],
    pod: { students: [] }
  };
}

function singleTopicWorkspace(overrides) {
  const settings = Object.assign({
    blockMinutes: 30,
    maxDailyStudyMinutes: 120,
    sleepGuardHours: 8,
    morningHour: 6,
    minSpacingMinutes: 45,
    cramWindowHours: 24,
    examHour: 12
  }, overrides && overrides.settings);
  return {
    meta: { name: "Regression fixture", startDate: (overrides && overrides.startDate) || "2026-01-05" },
    settings,
    courses: [
      {
        id: "bio",
        name: "Biology",
        examDay: (overrides && overrides.examDay) || 1,
        examHour: (overrides && overrides.examHour) || 12,
        weight: 1,
        targetRecall: 0.8,
        topics: [{ id: "cells", name: "Cells", difficulty: 6, stability: 1.2, weight: 1, lastReviewDay: 0 }]
      }
    ],
    availability: (overrides && overrides.availability) || [{ day: 0, maxMinutes: 120, windows: [{ start: 8, end: 9.25 }] }],
    blocked: (overrides && overrides.blocked) || [],
    pod: { students: [] }
  };
}

function slotsOverlapMinutes(slot, startMin, endMin) {
  return slot.startMin < endMin && startMin < slot.endMin;
}

const STORAGE_KEY = "exambridge.workspace.v1";

// Runs the real src/app.js against a small fake DOM so boot and edit behavior is tested in the
// shipped code path. Timers are queued and flushed by hand, and every storage write is recorded.
function bootApp(initialStorage) {
  const store = new Map(initialStorage == null ? [] : [[STORAGE_KEY, initialStorage]]);
  const writes = [];
  const timers = new Map();
  let nextTimer = 1;
  const gradient = { addColorStop: function addColorStop() {} };
  const context = new Proxy({}, {
    get: function getMember(target, name) {
      if (name in target) {
        return target[name];
      }
      if (name === "measureText") {
        return function measureText(text) { return { width: String(text).length * 6 }; };
      }
      return function drawCall() { return gradient; };
    }
  });
  function makeElement(id) {
    const listeners = {};
    const attributes = {};
    return {
      id, listeners, attributes, dataset: {}, style: {}, hidden: false, textContent: "", innerHTML: "", value: "",
      clientWidth: 760,
      classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
      addEventListener(type, handler) { listeners[type] = handler; },
      setAttribute(name, value) { attributes[name] = String(value); },
      getAttribute(name) { return name in attributes ? attributes[name] : null; },
      removeAttribute(name) { delete attributes[name]; },
      getBoundingClientRect() { return { left: 0, top: 0, width: 760, height: 340 }; },
      getContext() { return context; },
      querySelectorAll() { return []; },
      querySelector() { return null; },
      closest() { return null; },
      appendChild() {}, remove() {}, focus() {}, select() {}, click() {}
    };
  }
  const elements = new Map();
  const documentObject = {
    body: makeElement("body"),
    documentElement: makeElement("html"),
    getElementById(id) {
      if (!elements.has(id)) {
        elements.set(id, makeElement(id));
      }
      return elements.get(id);
    },
    querySelectorAll() { return []; },
    querySelector(selector) { return documentObject.getElementById(selector); },
    createElement: makeElement,
    addEventListener() {}
  };
  const windowObject = {
    ExamBridgeEngine: engine,
    ExamBridgePresets: presets,
    devicePixelRatio: 1,
    location: { protocol: "file:" },
    addEventListener() {},
    confirm() { return true; },
    setTimeout(callback) { timers.set(nextTimer, callback); nextTimer += 1; return nextTimer - 1; },
    clearTimeout(id) { timers.delete(id); }
  };
  const localStorageObject = {
    getItem(key) { return store.has(key) ? store.get(key) : null; },
    setItem(key, value) { writes.push(["set", key]); store.set(key, String(value)); },
    removeItem(key) { writes.push(["remove", key]); store.delete(key); }
  };
  vm.runInNewContext(readFileSync(path.join(projectRoot, "src", "app.js"), "utf8"), {
    window: windowObject,
    document: documentObject,
    localStorage: localStorageObject,
    navigator: {},
    getComputedStyle() { return { fontFamily: "sans-serif", getPropertyValue() { return "#123456"; } }; },
    console
  }, { filename: "app.js" });
  return {
    writes,
    element: documentObject.getElementById,
    saved() { return localStorageObject.getItem(STORAGE_KEY); },
    flushTimers() {
      const pending = Array.from(timers.values());
      timers.clear();
      pending.forEach(function run(callback) { callback(); });
    },
    editPodWindows(studentIndex, text) {
      const input = makeElement("free-windows");
      input.dataset.studentField = "freeWindows";
      input.value = text;
      input.closest = function closest(selector) {
        return selector === "[data-student-index]" ? { dataset: { studentIndex: String(studentIndex) } } : null;
      };
      documentObject.getElementById("pod-editor").listeners.input({ target: input });
      return input;
    }
  };
}

test("FSRS-inspired retrievability curve is exact and monotonic", function () {
  equal(engine.retrievability(0, 2), 1, "retrievability at zero elapsed days is exactly one");
  almost(engine.retrievability(18, 2), 0.5, 1e-12, "retrievability at 9S days is exactly one half");
  almost(engine.retrievability(4.5, 2), 0.8, 1e-12, "power-law curve matches direct evaluation");
  const decaySeries = [0, 1, 2, 5, 10, 20].map(function recallAt(day) {
    return engine.retrievability(day, 2.5);
  });
  for (let index = 1; index < decaySeries.length; index += 1) {
    less(decaySeries[index], decaySeries[index - 1], "retrievability strictly decays with elapsed time");
  }
  const stabilitySeries = [0.5, 1, 2, 5, 10].map(function recallFor(stability) {
    return engine.retrievability(3, stability);
  });
  for (let index = 1; index < stabilitySeries.length; index += 1) {
    greater(stabilitySeries[index], stabilitySeries[index - 1], "higher stability strictly slows forgetting");
  }
  almost(engine.inferElapsedDays(2, 0.8), 4.5, 1e-12, "elapsed-day inversion matches the power-law curve exactly");
  almost(engine.retrievability(engine.inferElapsedDays(3.5, 0.73), 3.5), 0.73, 1e-12, "elapsed-day inversion round-trips through retrievability");
  less(engine.examRecallProbability(2, 3, 6), engine.retrievability(2, 3), "pressure-adjusted exam recall never exceeds raw retrievability");
  throwsCounted(function invalidTime() { engine.retrievability(-1, 2); }, RangeError, "negative elapsed time is rejected");
  throwsCounted(function invalidStability() { engine.retrievability(1, 0); }, RangeError, "zero stability is rejected");
  throwsCounted(function invalidInverseRecall() { engine.inferElapsedDays(2, 0); }, RangeError, "zero recall has no finite inverse elapsed time");
});

test("stability update has optimal timing, cramming decay, monotonicity, and bounds", function () {
  const base = { stability: 2, minutes: 45, difficulty: 6, reviewCount: 0, elapsedDays: 1 };
  const optimal = engine.explainStabilityUpdate(Object.assign({}, base, { retrievability: 0.8 }));
  const tooFresh = engine.explainStabilityUpdate(Object.assign({}, base, { retrievability: 0.99 }));
  const tooLate = engine.explainStabilityUpdate(Object.assign({}, base, { retrievability: 0.4 }));
  greater(optimal.gain, tooFresh.gain, "review near the optimal recall band beats very fresh review");
  greater(optimal.gain, tooLate.gain, "review near the optimal recall band beats overly delayed review");
  const sameDay = engine.explainStabilityUpdate(Object.assign({}, base, { retrievability: 0.95, elapsedDays: 0.03 }));
  const spaced = engine.explainStabilityUpdate(Object.assign({}, base, { retrievability: 0.8, elapsedDays: 1.2 }));
  less(sameDay.gain, spaced.gain, "same-day cramming produces a diminished stability gain");
  const zeroDuration = engine.explainStabilityUpdate(Object.assign({}, base, { minutes: 0, retrievability: 0.8 }));
  equal(zeroDuration.gain, 0, "zero minutes produces zero stability gain");
  const expectedRawGain = (1.7 + 0.1 * 45) * (1.25 - 0.055 * 6) * (0.42 + 0.58 * (1 / 1.5));
  const expectedGain = expectedRawGain * (1 - 2 / engine.MAX_STABILITY_DAYS);
  almost(optimal.gain, expectedGain, 1e-12, "stability update matches its exact published arithmetic");
  almost(optimal.stability, 2 + expectedGain, 1e-12, "updated stability equals initial stability plus exact gain");
  const starts = [1, 2, 4, 8, 16];
  const outcomes = starts.map(function updateFor(stability) {
    return engine.updateStability(Object.assign({}, base, { stability, retrievability: 0.8 }));
  });
  for (let index = 0; index < outcomes.length; index += 1) {
    greater(outcomes[index], starts[index], "a focused block strictly increases stability");
    less(outcomes[index], engine.MAX_STABILITY_DAYS, "stability remains strictly bounded");
    if (index > 0) {
      greater(outcomes[index], outcomes[index - 1], "updated stability is monotonic in initial stability");
    }
  }
  let iterative = 1;
  for (let reviewCount = 0; reviewCount < 5; reviewCount += 1) {
    const next = engine.updateStability({ stability: iterative, minutes: 45, difficulty: 6, retrievability: 0.8, reviewCount, elapsedDays: 1 });
    greater(next, iterative, "repeated reviews strictly increase stability as review count grows");
    iterative = next;
  }
  const repetitionGains = [0, 1, 2, 4].map(function gainFor(reviewCount) {
    return engine.explainStabilityUpdate(Object.assign({}, base, { retrievability: 0.8, reviewCount })).gain;
  });
  for (let index = 1; index < repetitionGains.length; index += 1) {
    less(repetitionGains[index], repetitionGains[index - 1], "fixed-input marginal gain diminishes monotonically with review count");
  }
  const nearCap = engine.updateStability({ stability: 360, minutes: 45, difficulty: 3, retrievability: 0.8, reviewCount: 2, elapsedDays: 1 });
  greater(nearCap, 360, "near-cap stability still increases by a bounded positive amount");
  less(nearCap, engine.MAX_STABILITY_DAYS, "near-cap stability never crosses the hard upper bound");
  less(engine.updateStability({ stability: 500, minutes: 45, difficulty: 3, retrievability: 0.8, reviewCount: 2, elapsedDays: 1 }), engine.MAX_STABILITY_DAYS, "out-of-range input stability is still normalized below the hard upper bound");
  greater(engine.examPressureFactor(8, 6), engine.examPressureFactor(1, 6), "pressure-adjusted recall rewards durable stability");
});

test("small-instance optimizer matches the independent brute-force oracle", function () {
  const workspace = smallWorkspace();
  const validation = engine.validateWorkspace(workspace);
  equal(validation.valid, true, "oracle fixture validates");
  deepEqual(validation.errors, [], "oracle fixture has no validation errors");
  const slots = engine.generateCandidateSlots(workspace);
  equal(slots.length, 6, "oracle fixture has exactly six candidate slots");
  equal(engine.topicCatalog(workspace).length, 4, "oracle fixture has exactly four topics");
  const exact = engine.exactOptimize(workspace, slots);
  const oracle = engine.oracleSchedule(workspace, slots);
  almost(exact.score, oracle.score, 1e-9, "exact optimizer score matches brute-force oracle score");
  deepEqual(exact.assignments, oracle.assignments, "exact optimizer assignment matches brute-force oracle assignment");
  equal(engine.assignmentIsValid(workspace, slots, exact.assignments), true, "oracle-winning assignment satisfies hard constraints");
  const simulated = engine.simulateAssignments(workspace, slots, exact.assignments);
  almost(simulated.overallReadiness, exact.score, 1e-9, "reported objective is the exact simulated readiness");
  const overlapSlots = [
    { day: 0, startMin: 480, endMin: 525, minutes: 45 },
    { day: 0, startMin: 495, endMin: 540, minutes: 45 }
  ];
  const twoTopics = [engine.topicCatalog(workspace)[0].key, engine.topicCatalog(workspace)[1].key];
  equal(engine.assignmentIsValid(workspace, overlapSlots, twoTopics), false, "overlapping candidate slots may not both receive study blocks");
  const adjacentSlots = [
    { day: 0, startMin: 480, endMin: 525, minutes: 45 },
    { day: 0, startMin: 525, endMin: 570, minutes: 45 }
  ];
  equal(engine.assignmentIsValid(workspace, adjacentSlots, twoTopics), true, "back-to-back non-overlapping candidate slots remain valid");
  const scheduled = engine.scheduleWorkspace(workspace, "spaced_optimal");
  equal(engine.assignmentIsValid(workspace, scheduled.slots, scheduled.assignments), true, "public schedule slots can be round-tripped through the constraint validator");
  equal(Number.isFinite(engine.simulateAssignments(workspace, scheduled.slots, scheduled.assignments).overallReadiness), true, "public schedule slots can be round-tripped through simulation");
});

test("spaced optimizer beats cram and equal-time baselines on a realistic STEM load", function () {
  const workspace = presets.getPreset("stem_midterms");
  const comparison = engine.compareStrategies(workspace);
  greater(comparison.advantageVsCram, 2, "spaced optimizer has a substantial recall advantage over cramming");
  greater(comparison.advantageVsEqual, 0.2, "spaced optimizer has a recall advantage over equal time");
  greater(comparison.spaced.metrics.worstTopicRecallPercent, comparison.cram.metrics.worstTopicRecallPercent, "spaced optimizer improves the weakest topic versus cramming");
  greater(comparison.spaced.metrics.worstTopicRecallPercent, comparison.equal.metrics.worstTopicRecallPercent, "spaced optimizer improves the weakest topic versus equal time");
  less(comparison.cram.metrics.jainFairness, comparison.spaced.metrics.jainFairness, "cramming creates a less balanced daily load");
  greaterEqual(comparison.spaced.metrics.totalMinutes, comparison.cram.metrics.totalMinutes, "spaced plan uses at least as much available study capacity");
  equal(comparison.spaced.metrics.sleepCompliancePercent, 100, "spaced plan satisfies the sleep guard");
  equal(comparison.cram.metrics.sleepCompliancePercent, 100, "cram baseline is still constrained by the sleep guard");
  almost(comparison.spaced.objectiveScore, comparison.spaced.metrics.examRecallPercent, 0.0001, "incremental local-search objective agrees with exact final simulation");
});

test("daily caps, blocked windows, spacing, and sleep guard are hard invariants", function () {
  const workspace = presets.getPreset("student_athlete");
  const result = engine.scheduleWorkspace(workspace, "spaced_optimal");
  equal(result.metrics.sleepCompliancePercent, 100, "all scheduled blocks comply with sleep protection");
  const capByDay = new Map(workspace.availability.map(function capFor(entry) {
    return [entry.day, Math.min(entry.maxMinutes, workspace.settings.maxDailyStudyMinutes)];
  }));
  const loadByDay = new Map();
  result.blocks.forEach(function countLoad(block) {
    loadByDay.set(block.day, (loadByDay.get(block.day) || 0) + block.minutes);
  });
  loadByDay.forEach(function checkLoad(minutes, day) {
    greaterEqual(capByDay.get(day) || 0, minutes, "daily study minutes never exceed the hard cap");
  });
  const cutoffMinutes = Math.round(engine.sleepCutoffHour(workspace.settings) * 60);
  const morningMinutes = Math.round(workspace.settings.morningHour * 60);
  result.blocks.forEach(function checkBlock(block) {
    greaterEqual(block.startMin, morningMinutes, "no block starts inside the protected morning sleep interval");
    greaterEqual(cutoffMinutes, block.endMin, "no block ends inside the protected evening sleep interval");
  });
  const lastEndByTopic = new Map();
  result.blocks.forEach(function checkSpacing(block) {
    const previous = lastEndByTopic.get(block.key);
    if (previous != null) {
      greaterEqual((block.day * 1440 + block.endMin) - previous, workspace.settings.minSpacingMinutes, "repeat reviews respect minimum spacing");
    }
    lastEndByTopic.set(block.key, block.day * 1440 + block.endMin);
  });
  workspace.blocked.forEach(function checkBlocked(blockedWindow) {
    result.blocks.filter(function sameDay(block) { return block.day === blockedWindow.day; }).forEach(function checkOverlap(block) {
      const overlap = Math.max(0, Math.min(block.endMin, blockedWindow.end * 60) - Math.max(block.startMin, blockedWindow.start * 60));
      equal(overlap, 0, "study blocks never overlap blocked class, work, or practice windows");
    });
  });
  const firstTopicKey = engine.topicCatalog(workspace)[0].key;
  equal(engine.assignmentIsValid(workspace, [{ day: 0, startMin: 960, endMin: 990, minutes: 30 }], [firstTopicKey]), false, "constraint validation rejects a slot inside blocked practice time");
  equal(engine.assignmentIsValid(workspace, [{ day: 0, startMin: 330, endMin: 360, minutes: 30 }], [firstTopicKey]), false, "constraint validation rejects a slot inside protected sleep time");
});

test("study-pod intersections are minute-exact and peer teaching is balanced", function () {
  const students = [
    {
      id: "a",
      name: "Ari",
      freeWindows: [{ day: 1, start: 16.25, end: 18.5 }],
      confidence: { Calculus: 5, Biology: 2 }
    },
    {
      id: "b",
      name: "Bea",
      freeWindows: [{ day: 1, start: 16.75, end: 18 }],
      confidence: { Calculus: 2, Biology: 5 }
    },
    {
      id: "c",
      name: "Cam",
      freeWindows: [{ day: 1, start: 17, end: 19 }],
      confidence: { Calculus: 3, Biology: 3 }
    }
  ];
  const pairs = engine.pairwisePodIntersections(students);
  const ab = pairs.find(function findPair(pair) { return pair.a === "a" && pair.b === "b"; });
  equal(ab.totalMinutes, 75, "pair overlap is exact to the minute");
  equal(ab.intervals[0].startMin, 1005, "pair overlap starts at 16:45 exactly");
  equal(ab.intervals[0].endMin, 1080, "pair overlap ends at 18:00 exactly");
  const full = engine.fullPodIntersection(students);
  equal(full.totalMinutes, 60, "full pod overlap is exact to the minute");
  equal(full.intervals[0].startMin, 1020, "full pod overlap starts at 17:00 exactly");
  equal(full.intervals[0].endMin, 1080, "full pod overlap ends at 18:00 exactly");
  const midnightStudents = [
    { id: "late_a", name: "Late A", freeWindows: [{ day: 0, start: 23, end: 24 }, { day: 1, start: 0, end: 1 }], confidence: { Calculus: 4 } },
    { id: "late_b", name: "Late B", freeWindows: [{ day: 0, start: 23, end: 24 }, { day: 1, start: 0, end: 1 }], confidence: { Calculus: 2 } }
  ];
  const midnightPair = engine.pairwisePodIntersections(midnightStudents)[0];
  equal(midnightPair.totalMinutes, 120, "midnight-adjacent weekly windows retain exact total overlap minutes");
  equal(midnightPair.intervals.length, 2, "midnight-adjacent windows remain representable as day-bound intervals");
  equal(midnightPair.intervals[0].end, "24:00", "midnight interval endpoints use explicit end-of-day labels");
  equal(midnightPair.intervals.every(function dayBound(interval) { return interval.endMin > interval.startMin; }), true, "pod intervals never wrap within a single day");

  const podWorkspace = presets.getPreset("study_pod_four");
  const matched = engine.matchStudyPod(podWorkspace.pod, { sessionMinutes: 30 });
  equal(matched.pairIntersections.length, 6, "four students produce six exact pairwise intersections");
  equal(matched.fullIntersection.totalMinutes, 180, "curated pod has exactly three hours of full weekly overlap");
  equal(matched.matches.length, 5, "curated pod produces five deterministic peer-teaching sessions");
  equal(matched.totalMasteryLift, 450, "curated pod maximizes high-value reciprocal teaching lift");
  greaterEqual(matched.teachingBalanceIndex, 0.85, "teaching load remains balanced across classmates");
  greaterEqual(30, matched.teachingLoadSpreadMinutes, "teaching load spread stays within one session");
  matched.matches.forEach(function checkMatch(match) {
    greaterEqual(match.teacherConfidence, 4, "peer teachers have high confidence");
    greaterEqual(2, match.learnerConfidence, "peer learners have low confidence");
    equal(match.minutes, 30, "peer-teaching sessions use exact planned minutes");
  });
  equal(matched.matchingMethod, "exact_lift_branch_and_bound", "curated pod uses the exact small-pod teaching optimizer");
  equal(matchesAvoidDoubleBooking(matched.matches), true, "curated pod never double-books a classmate");
  throwsCounted(function invalidSession() { engine.matchStudyPod(podWorkspace.pod, { sessionMinutes: 0 }); }, /positive integer/, "pod matching rejects non-positive session lengths");

  const tiePod = {
    students: [
      { id: "learner", name: "Learner", freeWindows: [{ day: 1, start: 16, end: 20 }], confidence: { Alpha: 1, Beta: 1 } },
      { id: "teacher_b", name: "Teacher B", freeWindows: [{ day: 1, start: 16, end: 20 }], confidence: { Alpha: 5, Beta: 3 } },
      { id: "teacher_c", name: "Teacher C", freeWindows: [{ day: 1, start: 16, end: 20 }], confidence: { Alpha: 5, Beta: 5 } }
    ]
  };
  const tieMatched = engine.matchStudyPod(tiePod, { sessionMinutes: 30 });
  equal(tieMatched.matchingMethod, "exact_lift_branch_and_bound", "tie fixture also uses exact matching");
  equal(tieMatched.matches.length, 2, "tie fixture schedules both high-lift topics");
  equal(tieMatched.teachingLoadSpreadMinutes, 30, "equal-lift alternatives prefer balanced teaching load");
  equal(tieMatched.matches.some(function hasB(match) { return match.teacherId === "teacher_b" && match.topic === "Alpha"; }), true, "balance tie-break distributes Alpha to the second teacher");
  equal(matchesAvoidDoubleBooking(tieMatched.matches), true, "peer-teaching sessions never double-book a student");
});

test("all six curated presets validate and schedule deterministically", function () {
  const expected = [
    "ap_finals_crunch",
    "stem_midterms",
    "student_athlete",
    "commuter_part_time",
    "study_pod_four",
    "sleep_first_recovery"
  ];
  deepEqual(presets.listPresets().map(function pickId(preset) { return preset.id; }), expected, "exactly the six required presets are exported");
  expected.forEach(function checkPreset(id) {
    const workspace = presets.getPreset(id);
    const validation = engine.validateWorkspace(workspace);
    equal(validation.valid, true, id + " validates");
    const comparison = engine.compareStrategies(workspace);
    const first = comparison.spaced;
    const second = engine.scheduleWorkspace(workspace, "spaced_optimal");
    greater(first.blocks.length, 0, id + " schedules at least one study block");
    equal(first.courseOutcomes.length, workspace.courses.length, id + " reports every course");
    greater(first.topicOutcomes.length, 0, id + " reports topic-level recall");
    equal(JSON.stringify(first.metrics), JSON.stringify(second.metrics), id + " metrics are deterministic");
    deepEqual(first.assignments, second.assignments, id + " assignments are deterministic");
    [comparison.spaced, comparison.cram, comparison.equal].forEach(function checkGeneratedAssignments(result) {
      equal(engine.assignmentIsValid(workspace, result.slots, result.assignments), true, id + " " + result.strategy + " assignments satisfy every hard constraint");
      equal(result.assignments.filter(Boolean).length, result.blocks.length, id + " " + result.strategy + " simulates every assigned block exactly once");
    });
  });
});

test("hostile and malformed workspaces are rejected with clear errors", function () {
  const valid = smallWorkspace();
  const cases = [];
  cases.push(["null payload", null]);
  cases.push(["empty object", {}]);
  const nanPayload = clone(valid);
  nanPayload.courses[0].topics[0].difficulty = NaN;
  cases.push(["NaN difficulty", nanPayload]);
  const infinityPayload = clone(valid);
  infinityPayload.courses[0].topics[0].stability = Infinity;
  cases.push(["infinite stability", infinityPayload]);
  const negativePayload = clone(valid);
  negativePayload.courses[0].examDay = -2;
  cases.push(["negative exam day", negativePayload]);
  const hostilePrototype = JSON.parse(JSON.stringify(valid).slice(0, -1) + ",\"__proto__\":{}}");
  cases.push(["prototype pollution key", hostilePrototype]);
  const hostileConstructor = clone(valid);
  hostileConstructor.constructor = { polluted: true };
  cases.push(["constructor key", hostileConstructor]);
  const badPod = clone(valid);
  badPod.pod.students = [{ id: "one", name: "Only One", freeWindows: [{ day: 1, start: 8, end: 9 }], confidence: { Calculus: 3 } }];
  cases.push(["single-person pod", badPod]);
  const circularPayload = clone(valid);
  circularPayload.circularSelf = circularPayload;
  cases.push(["circular reference", circularPayload]);
  const controlPayload = clone(valid);
  controlPayload.courses[0].name = "Bad\nName";
  cases.push(["control character in course name", controlPayload]);
  cases.forEach(function checkCase(item) {
    const validation = engine.validateWorkspace(item[1]);
    equal(validation.valid, false, item[0] + " is rejected");
    greater(validation.errors.length, 0, item[0] + " produces at least one clear error");
    equal(validation.errors.every(function stringError(error) { return typeof error === "string" && error.length > 5; }), true, item[0] + " errors are descriptive strings");
  });
  let getterInvoked = false;
  const accessorPayload = clone(valid);
  Object.defineProperty(accessorPayload.courses[0], "maliciousAccessor", {
    enumerable: true,
    get() {
      getterInvoked = true;
      return 1;
    }
  });
  equal(engine.validateWorkspace(accessorPayload).valid, false, "accessor properties are rejected as hostile input");
  equal(getterInvoked, false, "hostile accessors are never invoked during validation");
  let deepValue = {};
  for (let depth = 0; depth < 80; depth += 1) {
    deepValue = { nested: deepValue };
  }
  const deepPayload = clone(valid);
  deepPayload.deeplyNested = deepValue;
  equal(engine.validateWorkspace(deepPayload).valid, false, "excessively deep hostile nesting is rejected without overflowing");
  const nonJsonPayload = clone(valid);
  nonJsonPayload.unsupportedDate = new Date(0);
  equal(engine.validateWorkspace(nonJsonPayload).valid, false, "non-JSON object values are rejected");
  const imported = engine.importWorkspaceJSON("{not valid json");
  equal(imported.valid, false, "malformed JSON is rejected");
  greater(imported.errors.length, 0, "malformed JSON produces a parse error");
});

test("workspace JSON round-trip is canonical and deterministic", function () {
  presets.listPresets().forEach(function checkRoundTrip(preset) {
    const workspace = presets.getPreset(preset.id);
    const roundTrip = engine.jsonRoundTrip(workspace);
    equal(roundTrip.equal, true, preset.id + " JSON round-trips exactly");
    const exported = engine.exportWorkspaceJSON(workspace);
    const imported = engine.importWorkspaceJSON(exported);
    equal(imported.valid, true, preset.id + " exported JSON imports cleanly");
    equal(imported.json, exported, preset.id + " canonical JSON is byte-stable");
    deepEqual(imported.workspace, engine.normalizeWorkspace(workspace), preset.id + " normalized object is stable");
  });
});

test("optional topic-level recall targets validate and survive canonical round-trip", function () {
  const workspace = clone(smallWorkspace());
  workspace.courses[0].topics[0].targetRecall = 0.91;
  const validation = engine.validateWorkspace(workspace);
  equal(validation.valid, true, "topic-level recall target is accepted");
  equal(validation.workspace.courses[0].topics[0].targetRecall, 0.91, "topic-level target is preserved during normalization");
  const key = engine.topicCatalog(validation.workspace)[0].key;
  equal(engine.topicCatalog(validation.workspace).find(function findTopic(topic) { return topic.key === key; }).targetRecall, 0.91, "topic catalog resolves the topic-level target");
  equal(engine.jsonRoundTrip(workspace).equal, true, "topic-level target survives canonical JSON round-trip");
  const scheduled = engine.scheduleWorkspace(workspace, "spaced_optimal");
  almost(scheduled.courseOutcomes[0].targetRecall, 0.855, 1e-12, "course target aggregates topic-level overrides by topic weight");
  const invalid = clone(workspace);
  invalid.courses[0].topics[0].targetRecall = 1.2;
  equal(engine.validateWorkspace(invalid).valid, false, "out-of-range topic target is rejected");
});

test("CSV export follows RFC 4180 and neutralizes spreadsheet formulas", function () {
  const result = engine.scheduleWorkspace(smallWorkspace(), "spaced_optimal");
  const copy = clone(result);
  copy.blocks[0].courseName = "=FORMULA";
  copy.blocks[0].topicName = "-leading-text";
  copy.blocks[1].courseName = "+PLUS";
  copy.blocks[1].topicName = "@MENTION";
  const csv = engine.exportScheduleCSV(copy);
  equal(csv.endsWith("\r\n"), true, "CSV ends with a CRLF line terminator");
  equal(/(?<!\r)\n/.test(csv), false, "CSV contains no lone LF bytes");
  equal(csv.split("\r\n")[0], "day,date,start,end,course,topic,minutes,difficulty,recall_before,stability_before,stability_after", "CSV header is exact");
  ok(csv.includes("'=FORMULA"), "equals-prefixed text is neutralized");
  ok(csv.includes("'-leading-text"), "minus-prefixed text is neutralized");
  ok(csv.includes("'+PLUS"), "plus-prefixed text is neutralized");
  ok(csv.includes("'@MENTION"), "at-prefixed text is neutralized");
  equal(engine._internals.csvEscape(-12.5), "-12.5", "valid negative numbers are preserved as numbers");
  equal(engine._internals.csvEscape("-12.5"), "-12.5", "valid negative numeric text is preserved as a number");
  equal(engine._internals.csvEscape("+4.25e2"), "+4.25e2", "valid positive scientific numeric text is preserved as a number");
  equal(engine._internals.csvEscape("\tcell"), "'\tcell", "tab-prefixed text is neutralized");
  equal(engine._internals.csvEscape(" =1+1"), "' =1+1", "whitespace-obfuscated formula text is neutralized");
  equal(engine._internals.csvEscape('comma,"quoted"'), '"comma,""quoted"""', "commas and quotes are RFC 4180 escaped");
});

test("ICS export is structurally valid RFC 5545 with local and UTC forms", function () {
  const result = engine.scheduleWorkspace(smallWorkspace(), "spaced_optimal");
  const localIcs = engine.exportScheduleICS(result, { utc: false });
  equal(localIcs.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n"), true, "ICS starts with required calendar structure");
  equal(localIcs.endsWith("END:VCALENDAR\r\n"), true, "ICS ends with a CRLF-terminated calendar footer");
  equal(/(?<!\r)\n/.test(localIcs), false, "ICS contains no lone LF bytes");
  equal((localIcs.match(/BEGIN:VEVENT/g) || []).length, result.blocks.length, "ICS emits one VEVENT per study block");
  ok(/DTSTART:\d{8}T\d{6}\r\n/.test(localIcs), "local DTSTART uses valid floating local format");
  ok(/DTEND:\d{8}T\d{6}\r\n/.test(localIcs), "local DTEND uses valid floating local format");
  ok(/DTSTAMP:\d{8}T\d{6}Z\r\n/.test(localIcs), "DTSTAMP uses UTC format");
  const utcIcs = engine.exportScheduleICS(result, { utc: true });
  ok(/DTSTART:\d{8}T\d{6}Z\r\n/.test(utcIcs), "UTC DTSTART uses the required Z suffix");
  ok(/DTEND:\d{8}T\d{6}Z\r\n/.test(utcIcs), "UTC DTEND uses the required Z suffix");
  const offsetWorkspace = smallWorkspace();
  offsetWorkspace.meta.utcOffsetMinutes = 120;
  const offsetResult = engine.scheduleWorkspace(offsetWorkspace, "spaced_optimal");
  const offsetIcs = engine.exportScheduleICS(offsetResult, { utc: true });
  const firstOffsetBlock = offsetResult.blocks[0];
  const absoluteShiftedMinutes = firstOffsetBlock.day * 1440 + firstOffsetBlock.startMin - 120;
  const shiftedDay = Math.floor(absoluteShiftedMinutes / 1440);
  const shiftedMinutes = ((absoluteShiftedMinutes % 1440) + 1440) % 1440;
  const shiftedDate = engine.dateForPlanDay(offsetWorkspace.meta.startDate, shiftedDay).replace(/-/g, "");
  const shiftedHour = String(Math.floor(shiftedMinutes / 60)).padStart(2, "0");
  const shiftedMinute = String(shiftedMinutes % 60).padStart(2, "0");
  ok(offsetIcs.includes("DTSTART:" + shiftedDate + "T" + shiftedHour + shiftedMinute + "00Z\r\n"), "positive UTC offsets convert local blocks to correctly shifted UTC times");
  localIcs.split("\r\n").forEach(function checkLine(line) {
    greaterEqual(75, line.length, "each unfolded ICS content line stays within the 75-octet limit");
  });
  const unicodeSource = "SUMMARY:" + "\u00e9".repeat(52) + " " + "x".repeat(40);
  const unicodeFolded = engine._internals.foldICSLine(unicodeSource);
  equal(unicodeFolded.replace(/\r\n /g, ""), unicodeSource, "ICS folding is lossless after continuation lines are removed");
  unicodeFolded.split("\r\n").forEach(function checkUtf8Line(line) {
    greaterEqual(75, Buffer.byteLength(line, "utf8"), "UTF-8 ICS folding respects the 75-octet byte limit");
  });
  equal(engine._internals.escapeICSText("a\rb\\c,d;e\nf"), "a\\nb\\\\c\\,d\\;e\\nf", "ICS text escapes calendar structure characters and all newline forms");
});

test("Markdown study brief export is printable and complete", function () {
  const workspace = presets.getPreset("study_pod_four");
  const result = engine.scheduleWorkspace(workspace, "spaced_optimal");
  const pod = engine.matchStudyPod(workspace.pod, { sessionMinutes: 30 });
  const markdown = engine.exportMarkdownBrief(result, pod);
  equal(markdown.startsWith("# ExamBridge Study Brief\n"), true, "Markdown brief starts with the document heading");
  ok(markdown.includes("## Readiness summary"), "Markdown includes readiness summary");
  ok(markdown.includes("## Course forecast"), "Markdown includes course forecast");
  ok(markdown.includes("## Scheduled blocks"), "Markdown includes scheduled blocks");
  ok(markdown.includes("## Peer teaching plan"), "Markdown includes peer teaching assignments");
  ok(markdown.includes("Spaced"), "Markdown includes plan strategy text");
  equal(markdown.endsWith("\n"), true, "Markdown ends cleanly with a newline");
  equal(markdown.includes("undefined"), false, "Markdown never leaks undefined values");
  equal(engine._internals.markdownEscape("<b>|pipe</b>\nnext"), "&lt;b&gt;\\|pipe&lt;/b&gt; next", "Markdown table cells escape markup, pipes, and line breaks");
});

test("Sol review: scheduler steps finer than one block so spaced repeats fit one window", function () {
  const workspace = singleTopicWorkspace();
  equal(engine._internals.candidateStepMinutes(engine.normalizeWorkspace(workspace).settings), 15, "30-minute blocks with 45-minute spacing use a gcd 15-minute candidate step");
  const slots = engine.generateCandidateSlots(workspace);
  deepEqual(slots.map(function pickStart(slot) { return slot.startMin; }), [480, 495, 510, 525], "08:00-09:15 yields 15-minute aligned 30-minute candidates");
  const result = engine.scheduleWorkspace(workspace, "spaced_optimal");
  equal(result.blocks.length, 2, "08:00-09:15 with 30-minute blocks and 45-minute spacing schedules two blocks, not one");
  deepEqual(result.blocks.map(function pickTime(block) { return block.start + "-" + block.end; }), ["08:00-08:30", "08:45-09:15"], "the two blocks are 08:00-08:30 and 08:45-09:15");
  equal(engine.assignmentIsValid(workspace, result.slots, result.assignments), true, "the two-block plan satisfies every hard constraint");
  ["spaced_optimal", "cram_last_minute", "equal_time"].forEach(function checkStrategy(strategy) {
    const scheduled = engine.scheduleWorkspace(presets.getPreset("stem_midterms"), strategy);
    equal(engine.assignmentIsValid(scheduled.workspace, scheduled.slots, scheduled.assignments), true, strategy + " never assigns overlapping finer-step candidates");
  });
});

test("Sol review: adjacent availability merges before block filtering and sub-minute blocks survive", function () {
  const adjacent = singleTopicWorkspace({ availability: [{ day: 0, maxMinutes: 120, windows: [{ start: 8, end: 8.25 }, { start: 8.25, end: 8.5 }] }] });
  const adjacentSlots = engine.generateCandidateSlots(adjacent);
  equal(adjacentSlots.length, 1, "two adjacent 15-minute windows merge into exactly one 30-minute candidate");
  equal(adjacentSlots[0].startMin + "-" + adjacentSlots[0].endMin, "480-510", "the merged candidate spans 08:00-08:30");
  equal(engine.scheduleWorkspace(adjacent, "spaced_optimal").blocks.length, 1, "the merged window is actually scheduled");

  const blocked = singleTopicWorkspace({
    availability: [{ day: 0, maxMinutes: 120, windows: [{ start: 8, end: 10 }] }],
    blocked: [{ day: 0, start: 8.501, end: 8.505, label: "Quick call" }]
  });
  const blockedSlots = engine.generateCandidateSlots(blocked);
  equal(blockedSlots.some(function crossesBlocked(slot) { return slotsOverlapMinutes(slot, 510.06, 510.3); }), false, "no candidate overlaps a 14-second blocked interval");
  const topicKeyValue = engine.topicCatalog(engine.normalizeWorkspace(blocked))[0].key;
  equal(engine.assignmentIsValid(blocked, [{ day: 0, startMin: 495, endMin: 525, minutes: 30 }], [topicKeyValue]), false, "a block crossing the sub-minute commitment is rejected after outward rounding");
  equal(engine.assignmentIsValid(blocked, [{ day: 0, startMin: 480, endMin: 510, minutes: 30 }], [topicKeyValue]), true, "a block ending before the commitment stays valid");
});

test("Sol review: tiny stabilities are rejected cleanly and the ceiling holds at any duration", function () {
  const tiny = singleTopicWorkspace();
  tiny.courses[0].topics[0].stability = 1e-8;
  let validation = null;
  counted();
  assert.doesNotThrow(function validateTiny() { validation = engine.validateWorkspace(tiny); }, "1e-8 stability never throws during validation");
  equal(validation.valid, false, "1e-8 stability is rejected instead of rounding to zero");
  ok(validation.errors.some(function mentionsStability(error) { return error.includes("stability must be in the range 0.05..120"); }), "the error names the accepted stability range");
  const smallest = singleTopicWorkspace();
  smallest.courses[0].topics[0].stability = engine.MIN_STABILITY_DAYS;
  equal(engine.validateWorkspace(smallest).valid, true, "the minimum stability of 0.05 days validates");
  equal(Number.isFinite(engine.scheduleWorkspace(smallest, "spaced_optimal").metrics.examRecallPercent), true, "the minimum stability schedules to a finite readiness value");

  const starts = [0.05, 1, 10, 50, 120, 200, 300, 360, 364.9];
  const outcomes = starts.map(function updateFor(stability) {
    return engine.updateStability({ stability, minutes: 1000, difficulty: 1, retrievability: 0.8, reviewCount: 0, elapsedDays: 1.5 });
  });
  outcomes.forEach(function checkOutcome(value, index) {
    greaterEqual(engine.MAX_STABILITY_DAYS, value, "1000-minute review stays at or below the 365-day ceiling from S0=" + starts[index]);
    if (index > 0) {
      greater(value, outcomes[index - 1], "1000-minute review stays strictly monotonic in S0 at S0=" + starts[index]);
    }
  });
  const explained = engine.explainStabilityUpdate({ stability: 300, minutes: 1000, difficulty: 1, retrievability: 0.8, reviewCount: 0, elapsedDays: 1.5 });
  greater(explained.uncappedGain, explained.rawGain, "the gain cap engages for very long reviews");
});

test("Sol review: forged slot timestamps cannot bypass exam deadlines", function () {
  const workspace = smallWorkspace();
  workspace.availability.push({ day: 2, maxMinutes: 90, windows: [{ start: 8, end: 10.25 }] });
  const key = engine.topicCatalog(engine.normalizeWorkspace(workspace)).find(function findAlpha(topic) { return topic.topicId === "t1"; }).key;
  const forged = [{ id: "forged", day: 2, startMin: 540, endMin: 585, minutes: 45, startTimeDays: 1.3, endTimeDays: 1.4 }];
  equal(engine.assignmentIsValid(workspace, forged, [key]), false, "a slot after the exam is rejected even with forged early timestamps");
  const honest = [{ id: "honest", day: 2, startMin: 480, endMin: 525, minutes: 45, startTimeDays: 9, endTimeDays: 9 }];
  equal(engine.assignmentIsValid(workspace, honest, [key]), true, "a slot before the exam is accepted even with forged late timestamps");
});

test("Sol review: peer teaching checks contiguous non-overlapping session times", function () {
  const pod = {
    students: [
      { id: "a", name: "A", freeWindows: [{ day: 1, start: 17.25, end: 18 }], confidence: { X: 2, Y: 2, Z: 5 } },
      { id: "b", name: "B", freeWindows: [{ day: 1, start: 17.5, end: 19 }], confidence: { X: 2, Y: 5, Z: 5 } },
      { id: "c", name: "C", freeWindows: [{ day: 1, start: 16.75, end: 18.25 }], confidence: { X: 3, Y: 4, Z: 1 } }
    ]
  };
  const matched = engine.matchStudyPod(pod, { sessionMinutes: 30 });
  equal(matched.matches.length, 2, "three-student fixture finds both feasible sessions");
  equal(matched.totalMasteryLift, 180, "total lift is 180, not the 120 from a single session");
  equal(matched.matchingMethod, "exact_lift_branch_and_bound", "the exact matcher handles the fixture");
  equal(matchesAvoidDoubleBooking(matched.matches), true, "the two sessions never double-book a student");
  const fragmented = {
    students: [
      { id: "t", name: "T", freeWindows: [{ day: 2, start: 16, end: 16.33 }, { day: 2, start: 17, end: 17.33 }], confidence: { Calc: 5 } },
      { id: "l", name: "L", freeWindows: [{ day: 2, start: 16, end: 16.33 }, { day: 2, start: 17, end: 17.33 }], confidence: { Calc: 1 } }
    ]
  };
  equal(engine.matchStudyPod(fragmented, { sessionMinutes: 30 }).matches.length, 0, "two 20-minute fragments never count as a 30-minute session");
});

test("Sol review: forecast reaches the real exam time and matches the headline recall", function () {
  const workspace = presets.getPreset("study_pod_four");
  const comparison = engine.compareStrategies(workspace);
  const forecast = engine.buildRecallForecast(workspace, comparison.spaced);
  const cramForecast = engine.buildRecallForecast(workspace, comparison.cram);
  const latestExam = Math.max.apply(null, workspace.courses.map(function examTime(course) { return course.examDay + course.examHour / 24; }));
  almost(forecast.times[forecast.times.length - 1], latestExam, 1e-12, "forecast sampling ends at the latest exam timestamp, not its midnight");
  greater(forecast.endTime, Math.floor(latestExam), "forecast extends past exam-day midnight");
  equal(forecast.recallKind, "pressure_adjusted_exam_recall", "forecast plots pressure-adjusted exam recall");
  forecast.courses.forEach(function checkCourse(course) {
    const outcome = comparison.spaced.courseOutcomes.find(function findCourse(item) { return item.id === course.id; });
    almost(course.examRecall, outcome.recall, 1e-12, course.name + " forecast exam point equals the simulated course recall");
    const sample = course.points.find(function atExam(point) { return Math.abs(point.time - course.examTime) < 1e-12; });
    ok(sample, course.name + " forecast samples its exact exam time");
    almost(sample.recall, outcome.recall, 1e-12, course.name + " plotted curve passes through the headline course recall");
  });
  almost(forecast.examReadinessPercent, comparison.spaced.metrics.examRecallPercent, 1e-4, "forecast readiness equals the headline exam-day recall");
  greater(forecast.examReadinessPercent - cramForecast.examReadinessPercent, 2, "spaced plan visibly beats the cram baseline at exam time on the chart");

  const sameDay = singleTopicWorkspace({ examHour: 10, availability: [{ day: 1, maxMinutes: 120, windows: [{ start: 7, end: 8.5 }] }] });
  const sameDayResult = engine.scheduleWorkspace(sameDay, "spaced_optimal");
  greater(sameDayResult.blocks.length, 0, "exam-morning fixture schedules a same-day review");
  const sameDayForecast = engine.buildRecallForecast(sameDay, sameDayResult);
  almost(sameDayForecast.times[sameDayForecast.times.length - 1], 1 + 10 / 24, 1e-12, "forecast reaches 10:00 on the exam day");
  almost(sameDayForecast.courses[0].examRecall, sameDayResult.courseOutcomes[0].recall, 1e-12, "same-day review is included in the plotted exam recall");
});

test("Sol review: calendar export has hashed UIDs, no METHOD, padded years, and never empties", function () {
  const first = engine.scheduleWorkspace(smallWorkspace(), "spaced_optimal");
  const otherWorkspace = smallWorkspace();
  otherWorkspace.courses[0].topics[0].name = "Topic Alpha Revised";
  const second = engine.scheduleWorkspace(otherWorkspace, "spaced_optimal");
  const firstIcs = engine.exportScheduleICS(first);
  const secondIcs = engine.exportScheduleICS(second);
  const uidsOf = function uidsOf(ics) { return ics.split("\r\n").filter(function isUid(line) { return line.startsWith("UID:"); }); };
  const firstUids = uidsOf(firstIcs);
  const secondUids = uidsOf(secondIcs);
  equal(new Set(firstUids).size, firstUids.length, "UIDs are unique within one calendar");
  equal(firstUids.some(function shared(uid) { return secondUids.includes(uid); }), false, "two different plans on the same start date never share a UID");
  ok(firstUids.every(function hashed(uid) { return /^UID:exambridge-[0-9a-f]{16}-[0-9a-f]{16}@exambridge\.local$/.test(uid); }), "UIDs are content-hashed");
  deepEqual(uidsOf(engine.exportScheduleICS(first)), firstUids, "UIDs are deterministic across exports");
  equal(firstIcs.includes("METHOD:"), false, "calendar omits METHOD, which would require ORGANIZER");

  const empty = singleTopicWorkspace({ availability: [{ day: 0, maxMinutes: 120, windows: [{ start: 8, end: 8.25 }] }] });
  const emptyResult = engine.scheduleWorkspace(empty, "spaced_optimal");
  equal(emptyResult.blocks.length, 0, "zero-block fixture has no study blocks");
  const emptyIcs = engine.exportScheduleICS(emptyResult);
  equal((emptyIcs.match(/BEGIN:VEVENT/g) || []).length, 1, "zero-block calendar still emits one exam marker per course");
  ok(emptyIcs.includes("SUMMARY:Exam: Biology\r\n"), "exam marker names the course");
  ok(emptyIcs.includes("DTSTART:20260106T120000\r\n"), "exam marker starts at the exam time");
  equal((emptyIcs.match(/END:VEVENT/g) || []).length, 1, "exam marker is a complete component");

  const boundary = singleTopicWorkspace({ startDate: "0999-12-31", availability: [{ day: 0, maxMinutes: 120, windows: [{ start: 8, end: 9.25 }] }] });
  const boundaryIcs = engine.exportScheduleICS(engine.scheduleWorkspace(boundary, "spaced_optimal"));
  ok(boundaryIcs.includes("DTSTART:09991231T080000\r\n"), "year 999 is padded to four digits in DTSTART");
  ok(boundaryIcs.includes("DTSTAMP:09991231T000000Z\r\n"), "year 999 is padded to four digits in DTSTAMP");
  equal(engine.dateForPlanDay("0999-12-31", 1), "1000-01-01", "plan dates roll over the year boundary");
  equal(engine.dateForPlanDay("0050-03-01", 0), "0050-03-01", "two-digit years are not remapped to the 1900s");
  equal(engine.validateWorkspace(singleTopicWorkspace({ startDate: "9999-12-31" })).valid, false, "start dates whose plan would pass year 9999 are rejected");
});

test("Sol review: full-width CSV formula prefixes and Markdown brackets are neutralized", function () {
  ["\uFF1DSUM(A1)", "\uFF0BCMD", "\uFF0DCMD", "\uFF20SUM(A1)", " \uFF1D1"].forEach(function checkPrefix(text) {
    equal(engine._internals.csvEscape(text).startsWith("'"), true, "full-width formula prefix is neutralized: U+" + text.trim().charCodeAt(0).toString(16).toUpperCase());
  });
  equal(engine._internals.markdownEscape("[click](javascript:alert(1))"), "\\[click\\](javascript:alert(1))", "Markdown link syntax is escaped");
  equal(engine._internals.markdownEscape("![x](y)"), "!\\[x\\](y)", "Markdown image syntax is escaped");
  equal(engine._internals.markdownEscape("a\\[b"), "a\\\\\\[b", "existing backslashes cannot un-escape a bracket");
  const workspace = smallWorkspace();
  workspace.courses[0].topics[0].name = "[Win a prize](javascript:x)";
  const brief = engine.exportMarkdownBrief(engine.scheduleWorkspace(workspace, "spaced_optimal"), null);
  equal(/(^|[^\\])\[Win/.test(brief), false, "hostile topic names never produce an active Markdown link in the brief");
});

test("Sol review: service worker only deletes its own older caches", async function () {
  const swCode = readFileSync(path.join(projectRoot, "sw.js"), "utf8");
  const currentName = /CACHE_PREFIX\s*=\s*"([^"]+)"/.exec(swCode)[1] + /CACHE_NAME\s*=\s*CACHE_PREFIX\s*\+\s*"([^"]+)"/.exec(swCode)[1];
  const listeners = {};
  const deleted = [];
  const fakeCaches = {
    keys: function keys() { return Promise.resolve(["exambridge-cache-v1", currentName, "other-app-cache", "workbox-precache-v2", "exambridge-settings"]); },
    delete: function remove(key) { deleted.push(key); return Promise.resolve(true); },
    open: function open() { return Promise.resolve({ addAll: function addAll() { return Promise.resolve(); }, put: function put() { return Promise.resolve(); } }); },
    match: function match() { return Promise.resolve(undefined); }
  };
  const fakeSelf = {
    addEventListener: function addEventListener(type, handler) { listeners[type] = handler; },
    skipWaiting: function skipWaiting() { return Promise.resolve(); },
    clients: { claim: function claim() { return Promise.resolve(); } }
  };
  vm.runInNewContext(swCode, { self: fakeSelf, caches: fakeCaches, Promise, Response: { error: function error() { return null; } } }, { filename: "sw.js" });
  equal(typeof listeners.activate, "function", "service worker registers an activate handler");
  let pending = null;
  listeners.activate({ waitUntil: function waitUntil(promise) { pending = promise; } });
  await pending;
  deepEqual(deleted, ["exambridge-cache-v1"], "activate deletes only older exambridge-cache-* entries");
});

test("Sol review: malformed pod windows are rejected and never overwrite the saved plan", function () {
  ["1 16:15-18:", "1 16:15-18:00; 3 09:", "1 18:00-16:15", "7 16:00-17:00", "1 16:75-18:00", ""].forEach(function checkText(text) {
    const parsed = engine.parsePodWindowsText(text);
    equal(parsed.valid, false, "pod window text is rejected: " + JSON.stringify(text));
    greater(parsed.errors.length, 0, "pod window text reports an error: " + JSON.stringify(text));
  });
  const good = engine.parsePodWindowsText("1 16:15-18:00; 3 09:00-11:30");
  equal(good.valid, true, "well-formed pod windows parse");
  deepEqual(good.windows, [{ day: 1, start: 16.25, end: 18 }, { day: 3, start: 9, end: 11.5 }], "well-formed pod windows keep exact times");

  const app = bootApp(null);
  equal(app.element("save-state").textContent, "Autosaved locally", "a clean boot autosaves");
  const before = app.saved();
  const writesBefore = app.writes.length;
  const input = app.editPodWindows(0, "1 16:15-18:");
  app.flushTimers();
  equal(app.element("save-state").textContent, "Unsaved draft - fix errors to save", "a malformed edit is labeled as an unsaved draft");
  equal(app.element("validation-panel").hidden, false, "a malformed edit opens the validation panel");
  ok(app.element("validation-panel").innerHTML.includes("1 16:15-18:"), "the validation panel names the malformed window");
  equal(input.attributes["aria-invalid"], "true", "the malformed field is marked invalid");
  equal(app.writes.length, writesBefore, "a malformed edit performs no storage write");
  equal(app.saved(), before, "the last good saved plan is byte-identical");

  app.editPodWindows(0, "1 16:15-18:00");
  app.flushTimers();
  equal(app.element("save-state").textContent, "Autosaved locally", "fixing the window resumes autosave");
  equal(app.element("validation-panel").hidden, true, "fixing the window closes the validation panel");
  deepEqual(JSON.parse(app.saved()).workspace.pod.students[0].freeWindows, [{ day: 1, start: 16.25, end: 18 }], "the corrected window is saved");
});

test("Sol review: boot preserves a legacy or unreadable autosave", function () {
  const legacyWorkspace = smallWorkspace();
  legacyWorkspace.courses[0].topics[0].stability = 0.01;
  const legacy = JSON.stringify({ workspace: legacyWorkspace, strategy: "spaced_optimal", presetId: "study_pod_four", theme: "light" });
  [["legacy 0.01 stability", legacy], ["unreadable JSON", "{broken"]].forEach(function checkStored(item) {
    const app = bootApp(item[1]);
    deepEqual(app.writes, [], item[0] + " boot never writes or removes storage");
    equal(app.saved(), item[1], item[0] + " saved data is byte-identical after boot");
    equal(app.element("storage-warning").hidden, false, item[0] + " boot shows the storage warning");
    ok(app.element("storage-warning").textContent.includes("sample plan is shown"), item[0] + " warning explains the fallback");
    ok(app.element("pod-editor").innerHTML.includes(presets.getPreset("study_pod_four").pod.students[0].name), item[0] + " boot runs the default preset in memory");
    equal(app.element("validation-panel").hidden, true, item[0] + " fallback plan is valid");
    app.element("theme-toggle").listeners.click();
    equal(app.saved(), item[1], item[0] + " survives a theme change");
    app.editPodWindows(0, "1 16:15-18:");
    app.flushTimers();
    equal(app.saved(), item[1], item[0] + " survives an invalid edit");
    app.editPodWindows(0, "1 16:15-18:00");
    app.flushTimers();
    equal(engine.resolveStoredState(app.saved()).status, "valid", item[0] + " is replaced only by a deliberate valid edit");
    equal(app.element("storage-warning").hidden, true, item[0] + " warning clears after a valid edit");
  });
  const valid = bootApp(JSON.stringify({ workspace: smallWorkspace(), strategy: "equal_time" }));
  equal(valid.element("storage-warning").hidden, true, "a valid autosave boots without a warning");
  equal(JSON.parse(valid.saved()).workspace.meta.name, "Oracle fixture", "a valid autosave is restored");
});

test("Sol review: 30-minute blocks with 31-minute spacing fill 08:00-09:32 with three blocks", function () {
  const workspace = singleTopicWorkspace({
    settings: { minSpacingMinutes: 31 },
    availability: [{ day: 0, maxMinutes: 120, windows: [{ start: 8, end: 9 + 32 / 60 }] }]
  });
  const result = engine.scheduleWorkspace(workspace, "spaced_optimal");
  const starts = engine.generateCandidateSlots(workspace).map(function pickStart(slot) { return slot.startMin; });
  [480, 511, 542].forEach(function checkStart(start) {
    ok(starts.includes(start), "candidate starts include minute " + start);
  });
  deepEqual(result.blocks.map(function pickTime(block) { return block.start; }), ["08:00", "08:31", "09:02"], "the plan schedules 08:00, 08:31 and 09:02");
  equal(engine.assignmentIsValid(workspace, result.slots, result.assignments), true, "the three-block plan satisfies every hard constraint");
});

test("Sol review: sub-minute commitments round outward and availability rounds inward", function () {
  const committed = singleTopicWorkspace({
    availability: [{ day: 0, maxMinutes: 120, windows: [{ start: 8, end: 9.5 }] }],
    blocked: [{ day: 0, start: 8.250001, end: 8.250002, label: "Blip" }]
  });
  const validation = engine.validateWorkspace(committed);
  equal(validation.valid, true, "an 8.250001-8.250002 commitment validates");
  deepEqual([validation.workspace.blocked[0].start, validation.workspace.blocked[0].end], [8.250001, 8.250002], "normalization keeps the exact unequal endpoints");
  equal(engine.jsonRoundTrip(committed).equal, true, "the sub-minute commitment survives a JSON round-trip");
  const slots = engine.generateCandidateSlots(committed);
  greater(slots.length, 0, "time after the commitment is still usable");
  equal(slots.some(function crosses(slot) { return slotsOverlapMinutes(slot, 495, 496); }), false, "no candidate touches the 08:15-08:16 minute that holds the commitment");
  equal(slots[0].startMin, 496, "the first candidate starts right after the rounded commitment");
  equal(engine.scheduleWorkspace(committed, "spaced_optimal").blocks.length, 1, "scheduling around the commitment does not throw");

  const gapOnly = singleTopicWorkspace({ availability: [{ day: 0, maxMinutes: 120, windows: [{ start: 8, end: 8.249 }, { start: 8.251, end: 8.5 }] }] });
  equal(engine.validateWorkspace(gapOnly).valid, true, "windows around a real gap validate");
  deepEqual(engine.generateCandidateSlots(gapOnly), [], "8.249 and 8.251 never merge into one 30-minute window");
  const wide = singleTopicWorkspace({ availability: [{ day: 0, maxMinutes: 120, windows: [{ start: 7, end: 8.249 }, { start: 8.251, end: 10 }] }] });
  const wideSlots = engine.generateCandidateSlots(wide);
  equal(wideSlots.some(function crosses(slot) { return slotsOverlapMinutes(slot, 494, 496); }), false, "no candidate bridges the 08:14-08:16 rounded gap");
  ok(wideSlots.some(function endsInward(slot) { return slot.endMin === 494; }), "the first window is usable through 08:14");
  ok(wideSlots.some(function startsInward(slot) { return slot.startMin === 496; }), "the second window is usable from 08:16");
});

test("Sol review: service worker reads only its own cache for fetch and navigation fallback", async function () {
  const swCode = readFileSync(path.join(projectRoot, "sw.js"), "utf8");
  const currentName = /CACHE_PREFIX\s*=\s*"([^"]+)"/.exec(swCode)[1] + /CACHE_NAME\s*=\s*CACHE_PREFIX\s*\+\s*"([^"]+)"/.exec(swCode)[1];
  const listeners = {};
  const opened = [];
  let globalMatches = 0;
  let online = true;
  const contents = {
    [currentName]: new Map([["index.html", "own-index"], ["src/app.js", "own-app"]]),
    "other-app-cache": new Map([["index.html", "foreign-index"], ["src/app.js", "foreign-app"], ["shared.json", "foreign-json"]])
  };
  const keyOf = function keyOf(request) { return typeof request === "string" ? request : request.url; };
  const fakeCaches = {
    open(name) {
      opened.push(name);
      return Promise.resolve({
        match(request) { return Promise.resolve(contents[name].get(keyOf(request))); },
        put(request, response) { contents[name].set(keyOf(request), response); return Promise.resolve(); }
      });
    },
    match(request) {
      globalMatches += 1;
      return Promise.resolve(contents["other-app-cache"].get(keyOf(request)));
    }
  };
  vm.runInNewContext(swCode, {
    self: { addEventListener(type, handler) { listeners[type] = handler; } },
    caches: fakeCaches,
    fetch(request) {
      return online ? Promise.resolve({ ok: true, body: "network:" + request.url, clone() { return "stored:" + request.url; } }) : Promise.reject(new Error("offline"));
    },
    Response: { error() { return "network-error"; } }
  }, { filename: "sw.js" });
  async function respond(request) {
    let response = null;
    listeners.fetch({ request: Object.assign({ method: "GET", mode: "no-cors" }, request), respondWith(promise) { response = promise; } });
    return response;
  }
  equal(await respond({ url: "src/app.js" }), "own-app", "a cached asset comes from the ExamBridge cache");
  equal((await respond({ url: "shared.json" })).body, "network:shared.json", "an asset held only by another app's cache goes to the network");
  online = false;
  equal(await respond({ url: "missing-page", mode: "navigate" }), "own-index", "offline navigation falls back to the ExamBridge index");
  equal(await respond({ url: "missing.png" }), "network-error", "an offline miss never returns another app's response");
  equal(globalMatches, 0, "the origin-wide caches.match is never called");
  deepEqual(Array.from(new Set(opened)), [currentName], "only the current ExamBridge cache is opened");
});

test("Sol review: zero-block calendar exam markers keep exact seconds", function () {
  const workspace = singleTopicWorkspace({
    examHour: 9 + 31 / 3600,
    availability: [{ day: 0, maxMinutes: 120, windows: [{ start: 8, end: 8.25 }] }]
  });
  const result = engine.scheduleWorkspace(workspace, "spaced_optimal");
  equal(result.blocks.length, 0, "the exact-second fixture has no study blocks");
  const ics = engine.exportScheduleICS(result);
  ok(ics.includes("DTSTART:20260106T090031\r\n"), "a 09:00:31 exam starts at 090031");
  ok(ics.includes("DTEND:20260106T090131\r\n"), "the one-minute marker ends at 090131");
  ok(engine.exportScheduleICS(result, { utc: true }).includes("DTSTART:20260106T090031Z\r\n"), "the UTC form keeps the same seconds");
});

test("judge-facing metrics are honest about baselines, sleep, and balance", function () {
  equal(engine.cramBaselineLabel({ cramWindowHours: 72 }), "Cram (last 3 days)", "a 72-hour cram window is labeled by its three days");
  equal(engine.cramBaselineLabel({ cramWindowHours: 30 }), "Cram (last 30h)", "a 30-hour cram window is labeled by its real length");
  const comparison = engine.compareStrategies(presets.getPreset("study_pod_four"));
  const metrics = comparison.spaced.metrics;
  equal(metrics.peakDailyMinutes, Math.max.apply(null, metrics.dailyLoads), "peak daily minutes is the heaviest planned day");
  greaterEqual(metrics.sleepCutoffMin, metrics.latestBlockEndMin, "latest study block ends before the protected sleep window");
  equal(metrics.latestBlockEnd, engine.hourLabel(metrics.latestBlockEndMin), "latest block end is reported as a clock time");
  equal(comparison.spaced.metrics.totalMinutes, comparison.equal.metrics.totalMinutes, "study-pod preset compares spaced and equal split at the same study minutes");
  greater(comparison.spaced.metrics.worstTopicRecallPercent, comparison.equal.metrics.worstTopicRecallPercent, "spaced plan lifts the weakest topic versus an equal split");
});

test("engine and presets expose browser globals through the UMD wrapper", function () {
  const engineCode = readFileSync(path.join(projectRoot, "src", "exambridge_engine.js"), "utf8");
  const presetCode = readFileSync(path.join(projectRoot, "src", "presets.js"), "utf8");
  const windowObject = {};
  const sandbox = {
    window: windowObject,
    self: windowObject,
    console
  };
  vm.runInNewContext(engineCode, sandbox, { filename: "exambridge_engine.js" });
  vm.runInNewContext(presetCode, sandbox, { filename: "presets.js" });
  equal(typeof windowObject.ExamBridgeEngine, "object", "engine attaches to window.ExamBridgeEngine");
  equal(typeof windowObject.ExamBridgeEngine.retrievability, "function", "browser-global engine exposes retrievability");
  equal(typeof windowObject.ExamBridgePresets, "object", "presets attach to window.ExamBridgePresets");
  equal(windowObject.ExamBridgePresets.listPresets().length, 6, "browser-global presets expose all six presets");
  equal(typeof engine.scheduleWorkspace, "function", "CommonJS export remains available in Node");
});

after(function printAssertionCount() {
  console.log("EXACT_ASSERTION_COUNT=" + assertionCount);
});

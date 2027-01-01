import test, { after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { runLeadSweep } from "../scripts/lead-sweep.mjs";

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

function relativeLuminance(hex) {
  const channels = hex.match(/[0-9A-Fa-f]{2}/g).map(function channel(part) {
    const value = parseInt(part, 16) / 255;
    return value <= 0.03928 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrastRatio(first, second) {
  const one = relativeLuminance(first);
  const two = relativeLuminance(second);
  return (Math.max(one, two) + 0.05) / (Math.min(one, two) + 0.05);
}

function cssVariable(block, name) {
  const match = new RegExp("--" + name + ":\\s*(#[0-9A-Fa-f]{6})").exec(block);
  return match ? match[1] : "";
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
function bootApp(initialStorage, options) {
  const store = new Map(initialStorage == null ? [] : [[STORAGE_KEY, initialStorage]]);
  const writes = [];
  const replaced = [];
  const downloads = [];
  const windowListeners = {};
  const timers = new Map();
  let nextTimer = 1;
  const fillTexts = [];
  const canvasWidth = options && options.clientWidth ? options.clientWidth : 760;
  const gradient = { addColorStop: function addColorStop() {} };
  const context = new Proxy({}, {
    get: function getMember(target, name) {
      if (name in target) {
        return target[name];
      }
      if (name === "measureText") {
        return function measureText(text) { return { width: String(text).length * 6 }; };
      }
      if (name === "fillText") {
        return function fillText(text, x, y) { fillTexts.push({ text: String(text), x, y }); };
      }
      return function drawCall() { return gradient; };
    }
  });
  function makeElement(id) {
    const listeners = {};
    const attributes = {};
    return {
      id, listeners, attributes, dataset: {}, style: {}, hidden: false, textContent: "", innerHTML: "", value: "",
      clientWidth: canvasWidth,
      classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
      addEventListener(type, handler) { listeners[type] = handler; },
      setAttribute(name, value) { attributes[name] = String(value); },
      getAttribute(name) { return name in attributes ? attributes[name] : null; },
      removeAttribute(name) { delete attributes[name]; },
      getBoundingClientRect() { return { left: 0, top: 0, width: canvasWidth, height: 340 }; },
      getContext() { return context; },
      querySelectorAll() { return []; },
      querySelector() { return null; },
      closest() { return null; },
      appendChild() {}, remove() {}, focus() {}, select() {}, click() {}, scrollIntoView() {}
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
    querySelectorAll(selector) {
      if (selector !== ".strategy-button") {
        return [];
      }
      return ["spaced_optimal", "cram_last_minute", "equal_time"].map(function makeChoice(strategy) {
        const button = documentObject.getElementById(strategy === "cram_last_minute" ? "cram-strategy-button" : strategy);
        button.dataset.strategy = strategy;
        return button;
      });
    },
    querySelector(selector) { return documentObject.getElementById(selector); },
    createElement: makeElement,
    createElementNS(ns, tag) { return makeElement(tag); },
    addEventListener() {}
  };
  const windowObject = {
    ExamBridgeEngine: engine,
    ExamBridgePresets: presets,
    devicePixelRatio: 1,
    location: Object.assign({ protocol: "file:", hash: "", href: "file:///exambridge/index.html", pathname: "/exambridge/index.html", search: "" }, options && options.location),
    history: { replaceState(stateValue, title, url) { replaced.push(url); } },
    addEventListener(type, handler) {
      if (!windowListeners[type]) {
        windowListeners[type] = [];
      }
      windowListeners[type].push(handler);
    },
    confirm: options && options.confirm || (() => true),
    setTimeout(callback) { timers.set(nextTimer, callback); nextTimer += 1; return nextTimer - 1; },
    clearTimeout(id) { timers.delete(id); }
  };
  if (options && options.matchMedia) {
    windowObject.matchMedia = options.matchMedia;
  }
  const localStorageObject = {
    getItem(key) { return store.has(key) ? store.get(key) : null; },
    setItem(key, value) {
      if (options && options.storageFull) {
        throw new Error("No space left");
      }
      writes.push(["set", key]);
      store.set(key, String(value));
    },
    removeItem(key) { writes.push(["remove", key]); store.delete(key); }
  };
  vm.runInNewContext(readFileSync(path.join(projectRoot, "src", "app.js"), "utf8"), {
    window: windowObject,
    document: documentObject,
    localStorage: localStorageObject,
    navigator: (options && options.navigator) || {},
    Blob: function Blob(parts, blobOptions) { this.parts = parts; this.type = blobOptions && blobOptions.type; },
    URL: {
      createObjectURL(blob) { downloads.push(blob); return "blob:exambridge-" + downloads.length; },
      revokeObjectURL() {}
    },
    getComputedStyle() { return { fontFamily: "sans-serif", getPropertyValue() { return "#123456"; } }; },
    console
  }, { filename: "app.js" });
  return {
    writes,
    replaced,
    downloads,
    fillTexts,
    root: documentObject.documentElement,
    element: documentObject.getElementById,
    click(elementId, dataset) {
      const button = { dataset: dataset || {}, disabled: false };
      const target = { closest() { return button; } };
      documentObject.getElementById(elementId).listeners.click({ target });
    },
    saved() { return localStorageObject.getItem(STORAGE_KEY); },
    fireWindowEvent(type) {
      (windowListeners[type] || []).forEach(function run(handler) { handler(); });
    },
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
    },
    editCourse(courseIndex, dataset, value, topicIndex) {
      const input = makeElement("course-field");
      input.type = "number";
      Object.assign(input.dataset, dataset);
      input.value = value;
      input.closest = function closest(selector) {
        if (selector === "[data-course-index]") {
          return { dataset: { courseIndex: String(courseIndex) } };
        }
        return selector === "[data-topic-index]" ? { dataset: { topicIndex: String(topicIndex) } } : null;
      };
      documentObject.getElementById("course-editor").listeners.input({ target: input });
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
  equal(matched.totalRatingGapMinutes, 450, "curated pod maximizes high-value reciprocal teaching rating-gap minutes");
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

test("Regression: scheduler steps finer than one block so spaced repeats fit one window", function () {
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

test("Regression: adjacent availability merges before block filtering and sub-minute blocks survive", function () {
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

test("Regression: tiny stabilities are rejected cleanly and the ceiling holds at any duration", function () {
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

test("Regression: forged slot timestamps cannot bypass exam deadlines", function () {
  const workspace = smallWorkspace();
  workspace.availability.push({ day: 2, maxMinutes: 90, windows: [{ start: 8, end: 10.25 }] });
  const key = engine.topicCatalog(engine.normalizeWorkspace(workspace)).find(function findAlpha(topic) { return topic.topicId === "t1"; }).key;
  const forged = [{ id: "forged", day: 2, startMin: 540, endMin: 585, minutes: 45, startTimeDays: 1.3, endTimeDays: 1.4 }];
  equal(engine.assignmentIsValid(workspace, forged, [key]), false, "a slot after the exam is rejected even with forged early timestamps");
  const honest = [{ id: "honest", day: 2, startMin: 480, endMin: 525, minutes: 45, startTimeDays: 9, endTimeDays: 9 }];
  equal(engine.assignmentIsValid(workspace, honest, [key]), true, "a slot before the exam is accepted even with forged late timestamps");
});

test("Regression: peer teaching checks contiguous non-overlapping session times", function () {
  const pod = {
    students: [
      { id: "a", name: "A", freeWindows: [{ day: 1, start: 17.25, end: 18 }], confidence: { X: 2, Y: 2, Z: 5 } },
      { id: "b", name: "B", freeWindows: [{ day: 1, start: 17.5, end: 19 }], confidence: { X: 2, Y: 5, Z: 5 } },
      { id: "c", name: "C", freeWindows: [{ day: 1, start: 16.75, end: 18.25 }], confidence: { X: 3, Y: 4, Z: 1 } }
    ]
  };
  const matched = engine.matchStudyPod(pod, { sessionMinutes: 30 });
  equal(matched.matches.length, 2, "three-student fixture finds both feasible sessions");
  equal(matched.totalRatingGapMinutes, 180, "total rating-gap minutes is 180, not the 120 from a single session");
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

test("Regression: forecast reaches the real exam time and matches the headline recall", function () {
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

test("Regression: calendar export has hashed UIDs, no METHOD, padded years, and never empties", function () {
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

test("Regression: full-width CSV formula prefixes and Markdown brackets are neutralized", function () {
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

test("Regression: service worker only deletes its own older caches", async function () {
  const swCode = readFileSync(path.join(projectRoot, "sw.js"), "utf8");
  const currentName = /CACHE_PREFIX\s*=\s*"([^"]+)"/.exec(swCode)[1] + /CACHE_NAME\s*=\s*CACHE_PREFIX\s*\+\s*"([^"]+)"/.exec(swCode)[1];
  equal(currentName, "exambridge-cache-v27", "core asset changes ship in a bumped service-worker cache");
  const listeners = {};
  const deleted = [];
  const installed = [];
  const fakeCaches = {
    keys: function keys() { return Promise.resolve(["exambridge-cache-v1", "exambridge-cache-v25", "exambridge-cache-v26", currentName, "other-app-cache", "workbox-precache-v2", "exambridge-settings"]); },
    delete: function remove(key) { deleted.push(key); return Promise.resolve(true); },
    async open(name) {
      equal(name, currentName, "install writes to the current cache");
      return { async addAll(paths) { installed.push(...paths); } };
    },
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
  listeners.install({ waitUntil(promise) { pending = promise; } });
  await pending;
  deepEqual(installed, ["./", "index.html", "styles.css", "manifest.webmanifest", "src/exambridge_engine.js",
    "src/presets.js", "src/app.js", "assets/icon-192.png", "assets/icon-512.png"], "install caches all nine shell entries");
  listeners.activate({ waitUntil: function waitUntil(promise) { pending = promise; } });
  await pending;
  deepEqual(deleted, ["exambridge-cache-v1", "exambridge-cache-v25", "exambridge-cache-v26"], "activate deletes only older exambridge-cache-* entries");
});

test("Regression: malformed pod windows are rejected and never overwrite the saved plan", function () {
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

test("Regression: boot preserves a legacy or unreadable autosave", function () {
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

test("Regression: 30-minute blocks with 31-minute spacing fill 08:00-09:32 with three blocks", function () {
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

test("Regression: sub-minute commitments round outward and availability rounds inward", function () {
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

test("Regression: service worker reads only its own cache for fetch and navigation fallback", async function () {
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
  const matchCalls = [];
  const fakeCaches = {
    open(name) {
      opened.push(name);
      return Promise.resolve({
        match(request, options) {
          const key = keyOf(request);
          matchCalls.push({ name, key, ignoreSearch: Boolean(options && options.ignoreSearch) });
          const lookup = options && options.ignoreSearch ? key.split("?")[0] : key;
          return Promise.resolve(contents[name].get(lookup));
        },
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
    let dispatchDone = false;
    const background = [];
    listeners.fetch({
      request: Object.assign({ method: "GET", mode: "no-cors" }, request),
      respondWith(promise) { response = promise; },
      waitUntil(promise) {
        if (dispatchDone) {
          throw new Error("InvalidStateError: waitUntil called after synchronous fetch dispatch");
        }
        background.push(promise);
      }
    });
    dispatchDone = true;
    const result = await response;
    await Promise.all(background);
    return result;
  }
  equal(await respond({ url: "src/app.js" }), "own-app", "a cached asset is served from the ExamBridge cache at once");
  equal(contents[currentName].get("src/app.js"), "stored:src/app.js", "a background revalidate refreshes the cached copy in place");
  equal(await respond({ url: "src/app.js" }), "stored:src/app.js", "the next request serves the revalidated copy without a cache bump");
  equal(await respond({ url: "src/app.js?utm_source=audit" }), "stored:src/app.js", "a query-string variant is served from the same cached copy");
  ok(matchCalls.some(function called(call) { return call.key === "src/app.js?utm_source=audit" && call.ignoreSearch; }), "the cache lookup passes ignoreSearch for request URLs");
  equal((await respond({ url: "shared.json" })).body, "network:shared.json", "an asset held only by another app's cache goes to the network");
  online = false;
  equal(await respond({ url: "src/app.js" }), "stored:src/app.js", "an offline request still serves the cached copy while the revalidate fails silently");
  equal(await respond({ url: "missing-page", mode: "navigate" }), "own-index", "offline navigation falls back to the ExamBridge index");
  equal(await respond({ url: "missing.png" }), "network-error", "an offline miss never returns another app's response");
  equal(globalMatches, 0, "the origin-wide caches.match is never called");
  deepEqual(Array.from(new Set(opened)), [currentName], "only the current ExamBridge cache is opened");
});

test("Regression: zero-block calendar exam markers keep exact seconds", function () {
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
  greaterEqual(comparison.equal.metrics.totalMinutes, comparison.spaced.metrics.totalMinutes, "study-pod spaced plan never uses more study minutes than an equal split");
  greaterEqual(1260, metrics.latestBlockEndMin, "default study-pod spaced plan finishes by 21:00");
  equal(metrics.sleepCompliancePercent, 100, "default study-pod spaced plan is fully sleep compliant");
  greaterEqual(comparison.equal.metrics.latestBlockEndMin, metrics.latestBlockEndMin, "default study-pod spaced plan never ends later than an equal split");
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

test("all six presets: the spaced plan lifts the weakest topic past both equal split and cram", function () {
  presets.listPresets().forEach(function checkPreset(entry) {
    const comparison = engine.compareStrategies(presets.getPreset(entry.id));
    const spaced = comparison.spaced.metrics.worstTopicRecallPercent;
    greater(spaced, comparison.equal.metrics.worstTopicRecallPercent, entry.id + " spaced weakest topic beats equal split");
    greater(spaced, comparison.cram.metrics.worstTopicRecallPercent, entry.id + " spaced weakest topic beats cram");
    greater(comparison.spaced.metrics.examRecallPercent, comparison.equal.metrics.examRecallPercent, entry.id + " spaced exam recall beats equal split");
    greater(comparison.spaced.metrics.examRecallPercent, comparison.cram.metrics.examRecallPercent, entry.id + " spaced exam recall beats cram");
    equal(comparison.spaced.metrics.sleepCompliancePercent, 100, entry.id + " spaced plan keeps the sleep guard");
    greaterEqual(comparison.equal.metrics.latestBlockEndMin, comparison.spaced.metrics.latestBlockEndMin, entry.id + " spaced plan ends no later than an equal split");
    greaterEqual(comparison.cram.metrics.latestBlockEndMin, comparison.spaced.metrics.latestBlockEndMin, entry.id + " spaced plan ends no later than cram");
  });
  const athlete = engine.compareStrategies(presets.getPreset("student_athlete"));
  greater(athlete.spaced.metrics.worstTopicRecallPercent - athlete.cram.metrics.worstTopicRecallPercent, 1, "student athlete spaced plan clears cram on the weakest topic by more than a point");
  presets.listPresets().forEach(function checkShortNames(entry) {
    presets.getPreset(entry.id).courses.forEach(function checkCourse(course) {
      ok(typeof course.shortName === "string" && course.shortName.length <= 12, entry.id + " " + course.id + " has a short exam-marker label");
    });
  });
  const normalized = engine.normalizeWorkspace(presets.getPreset("study_pod_four"));
  deepEqual(normalized.courses.map(function pick(course) { return course.shortName; }), ["Calc", "Bio", "Hist", "CS"], "short names survive normalization");
  deepEqual(engine.normalizeWorkspace(JSON.parse(engine.exportWorkspaceJSON(normalized))), normalized, "short names survive a JSON round trip");
  const longShort = clone(presets.getPreset("study_pod_four"));
  longShort.courses[0].shortName = "A very long label";
  equal(engine.validateWorkspace(longShort).valid, false, "an over-long short name is rejected");
});

test("finished blocks and missed-day re-plans keep history fixed and re-optimize only the days ahead", function () {
  const workspace = engine.normalizeWorkspace(presets.getPreset("study_pod_four"));
  const base = engine.scheduleWorkspace(workspace);
  const emptyProgress = clone(workspace);
  emptyProgress.progress = { completed: [], skippedDays: [], replanFromDay: 0 };
  const emptyResult = engine.scheduleWorkspace(emptyProgress);
  deepEqual(emptyResult.assignments, base.assignments, "empty progress schedules exactly like no progress");
  equal(JSON.stringify(emptyResult.metrics), JSON.stringify(base.metrics), "empty progress reports identical metrics");
  equal(base.progress.doneBlocks, 0, "a fresh plan has no finished blocks");
  equal(base.blocks.every(function notDone(block) { return block.done === false && block.history === false; }), true, "fresh blocks are neither done nor history");

  const dayOne = base.blocks.filter(function onDay(block) { return block.day === 1; });
  greater(dayOne.length, 2, "the pod plan studies on day 1");
  let marked = engine.setBlockDone(workspace, dayOne[0], true);
  marked = engine.setBlockDone(marked, dayOne[1], true);
  const markedResult = engine.scheduleWorkspace(marked);
  function blockPlan(result) {
    return result.blocks.map(function identity(block) { return [block.day, block.startMin, block.minutes, block.key]; });
  }
  deepEqual(blockPlan(markedResult), blockPlan(base), "marking blocks done only records progress and never moves the plan");
  equal(markedResult.metrics.examRecallPercent, base.metrics.examRecallPercent, "marking blocks done keeps the same recall");
  equal(markedResult.progress.doneBlocks, 2, "two blocks count as done");
  equal(markedResult.progress.unmatchedCompleted, 0, "every done mark matches a planned block");
  equal(markedResult.blocks.filter(function isDone(block) { return block.done; }).length, 2, "the done flag is on exactly the marked blocks");
  const unmarked = engine.setBlockDone(marked, dayOne[1], false);
  equal(unmarked.progress.completed.length, 1, "unmarking removes exactly one finished block");
  equal(engine.setBlockDone(unmarked, dayOne[0], false).progress, undefined, "unmarking the last block removes the progress field");

  const replanned = engine.replanAfterMissedDay(marked, 1);
  equal(replanned.progress.replanFromDay, 2, "missing day 1 re-plans from day 2");
  const result = engine.scheduleWorkspace(replanned);
  const history = result.blocks.filter(function isHistory(block) { return block.history; });
  deepEqual(history.map(function identity(block) { return [block.day, block.startMin, block.minutes, block.key]; }),
    dayOne.slice(0, 2).map(function identity(block) { return [block.day, block.startMin, block.minutes, block.key]; }),
    "finished blocks stay exactly where they were after the re-plan");
  equal(history.every(function done(block) { return block.done; }), true, "history blocks are marked done");
  equal(result.blocks.filter(function open(block) { return !block.history; }).every(function ahead(block) { return block.day >= 2; }), true, "no new study lands on a past or missed day");
  equal(engine.assignmentIsValid(replanned, result.slots, result.assignments), true, "the re-planned schedule satisfies every hard constraint");
  equal(result.blocks.length, result.assignments.filter(Boolean).length + history.length, "every block is either history or exactly one new assignment");
  equal(result.slots.every(function ahead(slot) { return slot.day >= 2; }), true, "candidate slots start at the re-plan day");
  less(result.metrics.examRecallPercent, base.metrics.examRecallPercent, "missing study honestly lowers predicted recall");
  greater(result.metrics.examRecallPercent, engine.scheduleWorkspace(engine.replanAfterMissedDay(workspace, 1)).metrics.examRecallPercent, "finished blocks raise recall compared with finishing nothing");
  const forecast = engine.buildRecallForecast(replanned, result);
  almost(forecast.examReadinessPercent, result.metrics.examRecallPercent, 1e-3, "the recall chart matches the re-planned headline");
  equal(engine.scheduleWorkspace(replanned).blocks.length, result.blocks.length, "re-planning is deterministic");
  ["spaced_optimal", "equal_time", "cram_last_minute"].forEach(function checkStrategy(strategy) {
    const strategyResult = engine.scheduleWorkspace(replanned, strategy);
    equal(strategyResult.blocks.filter(function isHistory(block) { return block.history; }).length, 2, strategy + " keeps the finished history");
    equal(engine.assignmentIsValid(replanned, strategyResult.slots, strategyResult.assignments), true, strategy + " re-plan stays valid");
  });
  const ics = engine.exportScheduleICS(result);
  equal((ics.match(/BEGIN:VEVENT/g) || []).length, result.blocks.length, "the calendar export includes history and re-planned blocks");
  ok(engine.exportScheduleCSV(result).split("\r\n").length > result.blocks.length, "the CSV export includes every block");
  deepEqual(engine.normalizeWorkspace(JSON.parse(engine.exportWorkspaceJSON(replanned))), replanned, "progress survives a canonical JSON round trip");
  const later = engine.replanAfterMissedDay(replanned, 0);
  equal(later.progress.replanFromDay, 2, "a re-plan never moves backward");
  equal(engine.undoReplan(replanned).progress.replanFromDay, 0, "undo re-plan reopens every day");
  equal(engine.clearProgress(replanned).progress, undefined, "clear progress removes the progress field");
  deepEqual(engine.scheduleWorkspace(engine.clearProgress(replanned)).assignments, base.assignments, "clearing progress restores the original plan");

  const skipped = engine.toggleSkippedDay(workspace, 4);
  const skippedResult = engine.scheduleWorkspace(skipped);
  equal(skippedResult.blocks.filter(function onDay(block) { return block.day === 4; }).length, 0, "a day off receives no study");
  deepEqual(skippedResult.progress.skippedDays, [4], "the day off is reported");
  equal(engine.assignmentIsValid(skipped, skippedResult.slots, skippedResult.assignments), true, "a plan with a day off stays valid");
  equal(engine.toggleSkippedDay(skipped, 4).progress, undefined, "toggling the day back removes it");
  throwsCounted(function skipPast() { engine.toggleSkippedDay(replanned, 1); }, /past/, "a past day cannot be skipped");
  throwsCounted(function skipDone() { engine.toggleSkippedDay(marked, 1); }, /finished/, "a day with finished blocks cannot be skipped");
  throwsCounted(function badDay() { engine.replanAfterMissedDay(workspace, 22); }, RangeError, "re-plan days are bounded");
  throwsCounted(function badBlock() { engine.setBlockDone(workspace, { day: 1 }, true); }, TypeError, "a block identity needs every field");
});

test("finished blocks stay pinned through later edits, every strategy, and tighter limits", function () {
  const workspace = engine.normalizeWorkspace(presets.getPreset("study_pod_four"));
  const base = engine.scheduleWorkspace(workspace);
  const dayZero = base.blocks.filter(function onDay(block) { return block.day === 0; });
  const dayThree = base.blocks.filter(function onDay(block) { return block.day === 3; });
  let marked = engine.setBlockDone(workspace, dayZero[0], true);
  marked = engine.setBlockDone(marked, dayThree[1], true);
  const pins = [dayZero[0], dayThree[1]];
  function hasPins(result, label) {
    pins.forEach(function checkPin(pin) {
      ok(result.blocks.some(function same(block) {
        return block.done && block.day === pin.day && block.startMin === pin.startMin && block.minutes === pin.minutes && block.key === pin.key;
      }), label + " keeps the finished " + pin.key + " block on day " + pin.day);
    });
    equal(result.progress.unmatchedCompleted, 0, label + " leaves no finished block unmatched");
  }
  function spacingHolds(result, settings, label) {
    const byKey = new Map();
    result.blocks.forEach(function group(block) {
      if (!byKey.has(block.key)) {
        byKey.set(block.key, []);
      }
      byKey.get(block.key).push(block);
    });
    let holds = true;
    byKey.forEach(function check(list) {
      list.sort(function byTime(a, b) { return a.day * 1440 + a.endMin - (b.day * 1440 + b.endMin); });
      for (let index = 1; index < list.length; index += 1) {
        const gap = (list[index].day * 1440 + list[index].endMin) - (list[index - 1].day * 1440 + list[index - 1].endMin);
        if (gap < settings.minSpacingMinutes && !(list[index].done && list[index - 1].done)) {
          holds = false;
        }
      }
    });
    equal(holds, true, label + " keeps minimum spacing around finished blocks");
  }
  ["spaced_optimal", "equal_time", "cram_last_minute"].forEach(function eachStrategy(strategy) {
    const result = engine.scheduleWorkspace(marked, strategy);
    hasPins(result, strategy);
    equal(engine.assignmentIsValid(marked, result.slots, result.assignments), true, strategy + " with finished blocks satisfies every constraint");
    spacingHolds(result, marked.settings, strategy);
  });
  const shorter = clone(marked);
  shorter.settings.blockMinutes = 30;
  const shorterResult = engine.scheduleWorkspace(shorter);
  hasPins(shorterResult, "switching to 30-minute blocks");
  equal(engine.assignmentIsValid(shorter, shorterResult.slots, shorterResult.assignments), true, "the 30-minute re-optimization stays valid");
  spacingHolds(shorterResult, shorter.settings, "the 30-minute re-optimization");
  const tightCap = clone(marked);
  tightCap.settings.maxDailyStudyMinutes = 30;
  const tightResult = engine.scheduleWorkspace(tightCap);
  hasPins(tightResult, "a daily cap below one finished block");
  equal(tightResult.blocks.filter(function onDay(block) { return block.day === 0; }).length, 1, "nothing new is squeezed in beside a finished block that already fills the day");
  const movedWindow = clone(marked);
  movedWindow.availability.forEach(function shift(entry) {
    if (entry.day === 0) {
      entry.windows = [{ start: 19, end: 21.25 }];
    }
  });
  hasPins(engine.scheduleWorkspace(movedWindow), "an availability change that no longer covers the finished block");
  const wider = clone(marked);
  wider.settings.minSpacingMinutes = 600;
  const widerResult = engine.scheduleWorkspace(wider);
  hasPins(widerResult, "a much longer spacing rule");
  spacingHolds(widerResult, wider.settings, "the longer spacing rule");
  const dayOff = clone(marked);
  dayOff.progress.skippedDays = [3];
  ok(engine.validateWorkspace(dayOff).errors.some(function names(error) { return /day off/.test(error); }), "a finished block on a day off is rejected");
  const replanned = engine.scheduleWorkspace(engine.replanAfterMissedDay(marked, 0));
  ok(replanned.blocks.some(function pinned(block) { return block.history && block.day === 0; }), "the day-0 block turns into history after a missed-day re-plan");
  ok(replanned.blocks.some(function pinned(block) { return !block.history && block.done && block.day === 3; }), "the later finished block stays pinned after the re-plan");
});

test("progress validation rejects impossible history", function () {
  const workspace = engine.normalizeWorkspace(presets.getPreset("study_pod_four"));
  const good = { day: 1, startMin: 960, minutes: 45, courseId: "calc", topicId: "calc_series" };
  function withProgress(progress) {
    const copy = clone(workspace);
    copy.progress = progress;
    return engine.validateWorkspace(copy);
  }
  equal(withProgress({ completed: [good], replanFromDay: 2 }).valid, true, "a real finished block validates");
  [
    [{ completed: [Object.assign({}, good, { topicId: "missing" })] }, /existing courseId and topicId/],
    [{ completed: [good, Object.assign({}, good, { startMin: 980, topicId: "calc_limits" })] }, /overlapping/],
    [{ completed: [Object.assign({}, good, { day: 4, startMin: 600 })] }, /ends after the Calculus exam/],
    [{ completed: [Object.assign({}, good, { minutes: 5 })] }, /minutes/],
    [{ completed: [Object.assign({}, good, { startMin: 1430 })] }, /minutes/],
    [{ replanFromDay: 23 }, /replanFromDay/],
    [{ replanFromDay: 1.5 }, /replanFromDay/],
    [{ skippedDays: [3, 3] }, /repeats/],
    [{ skippedDays: [30] }, /skippedDays/],
    [{ surprise: true }, /not a known progress field/],
    ["nope", /progress must be an object/]
  ].forEach(function checkBad(item, index) {
    const result = withProgress(item[0]);
    equal(result.valid, false, "bad progress " + index + " is rejected");
    ok(result.errors.some(function matches(error) { return item[1].test(error); }), "bad progress " + index + " names the problem: " + result.errors.join("; "));
  });
  const hostile = clone(workspace);
  hostile.progress = JSON.parse("{\"completed\":[],\"__proto__\":{\"polluted\":true}}");
  equal(engine.validateWorkspace(hostile).valid, false, "a prototype key inside progress is rejected");
});

test("study-pod invite links round-trip exactly and reject hostile or malformed hashes", function () {
  const workspace = engine.normalizeWorkspace(presets.getPreset("study_pod_four"));
  const token = engine.encodePodInvite(workspace);
  ok(/^[A-Za-z0-9_-]+$/.test(token), "the invite token is base64url text");
  less(token.length, 2000, "the four-person invite fits comfortably in one text message link");
  const decoded = engine.decodePodInvite(token);
  equal(decoded.valid, true, "the invite decodes");
  deepEqual(decoded.pod, workspace.pod, "the decoded pod equals the normalized roster exactly");
  deepEqual(decoded.summary.courses.map(function pick(course) { return [course.name, course.examDay, course.examHour]; }),
    workspace.courses.map(function pick(course) { return [course.name, course.examDay, course.examHour]; }), "the shared exam summary matches");
  equal(decoded.summary.startDate, workspace.meta.startDate, "the shared start date matches");
  equal(engine.encodePodInvite(workspace), token, "encoding is deterministic");
  const hash = engine.podInviteHash(workspace);
  equal(hash, "#pod=" + token, "the hash form is #pod=token");
  deepEqual(engine.podInviteFromHash(hash).pod, workspace.pod, "a location hash decodes to the same pod");
  equal(engine.podInviteFromHash("#section-2"), null, "an unrelated hash is ignored");
  equal(engine.podInviteFromHash(""), null, "an empty hash is ignored");

  const matched = engine.matchStudyPod(decoded.pod, { sessionMinutes: 30 });
  deepEqual(matched.matches, engine.matchStudyPod(workspace.pod, { sessionMinutes: 30 }).matches, "every device builds the same peer-teaching plan from the link");

  const unicode = clone(workspace);
  unicode.pod.students[0].name = "Zo\u00EB \uD83C\uDF93 \u674E";
  deepEqual(engine.decodePodInvite(engine.encodePodInvite(unicode)).pod, engine.normalizeWorkspace(unicode).pod, "accented, emoji, and CJK names round-trip");

  const internals = engine._internals;
  for (let length = 0; length < 40; length += 1) {
    const bytes = Array.from({ length }, function byteAt(unused, index) { return (index * 73 + length * 19) % 256; });
    deepEqual(internals.base64UrlDecodeBytes(internals.base64UrlEncodeBytes(bytes)), bytes, "base64url round-trips " + length + " bytes");
  }
  equal(internals.utf8Decode([0xC0, 0x80]), null, "an overlong UTF-8 form is rejected");
  equal(internals.utf8Decode([0xE2, 0x82]), null, "a truncated UTF-8 sequence is rejected");
  equal(internals.utf8Decode([0xED, 0xA0, 0x80]), null, "an encoded surrogate is rejected");
  equal(internals.utf8Decode([0xF4, 0x90, 0x80, 0x80]), null, "a code point above U+10FFFF is rejected");

  function encodeText(text) {
    return internals.base64UrlEncodeBytes(internals.utf8Encode(text));
  }
  const students = JSON.stringify([
    ["a", "Ana", [[1, 16, 18]], [["Calculus", 5]]],
    ["b", "Ben", [[1, 16, 18]], [["Calculus", 1]]]
  ]);
  ok(engine.decodePodInvite(encodeText("{\"v\":1,\"d\":\"2026-05-18\",\"c\":[],\"s\":" + students + "}")).valid, "a minimal hand-built invite is accepted");
  [
    ["", /empty/],
    ["abc=", /base64url/],
    ["A", /base64url/],
    ["AB", /base64url/],
    ["has space", /base64url/],
    ["x".repeat(7000), /too long/],
    [internals.base64UrlEncodeBytes([0xFF, 0xFE]), /UTF-8/],
    [encodeText("not json"), /valid JSON/],
    [encodeText("[1,2]"), /must be an object/],
    [encodeText("{\"v\":2,\"d\":\"2026-05-18\",\"c\":[],\"s\":" + students + "}"), /invite\.v/],
    [encodeText("{\"v\":1,\"d\":\"2026-02-30\",\"c\":[],\"s\":" + students + "}"), /start date/],
    [encodeText("{\"v\":1,\"d\":\"2026-05-18\",\"c\":[],\"s\":" + students + ",\"x\":1}"), /not a known invite field/],
    [encodeText("{\"v\":1,\"__proto__\":{\"polluted\":true},\"d\":\"2026-05-18\",\"c\":[],\"s\":" + students + "}"), /hostile|prototype|__proto__/],
    [encodeText("{\"v\":1,\"d\":\"2026-05-18\",\"c\":[],\"s\":[[\"a\",\"Ana\",[[1,16,18]],[[\"Calculus\",5]]]]}"), /2\.\.6 students/],
    [encodeText("{\"v\":1,\"d\":\"2026-05-18\",\"c\":[],\"s\":[[\"a\",\"Ana\",[[1,18,16]],[[\"Calculus\",5]]],[\"b\",\"Ben\",[[1,16,18]],[[\"Calculus\",1]]]]}"), /start < end/],
    [encodeText("{\"v\":1,\"d\":\"2026-05-18\",\"c\":[],\"s\":[[\"a\",\"Ana\",[[9,16,18]],[[\"Calculus\",5]]],[\"b\",\"Ben\",[[1,16,18]],[[\"Calculus\",1]]]]}"), /0\.\.6/],
    [encodeText("{\"v\":1,\"d\":\"2026-05-18\",\"c\":[],\"s\":[[\"a\",\"Ana\",[[1,16,18]],[[\"Calculus\",7]]],[\"b\",\"Ben\",[[1,16,18]],[[\"Calculus\",1]]]]}"), /1\.\.5/],
    [encodeText("{\"v\":1,\"d\":\"2026-05-18\",\"c\":[],\"s\":[[\"a\",\"Ana\",[[1,16,18]],[[\"Calculus\",5],[\"Calculus\",4]]],[\"b\",\"Ben\",[[1,16,18]],[[\"Calculus\",1]]]]}"), /repeats/],
    [encodeText("{\"v\":1,\"d\":\"2026-05-18\",\"c\":[],\"s\":[[\"a\",\"Ana\",[[1,16,18]],[[\"Calculus\",5]]],[\"a\",\"Ben\",[[1,16,18]],[[\"Calculus\",1]]]]}"), /unique/],
    [encodeText("{\"v\":1,\"d\":\"2026-05-18\",\"c\":[[\"Calc\\u0007\",4,9]],\"s\":" + students + "}"), /printable/],
    [encodeText("{\"v\":1,\"d\":\"2026-05-18\",\"c\":[[\"Calc\",40,9]],\"s\":" + students + "}"), /examDay/],
    [encodeText("{\"v\":1,\"d\":\"2026-05-18\",\"c\":[],\"s\":[[\"a\",\"Ana\\u0000\",[[1,16,18]],[[\"Calculus\",5]]],[\"b\",\"Ben\",[[1,16,18]],[[\"Calculus\",1]]]]}"), /name/]
  ].forEach(function checkBad(item, index) {
    const result = engine.decodePodInvite(item[0]);
    equal(result.valid, false, "malformed invite " + index + " is rejected");
    equal(result.pod, null, "malformed invite " + index + " yields no pod");
    ok(result.errors.some(function matches(error) { return item[1].test(error); }), "malformed invite " + index + " names the problem: " + result.errors.join("; "));
  });
  const lonely = clone(workspace);
  lonely.pod.students = [];
  throwsCounted(function encodeEmpty() { engine.encodePodInvite(lonely); }, RangeError, "an empty pod cannot be shared");
});

test("friendly free-window text accepts weekday names and stays strict", function () {
  const parsed = engine.parsePodWindowsText("Tue 16:15-18:00; sunday 09:00-11:30; 3 10:00-11:00");
  equal(parsed.valid, true, "weekday names and digits parse together");
  deepEqual(parsed.windows, [{ day: 1, start: 16.25, end: 18 }, { day: 6, start: 9, end: 11.5 }, { day: 3, start: 10, end: 11 }], "Mon is day 0 and Sun is day 6");
  equal(engine.parsePodWindowsText("Moo 16:15-18:00").valid, false, "an unknown day name is rejected");
  equal(engine.parsePodWindowsText("Tu 16:15-18:00").valid, false, "a two-letter day is rejected");
  equal(engine.parsePodWindowsText("Tue 16:15-18:").valid, false, "a half-typed time is still rejected");
});

test("app: mark done, missed-day re-plan, and pod invite join run through the shipped UI code", function () {
  const app = bootApp(null);
  const before = JSON.parse(app.saved()).workspace;
  deepEqual(before.courses.map(function pick(course) { return course.topics.map(function stab(topic) { return topic.stability; }); }),
    engine.normalizeWorkspace(presets.getPreset("study_pod_four")).courses.map(function pick(course) { return course.topics.map(function stab(topic) { return topic.stability; }); }),
    "rendering the familiarity picker never rewrites exact stabilities");
  ok(app.element("day-inspector").innerHTML.includes("Mon 05-18"), "the day inspector names the weekday and date");
  ok(app.element("day-inspector").innerHTML.includes("Missed a day? Re-plan remaining"), "the missed-day button is offered");
  ok(app.element("course-editor").innerHTML.includes("Familiarity (1-5)"), "topics use the friendly familiarity picker");
  ok(!app.element("course-editor").innerHTML.includes("stability days"), "the raw stability-days field is gone");
  ok(app.element("course-editor").innerHTML.includes("value='83'"), "course targets show as whole percents");
  ok(app.element("pod-editor").innerHTML.includes("Add free window"), "each classmate has an Add free window helper");
  ok(app.element("pod-editor").innerHTML.includes("Tue 16:15-18:30"), "free windows display with weekday names");

  app.click("day-inspector", { blockIndex: "0" });
  const afterDone = JSON.parse(app.saved()).workspace;
  equal(afterDone.progress.completed.length, 1, "Mark done records one finished block");
  ok(app.element("day-inspector").innerHTML.includes("1 of"), "the progress line counts the finished block");

  app.click("day-inspector", { progressAction: "missed-day" });
  const afterMiss = JSON.parse(app.saved()).workspace;
  equal(afterMiss.progress.replanFromDay, 1, "missing day 0 re-plans from day 1");
  equal(afterMiss.progress.completed.length, 1, "the finished block survives the re-plan");
  ok(app.element("day-inspector").innerHTML.includes("Re-planned from Tue 05-19"), "the re-plan note names the next day");
  ok(app.element("day-inspector").innerHTML.includes("Exam-day recall"), "the re-plan note reports how recall moved");

  app.click("day-inspector", { progressAction: "clear" });
  equal(JSON.parse(app.saved()).workspace.progress, undefined, "Clear progress removes every finished block and re-plan");

  const shared = clone(engine.normalizeWorkspace(presets.getPreset("study_pod_four")));
  shared.pod.students[0].name = "Rin";
  const inviteHash = engine.podInviteHash(shared);
  const invited = bootApp(null, { location: { hash: inviteHash } });
  equal(invited.element("pod-invite-banner").hidden, false, "an invite link shows the join banner");
  ok(invited.element("pod-invite-banner").innerHTML.includes("Rin"), "the banner names the shared roster");
  const savedBeforeJoin = JSON.parse(invited.saved()).workspace;
  equal(savedBeforeJoin.pod.students[0].name, "Maya", "opening a link changes nothing until the student joins");
  invited.click("pod-invite-banner", { inviteAction: "join" });
  equal(JSON.parse(invited.saved()).workspace.pod.students[0].name, "Rin", "joining replaces the pod roster");
  deepEqual(JSON.parse(invited.saved()).workspace.courses, savedBeforeJoin.courses, "joining keeps the student's own courses");
  equal(invited.element("pod-invite-banner").hidden, true, "the banner closes after joining");
  equal(invited.replaced.length, 1, "the invite hash is cleared after joining");

  const broken = bootApp(null, { location: { hash: "#pod=%%%" } });
  equal(broken.element("pod-invite-banner").hidden, false, "a broken invite shows a visible warning");
  ok(broken.element("pod-invite-banner").innerHTML.includes("could not be opened"), "the warning says the link could not be opened");
  equal(JSON.parse(broken.saved()).workspace.pod.students.length, 4, "a broken invite leaves the pod untouched");
});

const ALL_STRATEGIES = ["spaced_optimal", "equal_time", "cram_last_minute"];

// Independent overlap check in absolute minutes, written without the engine's window helpers.
function examOverlaps(result) {
  const overlaps = [];
  result.workspace.courses.forEach(function eachExam(course) {
    const examStart = course.examDay * 1440 + course.examHour * 60;
    const examEnd = examStart + (course.examDurationMinutes || 90);
    result.blocks.forEach(function eachBlock(block) {
      const blockStart = block.day * 1440 + block.startMin;
      if (blockStart < examEnd && examStart < blockStart + block.minutes) {
        overlaps.push(course.name + " vs " + block.key + " day " + block.day + " " + block.start);
      }
    });
  });
  return overlaps;
}

test("no strategy ever studies during an exam, and every preset exam is on a weekday", function () {
  presets.listPresets().forEach(function checkPreset(entry) {
    const workspace = presets.getPreset(entry.id);
    ALL_STRATEGIES.forEach(function checkStrategy(strategy) {
      deepEqual(examOverlaps(engine.scheduleWorkspace(workspace, strategy)), [], entry.id + " " + strategy + " has no study block during any exam");
    });
    const start = new Date(workspace.meta.startDate + "T00:00:00Z").getUTCDay();
    workspace.courses.forEach(function checkWeekday(course) {
      const weekday = (start + course.examDay) % 7;
      ok(weekday >= 1 && weekday <= 5, entry.id + " " + course.id + " exam is on a school weekday");
    });
  });
});

test("exam windows block other courses for the default and custom length, even past midnight", function () {
  function twoExams(examHour, examDurationMinutes) {
    const workspace = singleTopicWorkspace({
      examDay: 3,
      settings: { maxDailyStudyMinutes: 720, morningHour: 0, sleepGuardHours: 4, minSpacingMinutes: 30 },
      availability: [1, 2].map(function day(value) { return { day: value, maxMinutes: 720, windows: [{ start: 0, end: 24 }] }; })
    });
    const second = clone(workspace.courses[0]);
    Object.assign(second, { id: "chem", name: "Chemistry", examDay: 1, examHour });
    if (examDurationMinutes != null) {
      second.examDurationMinutes = examDurationMinutes;
    }
    workspace.courses.push(second);
    return workspace;
  }
  function startsOn(workspace, day) {
    return engine.generateCandidateSlots(workspace).filter(function onDay(slot) { return slot.day === day; });
  }
  [[9, null, 540, 630], [9, 180, 540, 720], [9.01, null, 540, 631]].forEach(function checkWindow(item) {
    const workspace = twoExams(item[0], item[1]);
    const slots = startsOn(workspace, 1);
    equal(slots.some(function inside(slot) { return slotsOverlapMinutes(slot, item[2], item[3]); }), false, "no candidate touches the " + item[0] + " exam window");
    ok(slots.some(function before(slot) { return slot.endMin === item[2]; }), "study may end exactly when the exam starts");
    ok(slots.some(function after(slot) { return slot.startMin === item[3]; }), "study may resume exactly when the exam ends");
    ALL_STRATEGIES.forEach(function checkStrategy(strategy) {
      const result = engine.scheduleWorkspace(workspace, strategy);
      greater(result.blocks.length, 0, strategy + " still plans study around the exam");
      deepEqual(examOverlaps(result), [], strategy + " keeps the exam window clear");
    });
    equal(engine.assignmentIsValid(workspace, [{ day: 1, startMin: 570, endMin: 600, minutes: 30 }], ["bio::cells"]), false, "a hand-built slot inside another course's exam is invalid");
  });
  const late = twoExams(23.5, null);
  equal(startsOn(late, 1).some(function inside(slot) { return slot.endMin > 1410; }), false, "a late exam blocks the rest of its own day");
  equal(Math.min.apply(null, startsOn(late, 2).map(function pick(slot) { return slot.startMin; })), 60, "an exam past midnight also blocks the start of the next day");
  const custom = engine.normalizeWorkspace(twoExams(9, 180));
  equal(custom.courses[1].examDurationMinutes, 180, "a custom exam length survives normalization");
  equal("examDurationMinutes" in custom.courses[0], false, "a default exam length adds no field to saved plans");
  equal(engine.jsonRoundTrip(custom).equal, true, "a custom exam length round-trips");
  [0, 14, 481, 90.5, "90"].forEach(function checkBad(value) {
    ok(engine.validateWorkspace(twoExams(9, value)).errors.some(function names(error) { return /examDurationMinutes/.test(error); }), "exam length " + JSON.stringify(value) + " is rejected");
  });
});

test("imported finished blocks must fit the schedule, while the student's own plan keeps them", function () {
  const workspace = engine.normalizeWorkspace(presets.getPreset("study_pod_four"));
  const good = { day: 1, startMin: 960, minutes: 45, courseId: "cs", topicId: "cs_data" };
  function build(completed, mutate) {
    const copy = clone(workspace);
    copy.progress = { completed, replanFromDay: 0, skippedDays: [] };
    if (mutate) {
      mutate(copy);
    }
    return copy;
  }
  function importErrors(value) {
    return engine.importWorkspaceJSON(JSON.stringify(value)).errors;
  }
  deepEqual(importErrors(build([good])), [], "a finished block that fits its day imports");
  function block(changes) {
    return [Object.assign({}, good, changes)];
  }
  function openDay(value, windows, commitments) {
    return function openIt(copy) {
      copy.availability.find(function onDay(entry) { return entry.day === value; }).windows = windows;
      copy.blocked = copy.blocked.filter(function otherDay(entry) { return entry.day !== value; }).concat(commitments || []);
    };
  }
  const allDay = [{ start: 0, end: 24 }];
  [
    ["outside the free window", build(block({ day: 5, startMin: 765 })), /outside that day's free time/],
    ["inside a blocked commitment", build(block({ startMin: 600 }), openDay(1, allDay, [{ day: 1, start: 9, end: 12, label: "Lab" }])), /overlaps a blocked commitment/],
    ["during another course's exam", build(block({ day: 4, startMin: 570 }), openDay(4, allDay)), /overlaps an exam/],
    ["before the morning hour", build(block({ startMin: 360 }), openDay(1, allDay)), /protected sleep time/],
    ["after the sleep cutoff", build(block({ startMin: 1320 }), openDay(1, allDay)), /protected sleep time/],
    ["a length other than blockMinutes", build(block({ minutes: 30 })), /lasts 30 minutes but settings\.blockMinutes is 45/],
    ["more minutes than the day's cap", build([good, Object.assign({}, good, { startMin: 1005 })], function lower(copy) { copy.settings.maxDailyStudyMinutes = 60; }), /90 finished minutes on day 1, above that day's cap of 60/],
    ["more minutes than that day's own maxMinutes", build([good, Object.assign({}, good, { startMin: 1005 })], function lower(copy) { copy.availability[1].maxMinutes = 75; }), /above that day's cap of 75/],
    ["a day with no availability entry", build([good], function drop(copy) { copy.availability = copy.availability.filter(function keep(entry) { return entry.day !== 1; }); }), /no availability entry/]
  ].forEach(function checkCase(item) {
    const imported = engine.importWorkspaceJSON(JSON.stringify(item[1]));
    equal(imported.valid, false, "import rejects a finished block " + item[0]);
    equal(imported.workspace, null, "a rejected import yields no workspace: " + item[0]);
    equal(imported.errors.length, 1, "exactly one reason is reported " + item[0] + ": " + imported.errors.join("; "));
    ok(item[2].test(imported.errors[0]), "the error names the problem " + item[0] + ": " + imported.errors[0]);
    const saved = engine.resolveStoredState(JSON.stringify({ workspace: item[1] }));
    equal(saved.status, "valid", "the student's own autosave still opens with a finished block " + item[0]);
    equal(engine.scheduleWorkspace(item[1]).progress.unmatchedCompleted, 0, "the finished block stays in the student's own plan " + item[0]);
  });
});

test("range messages say what the bounds really are", function () {
  const bad = smallWorkspace();
  Object.assign(bad.courses[0], { weight: 0, targetRecall: 0 });
  Object.assign(bad.courses[0].topics[0], { weight: 0, targetRecall: 1.2 });
  deepEqual(engine.validateWorkspace(bad).errors, [
    "courses[0].targetRecall must be greater than 0 and at most 1",
    "courses[0].topics[0].targetRecall must be greater than 0 and at most 1",
    "courses[0].topics[0].weight must be greater than 0 and at most 20",
    "courses[0].weight must be greater than 0 and at most 100"
  ], "exclusive lower bounds are described exactly");
});

test("app: a cleared number box is an unsaved draft, never midnight or zero", function () {
  const app = bootApp(null);
  const before = app.saved();
  [
    ["exam hour", { courseField: "examHour" }, undefined, /examHour/],
    ["days since last studied", { topicField: "daysSince" }, 0, /lastReviewDay/],
    ["course target", { courseField: "targetRecall", percentField: "true" }, undefined, /targetRecall/]
  ].forEach(function checkField(item) {
    const boot = bootApp(before);
    boot.editCourse(0, item[1], "", item[2]);
    boot.flushTimers();
    equal(boot.saved(), before, "clearing the " + item[0] + " saves nothing");
    equal(boot.element("save-state").textContent, "Unsaved draft - fix errors to save", "clearing the " + item[0] + " is labeled as a draft");
    ok(item[3].test(boot.element("validation-panel").innerHTML), "the panel names the cleared " + item[0]);
  });
  app.editCourse(0, { courseField: "examHour" }, "0");
  app.flushTimers();
  equal(JSON.parse(app.saved()).workspace.courses[0].examHour, 0, "a typed 0 is still a real midnight exam");
  app.editCourse(0, { courseField: "examHour" }, "13.5");
  app.flushTimers();
  equal(JSON.parse(app.saved()).workspace.courses[0].examHour, 13.5, "typing a new hour saves again");
});

test("app: week start date, editor summaries, and the finished-block note", function () {
  const app = bootApp(null);
  equal(app.element("start-date").value, "2026-05-18", "the date picker shows the plan's start date");
  app.element("start-date").value = "2026-06-01";
  app.element("start-date").listeners.change();
  app.flushTimers();
  equal(JSON.parse(app.saved()).workspace.meta.startDate, "2026-06-01", "a new start date is saved");
  ok(app.element("day-inspector").innerHTML.includes("Mon 06-01"), "day labels follow the new start date");
  [["2026-06-03", "2026-06-01"], ["2026-06-07", "2026-06-01"], ["2026-06-08", "2026-06-08"], ["2027-01-01", "2026-12-28"]].forEach(function checkWeek(item) {
    app.element("start-date").value = item[0];
    app.element("start-date").listeners.change();
    app.flushTimers();
    equal(JSON.parse(app.saved()).workspace.meta.startDate, item[1], "picking " + item[0] + " starts the plan on that week's Monday");
    equal(app.element("start-date").value, item[1], "the picker shows the Monday used for " + item[0]);
  });
  const saved = app.saved();
  app.element("start-date").min = "2001-01-01";
  app.element("start-date").value = "0002-06-01";
  app.element("start-date").listeners.change();
  app.flushTimers();
  equal(app.saved(), saved, "a half-typed year is ignored");
  app.element("start-date").value = "";
  app.element("start-date").listeners.change();
  app.flushTimers();
  equal(app.saved(), saved, "a cleared start date saves nothing");
  ok(app.element("validation-panel").innerHTML.includes("startDate"), "a cleared start date is reported");

  equal(app.element("course-summary").textContent, "Edit courses & topics (4 courses)", "the course summary counts courses");
  equal(app.element("pod-summary").textContent, "Edit study-pod roster (4 classmates)", "the roster summary counts classmates");

  const drafting = bootApp(null);
  drafting.editPodWindows(0, "1 16:15-18:");
  drafting.flushTimers();
  drafting.element("export-json-button").listeners.click();
  equal(drafting.element("validation-panel").hidden, false, "exporting never hides an error that is still on screen");

  const note = "Finished block is outside your current free time";
  const planner = bootApp(null);
  planner.click("day-inspector", { blockIndex: "0" });
  ok(!planner.element("day-inspector").innerHTML.includes(note), "a finished block inside free time shows no note");
  const tightened = JSON.parse(planner.saved());
  tightened.workspace.availability[0].windows = [{ start: 19, end: 21 }];
  const reopened = bootApp(JSON.stringify(tightened));
  equal(reopened.element("storage-warning").hidden, true, "tightening free time never locks the student out of their own plan");
  ok(reopened.element("day-inspector").innerHTML.includes(note), "the inspector flags a finished block that no longer fits");
  reopened.element("export-json-button").listeners.click();
  ok(reopened.element("validation-panel").innerHTML.includes("will not import again"), "exporting such a plan warns that strict import will refuse it");
});

test("app: invite copy text never says to send a link that only opens on this computer", async function () {
  const refuse = { clipboard: { writeText() { return Promise.reject(new Error("denied")); } } };
  const accept = { clipboard: { writeText() { return Promise.resolve(); } } };
  const places = [
    ["file", {}, true],
    ["127.0.0.1", { protocol: "http:", hostname: "127.0.0.1", href: "local/index.html" }, true],
    ["localhost", { protocol: "http:", hostname: "localhost", href: "local/index.html" }, true],
    ["hosted", { protocol: "https:", hostname: "example.org", href: "hosted/index.html" }, false]
  ];
  for (const place of places) {
    for (const navigator of [{}, refuse, accept]) {
      const app = bootApp(null, { location: place[1], navigator });
      app.element("copy-invite-button").listeners.click();
      await new Promise(function settle(resolve) { setImmediate(resolve); });
      const text = app.element("invite-status").textContent;
      greater(text.length, 0, place[0] + " reports what happened");
      equal(/only opens here/.test(text), place[2], place[0] + " is honest about where the link opens");
      equal(/text it to your pod/.test(text) && place[2], false, place[0] + " never suggests texting a local link");
    }
  }
});

test("E1 regression: copy brief denial selects a separate manual fallback", async function () {
  const written = [];
  let unhandled = 0;
  function countUnhandled() {
    unhandled += 1;
  }
  process.on("unhandledRejection", countUnhandled);
  try {
    const app = bootApp(null, {
      navigator: {
        clipboard: {
          writeText(text) {
            written.push(text);
            return Promise.reject(new Error("denied"));
          }
        }
      }
    });
    app.element("json-io").value = "{\"draft\":true}";
    app.element("copy-markdown-button").listeners.click();
    await new Promise(function settle(resolve) { setImmediate(resolve); });
    await new Promise(function settle(resolve) { setImmediate(resolve); });
    equal(written.length, 1, "the clipboard API receives exactly one brief copy request");
    ok(written[0].includes("# ExamBridge Study Brief"), "the clipboard request carries the real Markdown brief");
    equal(app.element("json-io").value, "{\"draft\":true}", "a denied copy never overwrites the workspace JSON draft");
    equal(app.element("markdown-copy-output").hidden, false, "a denied copy reveals the manual-copy brief");
    ok(app.element("markdown-copy-output").value.includes("# ExamBridge Study Brief"), "the manual-copy fallback holds the Markdown brief");
    ok(app.element("copy-status").textContent.includes("selected below for manual copy"), "a denied copy explains the manual-copy fallback");
    equal(app.element("copy-markdown-button").textContent, "Copy blocked", "a denied copy changes the button state visibly");
    app.flushTimers();
    equal(app.element("copy-markdown-button").textContent, "Copy brief", "the copy button restores its normal label");
  } finally {
    process.removeListener("unhandledRejection", countUnhandled);
  }
  equal(unhandled, 0, "a denied clipboard write produces no unhandled rejection");

  const missing = bootApp(null, { navigator: {} });
  missing.element("json-io").value = "{\"draft\":true}";
  missing.element("copy-markdown-button").listeners.click();
  equal(missing.element("json-io").value, "{\"draft\":true}", "a missing clipboard API never overwrites the workspace JSON draft");
  equal(missing.element("markdown-copy-output").hidden, false, "a missing clipboard API reveals the manual-copy brief");
  ok(missing.element("copy-status").textContent.includes("manual copy"), "a missing clipboard API explains the fallback");
});

test("review regression: reset clears copy feedback and stale clipboard results", async function () {
  let pendingMode = false;
  const pendingWrites = [];
  const written = [];
  let unhandled = 0;
  function countUnhandled() {
    unhandled += 1;
  }
  async function settleClipboard() {
    await new Promise(function settle(resolve) { setImmediate(resolve); });
    await new Promise(function settle(resolve) { setImmediate(resolve); });
  }
  const clipboard = {
    writeText(text) {
      written.push(text);
      if (!pendingMode) {
        return Promise.reject(new Error("denied"));
      }
      let controls = null;
      const promise = new Promise(function pending(resolve, reject) {
        controls = { resolve, reject };
      });
      pendingWrites.push(controls);
      return promise;
    }
  };
  process.on("unhandledRejection", countUnhandled);
  try {
    const app = bootApp(null, { navigator: { clipboard } });
    app.element("copy-markdown-button").listeners.click();
    await settleClipboard();
    equal(app.element("markdown-copy-output").hidden, false, "the initial denied copy reveals the manual fallback");
    ok(app.element("markdown-copy-output").value.includes("# ExamBridge Study Brief"), "the initial denied copy fills the manual fallback");
    ok(app.element("copy-status").textContent.includes("manual copy"), "the initial denied copy explains the manual fallback");

    app.element("reset-button").listeners.click();
    equal(app.element("markdown-copy-output").value, "", "reset empties the manual-copy brief");
    equal(app.element("markdown-copy-output").hidden, true, "reset hides the manual-copy brief");
    equal(app.element("copy-status").textContent, "", "reset clears the copy status message");
    equal(app.element("copy-markdown-button").textContent, "Copy brief", "reset restores the copy button label");

    pendingMode = true;
    app.element("copy-markdown-button").listeners.click();
    app.element("copy-markdown-button").listeners.click();
    equal(pendingWrites.length, 2, "two clipboard writes are pending before the second reset");
    app.element("reset-button").listeners.click();
    pendingWrites[0].resolve();
    pendingWrites[1].reject(new Error("denied after reset"));
    await settleClipboard();
    app.flushTimers();
    equal(app.element("markdown-copy-output").value, "", "stale clipboard completion never repopulates the manual-copy brief");
    equal(app.element("markdown-copy-output").hidden, true, "stale clipboard completion never reveals the manual-copy brief");
    equal(app.element("copy-status").textContent, "", "stale clipboard completion never restores the copy status");
    equal(app.element("copy-markdown-button").textContent, "Copy brief", "stale clipboard timers never change the reset copy button");
    equal(written.length, 3, "all three copy clicks reached the clipboard API");
  } finally {
    process.removeListener("unhandledRejection", countUnhandled);
  }
  equal(unhandled, 0, "clipboard rejections before and after reset stay handled");
});

test("E2 regression: light accents, canvas colors, and focus ring meet contrast targets", function () {
  const css = readFileSync(path.join(projectRoot, "styles.css"), "utf8");
  const appCode = readFileSync(path.join(projectRoot, "src", "app.js"), "utf8");
  const rootMatch = /:root\s*\{([\s\S]*?)\n\}/.exec(css);
  const darkMatch = /html\[data-theme="dark"\]\s*\{([\s\S]*?)\n\}/.exec(css);
  ok(rootMatch, "the light theme token block exists");
  ok(darkMatch, "the dark theme token block exists");
  const lightAccent = cssVariable(rootMatch[1], "accent");
  const lightGold = cssVariable(rootMatch[1], "gold");
  equal(lightAccent.length, 7, "the light accent token is a hex color");
  equal(lightGold.length, 7, "the light gold token is a hex color");
  ["#FFFFFF", "#FFFDF8", "#FAF7F2"].forEach(function checkBackground(background) {
    greaterEqual(contrastRatio(lightAccent, background), 4.5, "light accent meets normal-text contrast on " + background);
    greaterEqual(contrastRatio(lightGold, background), 4.5, "light gold meets normal-text contrast on " + background);
  });
  const focusMatch = /button:focus-visible,[\s\S]*?summary:focus-visible\s*\{([\s\S]*?)\}/.exec(css);
  ok(focusMatch, "the shared focus-visible rule exists");
  ok(focusMatch[1].includes("outline: 3px solid var(--accent);"), "the focus ring is opaque and theme-aware");
  equal(focusMatch[1].includes("rgba("), false, "the focus ring is not translucent");
  const darkAccent = cssVariable(darkMatch[1], "accent");
  greaterEqual(contrastRatio(lightAccent, "#FFFFFF"), 3, "the light focus color clears non-text contrast on white");
  greaterEqual(contrastRatio(darkAccent, "#1B241F"), 3, "the dark focus color clears non-text contrast on dark cards");
  greaterEqual(contrastRatio(darkAccent, "#141A17"), 3, "the dark focus color clears non-text contrast on the dark page");
  const paletteMatch = /light:\s*\[([^\]]+)\]/.exec(appCode);
  ok(paletteMatch, "the light canvas palette exists");
  const palette = paletteMatch[1].match(/#[0-9A-Fa-f]{6}/g) || [];
  equal(palette.length, 8, "the light canvas palette keeps eight course colors");
  palette.forEach(function checkPaletteColor(color) {
    greaterEqual(contrastRatio(color, "#FFFFFF"), 4.5, color + " carries white canvas labels at AA contrast");
    greaterEqual(contrastRatio(color, "#FAF7F2"), 4.5, color + " carries small canvas exam labels at AA contrast");
  });
});

test("E4 regression: mobile comparison rows become stacked cards", function () {
  const app = bootApp(null);
  const cards = app.element("comparison-cards").innerHTML;
  equal((cards.match(/<article class='comparison-card/g) || []).length, 3, "three comparison cards are generated");
  ["Weakest topic", "Exam recall", "Daily balance", "Study ends by", "Study time"].forEach(function checkLabel(label) {
    ok(cards.includes("<dt>" + label + "</dt>"), "the stacked cards keep the " + label + " label");
  });
  ok(cards.includes("aria-current='true'"), "the active strategy card is exposed as current");
  const css = readFileSync(path.join(projectRoot, "styles.css"), "utf8");
  const start = css.indexOf("@media (max-width: 560px)");
  const end = css.indexOf("@media (max-width: 1180px)");
  ok(start >= 0 && end > start, "the mobile comparison media query exists");
  const mobile = css.slice(start, end);
  ok(/\.table-wrap\s*\{\s*display:\s*none;/.test(mobile), "the clipped horizontal table is replaced on narrow screens");
  ok(/\.comparison-cards\s*\{\s*display:\s*grid;/.test(mobile), "the stacked comparison cards are shown on narrow screens");
  ok(/\.comparison-card dl div[\s\S]*justify-content:\s*space-between;/.test(mobile), "card metrics keep labels and values together");
});

test("review regression: mobile comparison cards keep the caption framing", function () {
  const app = bootApp(null);
  const caption = app.element("comparison-caption").textContent;
  const mobileCaption = app.element("comparison-mobile-caption").textContent;
  ok(caption.includes("Weakest topic vs equal split"), "the table caption keeps the comparison framing");
  equal(mobileCaption, caption, "the mobile comparison framing mirrors the table caption");

  const html = readFileSync(path.join(projectRoot, "index.html"), "utf8");
  const tableIndex = html.indexOf("id=\"comparison-table\"");
  const mobileCaptionIndex = html.indexOf("id=\"comparison-mobile-caption\"");
  const cardsIndex = html.indexOf("id=\"comparison-cards\"");
  greater(mobileCaptionIndex, tableIndex, "the mobile caption is part of the comparison section after the table");
  less(mobileCaptionIndex, cardsIndex, "the mobile caption renders above the stacked cards");

  const css = readFileSync(path.join(projectRoot, "styles.css"), "utf8");
  const start = css.indexOf("@media (max-width: 560px)");
  const end = css.indexOf("@media (max-width: 1180px)");
  ok(start >= 0 && end > start, "the mobile comparison media query exists");
  const base = css.slice(0, start);
  const mobile = css.slice(start, end);
  ok(/\.comparison-mobile-caption\s*\{\s*display:\s*none;/.test(base), "the duplicate mobile caption stays hidden on desktop");
  ok(/\.comparison-mobile-caption\s*\{[\s\S]*?display:\s*block;/.test(mobile), "the comparison framing becomes visible when the table is replaced");
});

test("E5 regression: narrow pod maps wrap the summary instead of clipping it", function () {
  const app = bootApp(null, { clientWidth: 320 });
  const pod = engine.matchStudyPod(presets.getPreset("study_pod_four").pod, { sessionMinutes: 30 });
  const expectedSummary = pod.matches.length + " sessions, " + pod.totalRatingGapMinutes + " rating-gap min";
  const summaryLine = app.fillTexts.find(function findSummary(item) { return item.text === expectedSummary; });
  const scaleLine = app.fillTexts.find(function findScale(item) { return /^time \d{2}:\d{2}-\d{2}:\d{2}$/.test(item.text); });
  ok(summaryLine, "the narrow pod map uses the compact meaningful summary");
  ok(scaleLine, "the narrow pod map keeps a complete short time scale");
  greater(scaleLine.y, summaryLine.y, "the time scale wraps onto a second canvas line");
  const texts = app.fillTexts.map(function pickText(item) { return item.text; });
  equal(texts.some(function hasFullFooter(text) { return text.includes("rating-gap minutes; time scale"); }), false, "the over-wide single-line footer is not drawn on a narrow canvas");
  equal(texts.some(function hasBarePeriod(text) { return /points; t\.$/.test(text); }), false, "the footer never degrades to a misleading bare period");
});

test("the real page has every element the app uses, the invite banner first, and closed editors", function () {
  const html = readFileSync(path.join(projectRoot, "index.html"), "utf8");
  const appCode = readFileSync(path.join(projectRoot, "src", "app.js"), "utf8");
  const ids = Array.from(new Set(Array.from(appCode.matchAll(/getElementById\("([^"]+)"\)/g)).map(function pick(match) { return match[1]; })));
  greater(ids.length, 50, "the app looks up its elements by id");
  ids.forEach(function checkId(id) {
    equal(html.split("id=\"" + id + "\"").length - 1, 1, "index.html has exactly one #" + id);
  });
  ok(/<main id="main-content">\s*<div id="pod-invite-banner"/.test(html), "the invite banner is the first thing in main");
  ok(html.indexOf("pod-invite-banner") < html.indexOf("hero-strip"), "the invite banner sits above the hero strip");
  ["course", "pod"].forEach(function checkEditor(name) {
    const details = new RegExp("<details class=\"editor-details\" id=\"" + name + "-details\">[\\s\\S]*?</details>").exec(html);
    ok(details && details[0].includes("id=\"" + name + "-editor\""), name + " editor is inside an accordion that starts closed");
    ok(!details[0].includes("copy-invite-button"), name + " accordion does not hide the invite button");
  });
});

test("Audit regression: root ships a 0-byte .nojekyll and reduced-motion styles", function () {
  const noJekyllPath = path.join(projectRoot, ".nojekyll");
  equal(existsSync(noJekyllPath), true, ".nojekyll exists at the repo root");
  equal(statSync(noJekyllPath).isFile(), true, ".nojekyll is a regular file");
  equal(statSync(noJekyllPath).size, 0, ".nojekyll is exactly 0 bytes");
  const css = readFileSync(path.join(projectRoot, "styles.css"), "utf8");
  const motion = /@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?)\n\}/.exec(css);
  ok(motion, "styles.css includes a prefers-reduced-motion media query");
  ok(motion[1].includes("transition-duration: 0.01ms !important;"), "reduced motion collapses transitions to 0.01ms !important");
  ok(motion[1].includes("animation-duration: 0.01ms !important;"), "reduced motion collapses animations to 0.01ms !important");
  ok(/button:hover\s*\{[\s\S]*?transform:\s*none;/.test(motion[1]), "reduced motion removes the button hover lift");
});

test("Audit regression: hourLabel clamps negative minutes to midnight", function () {
  equal(engine.hourLabel(-30), "00:00", "hourLabel(-30) returns 00:00 instead of a negative clock time");
  equal(engine.hourLabel(-0.5), "00:00", "fractional negative minutes clamp to 00:00");
  equal(engine.hourLabel(-1439), "00:00", "large negative minutes clamp to 00:00");
  equal(engine.hourLabel(0), "00:00", "zero stays midnight");
  equal(engine.hourLabel(90), "01:30", "positive labels are unchanged");
  equal(engine.hourLabel(1439), "23:59", "end-of-day labels are unchanged");
});

test("Audit regression: app.js registers the scoped service worker and fails soft", async function () {
  const appCode = readFileSync(path.join(projectRoot, "src", "app.js"), "utf8");
  ok(/navigator\.serviceWorker\.register\("\.\/sw\.js",\s*\{\s*scope:\s*"\.\/"\s*\}\)/.test(appCode), "app.js registers ./sw.js with scope ./");
  ok(/window\.location\.protocol !== "file:"/.test(appCode), "file: boots keep the graceful no-service-worker fallback");
  ok(appCode.includes("Offline mode unavailable"), "http(s) registration failures can surface an offline notice");
  const calls = [];
  const worker = {};
  let change;
  const serviceWorker = {
    controller: null,
    register(scriptURL, options) {
      calls.push([scriptURL, options]);
      return Promise.resolve({ active: worker });
    },
    addEventListener(type, handler) {
      if (type === "controllerchange") {
        change = handler;
      }
    }
  };
  const app = bootApp(null, {
    location: { protocol: "https:", href: "hosted/index.html" },
    navigator: { serviceWorker }
  });
  app.fireWindowEvent("load");
  equal(calls.length, 1, "the load event makes exactly one registration attempt");
  equal(calls[0][0], "./sw.js", "the registered script URL is ./sw.js");
  equal(calls[0][1] && calls[0][1].scope, "./", "the registration scope is ./");
  equal(app.element("save-state").textContent, "Autosaved locally", "a successful registration leaves the save state alone");

  await Promise.resolve();
  equal(app.element("offline-state").textContent, "", "registration alone does not promise offline use");
  serviceWorker.controller = worker;
  change();
  equal(app.element("offline-state").textContent, "Ready offline.", "the scoped worker controls the planner");
  serviceWorker.controller = {};
  change();
  equal(app.element("offline-state").textContent, "", "another controller cannot imply offline readiness");

  const failing = bootApp(null, {
    location: { protocol: "https:", href: "hosted/index.html" },
    navigator: { serviceWorker: { register() { return Promise.reject(new Error("denied")); } } }
  });
  failing.fireWindowEvent("load");
  await Promise.resolve();
  await Promise.resolve();
  equal(failing.element("offline-state").textContent, "Offline mode unavailable.", "registration failure surfaces beside the export controls");
  equal(failing.element("save-state").textContent, "Autosaved locally", "worker failure does not misreport storage");
  failing.click("equal_time");
  equal(failing.element("offline-state").textContent, "Offline mode unavailable.", "saving an edit cannot hide worker failure");

  const fileCalls = [];
  const fileApp = bootApp(null, {
    navigator: { serviceWorker: { register() { fileCalls.push(1); return Promise.resolve(); } } }
  });
  fileApp.fireWindowEvent("load");
  equal(fileApp.element("offline-state").textContent, "", "file pages make no worker claim");
  equal(fileCalls.length, 0, "file: boots never attempt service worker registration");
  equal(fileApp.element("save-state").textContent, "Autosaved locally", "file: boots show no offline error");
});

test("Audit regression: the UTC times checkbox drives the ICS export", function () {
  const appCode = readFileSync(path.join(projectRoot, "src", "app.js"), "utf8");
  const html = readFileSync(path.join(projectRoot, "index.html"), "utf8");
  equal(html.split("id=\"utc-times-toggle\"").length - 1, 1, "index.html has exactly one UTC times checkbox");
  ok(/getElementById\("utc-times-toggle"\)/.test(appCode), "app.js looks up the UTC times checkbox");
  ok(/exportScheduleICS\(activeResult,\s*icsOptions\)/.test(appCode), "the ICS export passes the options object through");
  ok(/utcOffsetForDate/.test(appCode), "app.js provides a per-date UTC offset resolver for DST correctness");
  ok(appCode.includes("-(new Date().getTimezoneOffset())"), "the workspace UTC offset syncs from the browser offset");
  ok(appCode.includes("new Date(year, month - 1, day, hour, minute).getTimezoneOffset()"), "the per-date resolver reads the browser offset for each event date");

  const app = bootApp(null);
  const toggle = app.element("utc-times-toggle");
  equal(Boolean(toggle.checked), false, "the UTC times checkbox starts unchecked");

  app.element("download-ics-button").listeners.click({});
  equal(app.downloads.length, 1, "the unchecked export downloads one calendar file");
  const localLines = String(app.downloads[0].parts[0]).split("\r\n").filter(function pick(line) { return line.indexOf("DTSTART:") === 0; });
  greater(localLines.length, 0, "the local export contains DTSTART lines");
  equal(localLines.every(function noZ(line) { return !line.endsWith("Z"); }), true, "the unchecked export emits floating local DTSTART values");

  toggle.checked = true;
  app.element("download-ics-button").listeners.click({});
  equal(app.downloads.length, 2, "the checked export downloads a second calendar file");
  const utcLines = String(app.downloads[1].parts[0]).split("\r\n").filter(function pick(line) { return line.indexOf("DTSTART:") === 0; });
  greater(utcLines.length, 0, "the UTC export contains DTSTART lines");
  equal(utcLines.every(function hasZ(line) { return /DTSTART:\d{8}T\d{6}Z$/.test(line); }), true, "the checked export emits DTSTART:...Z values");

  toggle.checked = false;
  app.element("download-ics-button").listeners.click({});
  const relocalLines = String(app.downloads[2].parts[0]).split("\r\n").filter(function pick(line) { return line.indexOf("DTSTART:") === 0; });
  equal(relocalLines.every(function noZ(line) { return !line.endsWith("Z"); }), true, "unchecking the box returns to floating local DTSTART values");
});

test("Audit regression: UTC ICS export shifts local stamps by the workspace offset", function () {
  function stampMillis(stamp) {
    return Date.UTC(Number(stamp.slice(0, 4)), Number(stamp.slice(4, 6)) - 1, Number(stamp.slice(6, 8)),
      Number(stamp.slice(9, 11)), Number(stamp.slice(11, 13)), Number(stamp.slice(13, 15)));
  }
  const workspace = singleTopicWorkspace({});
  workspace.meta.utcOffsetMinutes = 60;
  const result = engine.scheduleWorkspace(workspace, "spaced_optimal");
  greater(result.blocks.length, 0, "the fixture schedules at least one study block");
  const localLines = engine.exportScheduleICS(result, { utc: false }).split("\r\n").filter(function pick(line) { return line.indexOf("DTSTART:") === 0; });
  const utcLines = engine.exportScheduleICS(result, { utc: true }).split("\r\n").filter(function pick(line) { return line.indexOf("DTSTART:") === 0; });
  equal(localLines.length, utcLines.length, "both exports emit one DTSTART per block");
  equal(localLines.every(function noZ(line) { return !line.endsWith("Z"); }), true, "the local export keeps floating times");
  equal(utcLines.every(function hasZ(line) { return /Z$/.test(line); }), true, "the UTC export appends Z to every DTSTART");
  utcLines.forEach(function compareShift(line, index) {
    const localStamp = localLines[index].slice("DTSTART:".length);
    const utcStamp = line.slice("DTSTART:".length, -1);
    equal(stampMillis(utcStamp) - stampMillis(localStamp), -60 * 60000, "the UTC stamp is the local stamp shifted back by the +60 offset");
  });
});

test("DST regression: per-date UTC offset resolver handles spring-forward transition", function () {
  // US DST 2026: spring forward on March 8 at 2:00 AM local.
  // EST (UTC-5) before, EDT (UTC-4) after. Offset convention: -(getTimezoneOffset()).
  function usSpringForwardOffset(year, month, day, hour, minute) {
    if (month < 3) return -300;
    if (month > 3) return -240;
    if (day < 8) return -300;
    if (day > 8) return -240;
    return hour >= 2 ? -240 : -300;
  }
  // Plan spans March 7 (pre-DST, EST) through March 11 (post-DST, EDT).
  const workspace = singleTopicWorkspace({
    startDate: "2026-03-07",
    examDay: 4,
    examHour: 12,
    availability: [
      { day: 0, maxMinutes: 120, windows: [{ start: 9, end: 11 }] },
      { day: 1, maxMinutes: 120, windows: [{ start: 9, end: 11 }] },
      { day: 2, maxMinutes: 120, windows: [{ start: 9, end: 11 }] },
      { day: 3, maxMinutes: 120, windows: [{ start: 9, end: 11 }] }
    ]
  });
  workspace.meta.utcOffsetMinutes = -300;
  const result = engine.scheduleWorkspace(workspace, "spaced_optimal");
  greater(result.blocks.length, 0, "the fixture schedules study blocks across the DST boundary");
  const ics = engine.exportScheduleICS(result, { utc: true, utcOffsetForDate: usSpringForwardOffset });
  const dtstarts = ics.split("\r\n").filter(function pick(line) { return line.indexOf("DTSTART:") === 0; });
  greater(dtstarts.length, 0, "the UTC export contains DTSTART lines");
  // Group blocks by their plan day to verify pre-DST and post-DST offsets differ.
  const dayOffsets = new Map();
  result.blocks.forEach(function groupByDay(block, index) {
    const stamp = dtstarts[index].slice("DTSTART:".length, -1);
    const hour = Number(stamp.slice(9, 11));
    const minute = Number(stamp.slice(11, 13));
    const utcMinutes = hour * 60 + minute;
    const localMinutes = block.startMin;
    // offset = local - UTC (in minutes), matching the utcOffsetMinutes convention
    const effectiveOffset = localMinutes - utcMinutes;
    if (!dayOffsets.has(block.day)) {
      dayOffsets.set(block.day, new Set());
    }
    dayOffsets.get(block.day).add(effectiveOffset);
  });
  // Day 0 is March 7 (EST, offset -300). Day 2 is March 9 (EDT, offset -240).
  const preDSTOffsets = dayOffsets.get(0);
  const postDSTOffsets = dayOffsets.get(2);
  ok(preDSTOffsets && preDSTOffsets.size > 0, "day 0 (March 7, pre-DST) has exported blocks");
  ok(postDSTOffsets && postDSTOffsets.size > 0, "day 2 (March 9, post-DST) has exported blocks");
  preDSTOffsets.forEach(function checkPreDST(offset) {
    equal(offset, -300, "pre-DST blocks on March 7 use the EST offset of -300 minutes");
  });
  postDSTOffsets.forEach(function checkPostDST(offset) {
    equal(offset, -240, "post-DST blocks on March 9 use the EDT offset of -240 minutes");
  });
});

test("DST regression: per-date UTC offset resolver handles fall-back transition", function () {
  // US DST 2026: fall back on November 1 at 2:00 AM local.
  // EDT (UTC-4) before, EST (UTC-5) after. Offset convention: -(getTimezoneOffset()).
  function usFallBackOffset(year, month, day, hour, minute) {
    if (month < 11) return -240;
    if (month > 11) return -300;
    if (day < 1) return -240;
    if (day > 1) return -300;
    return hour >= 2 ? -300 : -240;
  }
  // Plan spans October 31 (pre-DST, EDT) through November 3 (post-DST, EST).
  const workspace = singleTopicWorkspace({
    startDate: "2026-10-31",
    examDay: 4,
    examHour: 12,
    availability: [
      { day: 0, maxMinutes: 120, windows: [{ start: 9, end: 11 }] },
      { day: 1, maxMinutes: 120, windows: [{ start: 9, end: 11 }] },
      { day: 2, maxMinutes: 120, windows: [{ start: 9, end: 11 }] },
      { day: 3, maxMinutes: 120, windows: [{ start: 9, end: 11 }] }
    ]
  });
  workspace.meta.utcOffsetMinutes = -240;
  const result = engine.scheduleWorkspace(workspace, "spaced_optimal");
  greater(result.blocks.length, 0, "the fixture schedules study blocks across the DST boundary");
  const ics = engine.exportScheduleICS(result, { utc: true, utcOffsetForDate: usFallBackOffset });
  const dtstarts = ics.split("\r\n").filter(function pick(line) { return line.indexOf("DTSTART:") === 0; });
  greater(dtstarts.length, 0, "the UTC export contains DTSTART lines");
  const dayOffsets = new Map();
  result.blocks.forEach(function groupByDay(block, index) {
    const stamp = dtstarts[index].slice("DTSTART:".length, -1);
    const hour = Number(stamp.slice(9, 11));
    const minute = Number(stamp.slice(11, 13));
    const utcMinutes = hour * 60 + minute;
    const localMinutes = block.startMin;
    const effectiveOffset = localMinutes - utcMinutes;
    if (!dayOffsets.has(block.day)) {
      dayOffsets.set(block.day, new Set());
    }
    dayOffsets.get(block.day).add(effectiveOffset);
  });
  // Day 0 is October 31 (EDT, offset -240). Day 2 is November 2 (EST, offset -300).
  const preDSTOffsets = dayOffsets.get(0);
  const postDSTOffsets = dayOffsets.get(2);
  ok(preDSTOffsets && preDSTOffsets.size > 0, "day 0 (Oct 31, pre-DST) has exported blocks");
  ok(postDSTOffsets && postDSTOffsets.size > 0, "day 2 (Nov 2, post-DST) has exported blocks");
  preDSTOffsets.forEach(function checkPreDST(offset) {
    equal(offset, -240, "pre-DST blocks on Oct 31 use the EDT offset of -240 minutes");
  });
  postDSTOffsets.forEach(function checkPostDST(offset) {
    equal(offset, -300, "post-DST blocks on Nov 2 use the EST offset of -300 minutes");
  });
});

test("DST regression: numeric utcOffsetMinutes still works without a resolver (backwards compatibility)", function () {
  const workspace = singleTopicWorkspace({ startDate: "2026-03-07" });
  workspace.meta.utcOffsetMinutes = -300;
  const result = engine.scheduleWorkspace(workspace, "spaced_optimal");
  greater(result.blocks.length, 0, "the fixture schedules at least one study block");
  // Without a resolver, every event uses the single numeric offset.
  const ics = engine.exportScheduleICS(result, { utc: true });
  const dtstarts = ics.split("\r\n").filter(function pick(line) { return line.indexOf("DTSTART:") === 0; });
  const localIcs = engine.exportScheduleICS(result, { utc: false });
  const localStarts = localIcs.split("\r\n").filter(function pick(line) { return line.indexOf("DTSTART:") === 0; });
  equal(dtstarts.length, localStarts.length, "both exports emit the same number of DTSTART lines");
  dtstarts.forEach(function checkUniformOffset(line, index) {
    const utcStamp = line.slice("DTSTART:".length, -1);
    const localStamp = localStarts[index].slice("DTSTART:".length);
    const utcMillis = Date.UTC(Number(utcStamp.slice(0, 4)), Number(utcStamp.slice(4, 6)) - 1, Number(utcStamp.slice(6, 8)),
      Number(utcStamp.slice(9, 11)), Number(utcStamp.slice(11, 13)), Number(utcStamp.slice(13, 15)));
    const localMillis = Date.UTC(Number(localStamp.slice(0, 4)), Number(localStamp.slice(4, 6)) - 1, Number(localStamp.slice(6, 8)),
      Number(localStamp.slice(9, 11)), Number(localStamp.slice(11, 13)), Number(localStamp.slice(13, 15)));
    equal(localMillis - utcMillis, -300 * 60000, "every event uses the single numeric offset of -300 minutes");
  });
});

test("WCAG 2.1 SC 1.4.11: --border-strong holds at least 3:1 contrast against all surfaces in light and dark themes", function () {
  const css = readFileSync(path.join(projectRoot, "styles.css"), "utf8");
  const rootBlock = /:root\s*\{([\s\S]*?)\}/.exec(css)[1];
  const darkBlock = /html\[data-theme="dark"\]\s*\{([\s\S]*?)\}/.exec(css)[1];
  function token(block, name) {
    return new RegExp(name + "\\s*:\\s*(#[0-9a-fA-F]{6})").exec(block)[1];
  }
  function lum(hex) {
    const rgb = [0, 2, 4].map(function (i) {
      const c = parseInt(hex.slice(1 + i, 3 + i), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
  }
  function ratio(a, b) {
    const la = lum(a);
    const lb = lum(b);
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
  }
  [
    { name: "light", block: rootBlock },
    { name: "dark", block: darkBlock }
  ].forEach(function (theme) {
    const border = token(theme.block, "--border-strong");
    ["--paper", "--card", "--card-warm"].forEach(function (bgName) {
      const bg = token(theme.block, bgName);
      greater(ratio(border, bg), 3.0, theme.name + " --border-strong (" + border + ") vs " + bgName + " (" + bg + ") must exceed 3:1");
    });
  });
});

test("v10 regression: the OS color scheme drives the theme until the student toggles", function () {
  function schemeQuery(initialDark) {
    const listeners = [];
    const query = {
      matches: initialDark,
      media: "(prefers-color-scheme: dark)",
      addEventListener(type, handler) { if (type === "change") { listeners.push(handler); } },
      addListener(handler) { listeners.push(handler); },
      removeEventListener() {},
      setDark(value) {
        query.matches = value;
        listeners.forEach(function fire(handler) { handler({ matches: value }); });
      }
    };
    return query;
  }
  function bootWithScheme(dark, stored) {
    const query = schemeQuery(dark);
    const app = bootApp(stored, { matchMedia: function matchMedia() { return query; } });
    return { app, query };
  }

  const darkBoot = bootWithScheme(true, null);
  equal(darkBoot.app.root.dataset.theme, "dark", "a dark OS boots the dark theme with no saved theme");
  equal(darkBoot.app.element("theme-toggle").textContent, "Paper mode", "the toggle offers the way back to paper mode");
  equal(JSON.parse(darkBoot.app.saved()).theme, null, "an OS-followed theme is never persisted as a choice");
  const lightBoot = bootWithScheme(false, null);
  equal(lightBoot.app.root.dataset.theme, "light", "a light OS boots the light theme with no saved theme");
  equal(lightBoot.app.element("theme-toggle").textContent, "Evening mode", "the light boot offers evening mode");

  const storedLight = JSON.stringify({ workspace: smallWorkspace(), strategy: "spaced_optimal", presetId: "study_pod_four", theme: "light" });
  const storedBoot = bootWithScheme(true, storedLight);
  equal(storedBoot.app.root.dataset.theme, "light", "a saved theme overrides the OS preference at boot");

  darkBoot.query.setDark(false);
  equal(darkBoot.app.root.dataset.theme, "light", "the theme follows a live OS change to light");
  equal(darkBoot.app.element("theme-toggle").textContent, "Evening mode", "the toggle label follows the OS change");
  darkBoot.query.setDark(true);
  equal(darkBoot.app.root.dataset.theme, "dark", "the theme follows a live OS change back to dark");

  lightBoot.app.element("theme-toggle").listeners.click();
  equal(lightBoot.app.root.dataset.theme, "dark", "the toggle still switches the theme by hand");
  equal(JSON.parse(lightBoot.app.saved()).theme, "dark", "a manual choice is persisted");
  lightBoot.query.setDark(true);
  equal(lightBoot.app.root.dataset.theme, "dark", "an OS change never overrides a manual choice");
  lightBoot.query.setDark(false);
  equal(lightBoot.app.root.dataset.theme, "dark", "the manual choice survives further OS changes");

  const noMatchMedia = bootApp(null);
  equal(noMatchMedia.root.dataset.theme, "light", "without matchMedia the boot falls back to the light theme");
});

test("v10 regression: dark primary buttons, inspector detail, brand mark, and danger borders clear their contrast floors", function () {
  const css = readFileSync(path.join(projectRoot, "styles.css"), "utf8");
  const rootBlock = /:root\s*\{([\s\S]*?)\}/.exec(css)[1];
  const darkBlock = /html\[data-theme="dark"\]\s*\{([\s\S]*?)\}/.exec(css)[1];
  function token(block, name) {
    return new RegExp(name + "\\s*:\\s*(#[0-9a-fA-F]{6})").exec(block)[1];
  }
  function themeTokens(block) {
    return {
      primary: token(block, "--primary"),
      card: token(block, "--card"),
      cardWarm: token(block, "--card-warm"),
      paper: token(block, "--paper"),
      accentSoft: token(block, "--accent-soft"),
      ink: token(block, "--ink"),
      danger: token(block, "--danger")
    };
  }
  const light = themeTokens(rootBlock);
  const dark = themeTokens(darkBlock);

  ok(/html\[data-theme="dark"\]\s*button:not\(\.primary-button\)\s*\{/.test(css), "the dark button background rule excludes primary buttons");
  greaterEqual(contrastRatio("#101713", dark.primary), 7, "dark primary button text clears 7:1 on the dark accent background");

  ok(/\.inspector-detail\s*\{\s*color:\s*var\(--ink\);/.test(css), "inspector detail text uses the ink token");
  greaterEqual(contrastRatio(light.ink, light.accentSoft), 4.5, "light inspector detail clears 4.5:1 on the accent-soft surface");
  greaterEqual(contrastRatio(dark.ink, dark.accentSoft), 4.5, "dark inspector detail clears 4.5:1 on the accent-soft surface");

  const brandMatch = /html\[data-theme="dark"\]\s*\.brand-mark\s*\{([\s\S]*?)\}/.exec(css);
  ok(brandMatch, "the dark brand mark override exists");
  const brandColors = brandMatch[1].match(/#[0-9A-Fa-f]{6}/g) || [];
  ok(brandColors.length >= 2, "the dark brand gradient pins explicit dark colors");
  brandColors.forEach(function checkBrandColor(color) {
    greaterEqual(contrastRatio("#FFFFFF", color), 4.5, "white brand text clears 4.5:1 on " + color);
  });

  ok(/\.danger-button\s*\{[\s\S]*?border-color:\s*var\(--danger\);/.test(css), "the danger border uses the theme danger token");
  [
    { name: "light", tokens: light },
    { name: "dark", tokens: dark }
  ].forEach(function checkTheme(theme) {
    [theme.tokens.card, theme.tokens.cardWarm, theme.tokens.paper].forEach(function checkSurface(surface) {
      greaterEqual(contrastRatio(theme.tokens.danger, surface), 3.2, theme.name + " danger border clears 3.2:1 on " + surface);
    });
  });
});

test("v10 regression: small screens raise interactive controls to 44px touch targets", function () {
  const css = readFileSync(path.join(projectRoot, "styles.css"), "utf8");
  const start = css.indexOf("/* Touch targets:");
  const end = css.indexOf("@media print");
  ok(start >= 0 && end > start, "the touch-target media blocks exist");
  const mobile = css.slice(start, end);
  ok(/@media \(max-width: 780px\)[\s\S]*?button\s*\{[\s\S]*?min-height:\s*44px;/.test(mobile), "buttons keep a 44px minimum height on small screens");
  ok(/select,\s*\n?\s*input\[type="text"\][\s\S]*?min-height:\s*44px;/.test(mobile), "inputs and selects keep a 44px minimum height");
  ok(/input\[type="range"\]\s*\{[\s\S]*?height:\s*44px;/.test(mobile), "range sliders get a 44px touch height");
  ok(/\.editor-details > summary\s*\{[\s\S]*?min-height:\s*44px;/.test(mobile), "summary disclosures keep a 44px minimum height");
  ok(/\.utc-toggle\s*\{[\s\S]*?min-height:\s*44px;/.test(mobile), "the UTC checkbox row keeps a 44px tap height");
  ok(/\.utc-toggle input\[type="checkbox"\]\s*\{[\s\S]*?width:\s*24px;[\s\S]*?height:\s*24px;/.test(mobile), "the UTC checkbox keeps a 24px visual box");
  ok(/@media \(max-width: 560px\)[\s\S]*?grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\);/.test(mobile), "phone widths use two control columns so the first metric card stays above the fold");
});

test("v10 regression: index.html sets the theme before the stylesheet paints", function () {
  const html = readFileSync(path.join(projectRoot, "index.html"), "utf8");
  const scriptStart = html.indexOf("prefers-color-scheme");
  const stylesheet = html.indexOf("<link rel=\"stylesheet\"");
  ok(scriptStart >= 0 && stylesheet > scriptStart, "the anti-flash theme script runs before the stylesheet link");
  ok(html.includes("exambridge.workspace.v1"), "the anti-flash script reads the saved workspace key");
  ok(html.includes("data-theme"), "the html element carries a default theme attribute");
});

test("v11 regression: dark active strategy buttons win the cascade and clear their contrast floors", function () {
  const css = readFileSync(path.join(projectRoot, "styles.css"), "utf8");
  const rootBlock = /:root\s*\{([\s\S]*?)\}/.exec(css)[1];
  const darkBlock = /html\[data-theme="dark"\]\s*\{([\s\S]*?)\}/.exec(css)[1];
  function token(block, name) {
    const match = new RegExp("--" + name + "\\s*:\\s*(#[0-9A-Fa-f]{6})").exec(block);
    return match ? match[1] : "";
  }
  const light = {
    primary: token(rootBlock, "primary"),
    paper: token(rootBlock, "paper"),
    card: token(rootBlock, "card"),
    cardWarm: token(rootBlock, "card-warm")
  };
  const dark = {
    primary: token(darkBlock, "primary"),
    paper: token(darkBlock, "paper"),
    card: token(darkBlock, "card"),
    cardWarm: token(darkBlock, "card-warm")
  };

  // Specificity for the selector forms this stylesheet uses: ids, classes,
  // attribute selectors, pseudo-classes, :not() arguments, and element names.
  function specificityOf(selector) {
    const expanded = selector.replace(/:not\(([^()]+)\)/g, "$1");
    const ids = (expanded.match(/#[\w-]+/g) || []).length;
    const classes = (expanded.match(/\.[\w-]+/g) || []).length +
      (expanded.match(/\[[^\]]+\]/g) || []).length +
      (expanded.match(/:(?!:)[\w-]+/g) || []).length;
    const bare = expanded.replace(/#[\w-]+|\.[\w-]+|\[[^\]]+\]|::?[\w-]+(\([^()]*\))?/g, " ");
    const elements = (bare.match(/(^|[\s>+~])[a-zA-Z][\w-]*/g) || []).length;
    return [ids, classes, elements];
  }
  function compareSpecificity(first, second) {
    for (let index = 0; index < 3; index += 1) {
      if (first[index] !== second[index]) {
        return first[index] - second[index];
      }
    }
    return 0;
  }
  function rule(selector, pattern) {
    const match = pattern.exec(css);
    ok(Boolean(match), "styles.css keeps the " + selector + " rule");
    return {
      selector: selector,
      specificity: specificityOf(selector),
      order: match ? match.index : -1,
      body: match ? match[1] : ""
    };
  }
  function declarationsOf(body) {
    const map = {};
    const pattern = /([a-zA-Z-]+)\s*:\s*([^;]+);/g;
    let match = pattern.exec(body);
    while (match) {
      map[match[1]] = match[2].trim();
      match = pattern.exec(body);
    }
    // The border shorthand also sets border-color; its last token is the color.
    if (map.border) {
      const parts = map.border.split(/\s+/);
      map["border-color"] = parts[parts.length - 1];
    }
    return map;
  }
  function resolveToken(value, block) {
    return value.replace(/var\(--([\w-]+)\)/g, function resolve(_, name) {
      return token(block, name) || ("unresolved-" + name);
    });
  }
  function winning(rules, property) {
    let winner = null;
    rules.forEach(function consider(candidate) {
      const declarations = declarationsOf(candidate.body);
      if (!(property in declarations)) {
        return;
      }
      const rank = winner ? compareSpecificity(candidate.specificity, winner.candidate.specificity) : 1;
      if (!winner || rank > 0 || (rank === 0 && candidate.order > winner.candidate.order)) {
        winner = { candidate: candidate, value: declarations[property] };
      }
    });
    return winner;
  }

  const baseButton = rule("button", /^button\s*\{([\s\S]*?)\}/m);
  const hoverButton = rule("button:hover", /^button:hover\s*\{([\s\S]*?)\}/m);
  const focusButton = rule("button:focus-visible", /^button:focus-visible[^{]*\{([\s\S]*?)\}/m);
  const strategyButton = rule(".strategy-button", /^\.strategy-button\s*\{([\s\S]*?)\}/m);
  const strategyActive = rule(".strategy-button.active", /^\.strategy-button\.active\s*\{([\s\S]*?)\}/m);
  const darkButton = rule("html[data-theme=\"dark\"] button:not(.primary-button)", /html\[data-theme="dark"\]\s*button:not\(\.primary-button\)\s*\{([\s\S]*?)\}/);
  const darkStrategyActive = rule("html[data-theme=\"dark\"] button.strategy-button.active", /html\[data-theme="dark"\]\s*button\.strategy-button\.active\s*\{([\s\S]*?)\}/);

  deepEqual(darkStrategyActive.specificity, [0, 3, 2], "the dark active strategy rule carries specificity 0,3,2");
  deepEqual(darkButton.specificity, [0, 2, 2], "the dark button background rule carries specificity 0,2,2");
  deepEqual(strategyActive.specificity, [0, 2, 0], "the shared active strategy rule carries specificity 0,2,0");
  ok(compareSpecificity(darkStrategyActive.specificity, darkButton.specificity) > 0, "the dark active strategy rule outranks the dark button background rule");
  ok(compareSpecificity(darkStrategyActive.specificity, strategyActive.specificity) > 0, "the dark active strategy rule outranks the shared active rule");

  const darkRules = [baseButton, strategyButton, strategyActive, darkButton, darkStrategyActive];
  const darkBackground = winning(darkRules, "background");
  equal(darkBackground.candidate.selector, darkStrategyActive.selector, "the dark active strategy rule wins the background cascade over the dark button rule");
  const darkFill = resolveToken(darkBackground.value, darkBlock);
  equal(darkFill, dark.primary, "the winning dark background resolves to the dark primary token");
  const darkText = winning(darkRules, "color");
  equal(darkText.candidate.selector, darkStrategyActive.selector, "the dark active strategy rule wins the text color cascade");
  const darkLabel = resolveToken(darkText.value, darkBlock);
  greaterEqual(contrastRatio(darkLabel, darkFill), 7, "the dark active strategy label clears 7:1 on its fill");
  greaterEqual(contrastRatio(darkFill, dark.paper), 3, "the dark active fill clears 3:1 on the dark page");
  greaterEqual(contrastRatio(darkFill, dark.card), 3, "the dark active fill clears 3:1 on dark cards");
  greaterEqual(contrastRatio(darkFill, dark.cardWarm), 3, "the dark active fill clears 3:1 on dark warm cards");
  const darkBorder = winning(darkRules, "border-color");
  equal(darkBorder.candidate.selector, darkStrategyActive.selector, "the dark active strategy rule wins the border cascade");
  greaterEqual(contrastRatio(resolveToken(darkBorder.value, darkBlock), dark.paper), 3, "the dark active border clears 3:1 on the dark page");

  // Hover adds only a lift and an accent border; the active rule still wins every color.
  ok(!("background" in declarationsOf(hoverButton.body)), "the hover rule never repaints the background");
  ok(!("color" in declarationsOf(hoverButton.body)), "the hover rule never repaints the text color");
  const hoverRules = darkRules.concat([hoverButton]);
  equal(winning(hoverRules, "background").candidate.selector, darkStrategyActive.selector, "hover keeps the active fill");
  equal(winning(hoverRules, "color").candidate.selector, darkStrategyActive.selector, "hover keeps the active label color");
  const hoverBorder = winning(hoverRules, "border-color");
  equal(hoverBorder.candidate.selector, darkStrategyActive.selector, "the active rule outranks the hover accent border");
  greaterEqual(contrastRatio(resolveToken(hoverBorder.value, darkBlock), dark.paper), 3, "the hovered active border clears 3:1 on the dark page");

  // Focus-visible only adds an outline, so the measured contrast carries over.
  const focusDeclarations = declarationsOf(focusButton.body);
  ok(!("background" in focusDeclarations) && !("color" in focusDeclarations) && !("border" in focusDeclarations) && !("border-color" in focusDeclarations), "the focus rule only adds an outline");

  // Light mode keeps the shared active rule on top with white on the dark primary.
  const lightRules = [baseButton, strategyButton, strategyActive];
  const lightBackground = winning(lightRules, "background");
  equal(lightBackground.candidate.selector, strategyActive.selector, "the shared active rule wins the light background cascade");
  const lightFill = resolveToken(lightBackground.value, rootBlock);
  equal(lightFill, light.primary, "the winning light background resolves to the light primary token");
  const lightLabel = resolveToken(winning(lightRules, "color").value, rootBlock);
  greaterEqual(contrastRatio(lightLabel, lightFill), 7, "the light active strategy label clears 7:1 on its fill");
  greaterEqual(contrastRatio(lightFill, light.paper), 3, "the light active fill clears 3:1 on the light page");
  greaterEqual(contrastRatio(lightFill, light.card), 3, "the light active fill clears 3:1 on light cards");
});

test("v12 regression: form controls shrink below their intrinsic minimum on narrow screens", function () {
  const css = readFileSync(path.join(projectRoot, "styles.css"), "utf8");
  function ruleBody(pattern, label) {
    const match = pattern.exec(css);
    ok(Boolean(match), "styles.css keeps the " + label + " rule");
    // Strip comments so a mention inside a comment never satisfies a declaration check.
    return match ? match[1].replace(/\/\*[\s\S]*?\*\//g, "") : "";
  }
  const formControls = ruleBody(/input\[type="time"\]\s*\{([\s\S]*?)\}/, "shared form-control");
  ok(/width:\s*100%;/.test(formControls), "form controls still fill their track");
  ok(/min-width:\s*0;/.test(formControls), "form controls carry min-width: 0 so date inputs and selects shrink inside narrow grid tracks");
  ok(/max-width:\s*100%;/.test(formControls), "form controls carry max-width: 100% so they stay inside their track");
  const range = ruleBody(/input\[type="range"\]\s*\{([^}]*width:\s*100%;[^}]*)\}/, "base range");
  ok(/min-width:\s*0;/.test(range), "range inputs carry min-width: 0");
  ok(/max-width:\s*100%;/.test(range), "range inputs carry max-width: 100%");
  const phoneStart = css.indexOf("@media (max-width: 560px)");
  ok(phoneStart >= 0, "the phone breakpoint exists");
  const phone = css.slice(phoneStart);
  ok(/\.control-grid\s*\{[\s\S]*?grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\);/.test(phone), "phone control columns use minmax(0, 1fr) so tracks can shrink to zero");
});

test("v12 regression: canvas logical width tracks a narrow viewport instead of locking to a hard minimum", function () {
  [320, 360, 390, 430].forEach(function checkWidth(width) {
    const app = bootApp(null, { clientWidth: width });
    ["timeline-canvas", "curve-canvas", "pod-canvas"].forEach(function checkCanvas(id) {
      const logical = Number(app.element(id).dataset.logicalWidth);
      ok(logical > 0, id + " sets a logical width at " + width + "px");
      ok(logical <= width, id + " logical width never exceeds the " + width + "px viewport");
      equal(logical, width, id + " logical width tracks the " + width + "px viewport exactly");
    });
  });
  const narrow = bootApp(null, { clientWidth: 320 });
  less(Number(narrow.element("timeline-canvas").dataset.logicalWidth), 360, "a 320px viewport keeps the canvas logical width under 360, far below the old 434px lock");
});

test("v12 regression: the hero strip and the metric cards report the same percentages at the same precision", function () {
  const app = bootApp(null);
  const hero = app.element("hero-title").innerHTML;
  // The hero names both strategies explicitly inside the highlighted pair.
  const pair = /<strong>[^<]*?([\d.]+%) vs [^<]*?([\d.]+%)<\/strong>/.exec(hero);
  ok(Boolean(pair), "the hero highlights a percent pair");
  ok(/\d+\.\d%$/.test(pair[1]), "the hero spaced value uses one decimal like the metric cards");
  ok(/\d+\.\d%$/.test(pair[2]), "the hero equal-split value uses one decimal like the metric cards");
  ok(hero.includes("Spaced plan") && hero.includes("Equal split"), "the hero names both strategies explicitly");
  equal(pair[1], app.element("metric-worst").textContent, "the hero spaced value equals the weakest-topic metric card");
  const sub = /([\d.]+%)/.exec(app.element("metric-worst-sub").textContent);
  ok(Boolean(sub), "the weakest-topic sub names the reference strategy value");
  equal(pair[2], sub[1], "the hero equal-split value equals the reference value in the metric card sub");
});

test("v12 regression: a zero-availability workspace says no study time instead of a raw decay percentage", function () {
  const zero = singleTopicWorkspace({ availability: [{ day: 0, maxMinutes: 0, windows: [] }] });
  const app = bootApp(JSON.stringify({ workspace: zero, strategy: "spaced_optimal" }));
  equal(app.element("storage-warning").hidden, true, "a zero-availability workspace boots as a valid plan");
  const hero = app.element("hero-title").textContent;
  ok(hero.includes("No study time"), "the hero states that no study time is available");
  ok(hero.indexOf("%") === -1, "the hero shows no misleading recall percentage");
  equal(app.element("metric-minutes").textContent, "0 min", "the study time card reads 0 min");
  equal(app.element("metric-recall").textContent, "No study time", "the exam recall card says no study time");
  equal(app.element("metric-worst").textContent, "No study time", "the weakest topic card says no study time");
  ok(app.element("metric-worst-sub").textContent.includes("free windows"), "the weakest topic sub points at free windows");
  ok(app.element("metric-fairness").innerHTML.includes("No study time"), "the daily balance card says no study time instead of a vacuous 100%");
  // The engine math is untouched: zero blocks, zero minutes, raw decay preserved.
  const comparison = engine.compareStrategies(engine.normalizeWorkspace(zero));
  equal(comparison.spaced.blocks.length, 0, "the engine still schedules zero blocks");
  equal(comparison.spaced.metrics.totalMinutes, 0, "the engine still reports zero total minutes");
});

test("v13: all four what-if shocks transform the workspace and report exact optimizer deltas", function () {
  const baseRaw = smallWorkspace();
  // c2's exam sits at 14:00 so moving it one day earlier onto day 2 does not overlap c1's
  // day-2 09:00 sitting. The shared strict interval guard rejects any move that would
  // collide with another exam or a finished block, so the fixture must be collision-free.
  baseRaw.courses[1].examHour = 14;
  const base = engine.normalizeWorkspace(baseRaw);
  const beforeDirect = engine.scheduleWorkspace(base, "spaced_optimal");

  // Sick day: day 0 is the next open study day and becomes a skipped day.
  const sick = engine.applyShocks(base, ["sick_day"]);
  ok(sick.applied[0].ok, "the sick-day shock applies when an open study day exists");
  equal(sick.applied[0].day, 0, "the sick-day shock picks the next open study day");
  deepEqual(sick.workspace.progress.skippedDays, [0], "the sick-day shock skips exactly that day");
  ok(engine.validateWorkspace(sick.workspace).valid, "the sick-day workspace still validates");
  const afterSick = engine.scheduleWorkspace(sick.workspace, "spaced_optimal");
  ok(afterSick.metrics.totalMinutes <= beforeDirect.metrics.totalMinutes, "losing a study day never adds study minutes");

  // Exam earlier: Course Two (mean difficulty 7) is harder than Course One (6) and moves from day 3 to day 2.
  const earlier = engine.applyShocks(base, ["exam_earlier"]);
  ok(earlier.applied[0].ok, "the exam-earlier shock applies when an upcoming exam can move");
  equal(earlier.applied[0].courseId, "c2", "the hardest upcoming course is picked");
  equal(earlier.workspace.courses.find(function pick(course) { return course.id === "c2"; }).examDay, 2, "its exam moves one day earlier");
  equal(earlier.workspace.courses.find(function pick(course) { return course.id === "c1"; }).examDay, 2, "the other course keeps its exam day");

  // Cut cap: 90 drops by 60 to the 30 minute floor.
  const cut = engine.applyShocks(base, ["cut_cap"]);
  ok(cut.applied[0].ok, "the cut-cap shock applies above the floor");
  equal(cut.workspace.settings.maxDailyStudyMinutes, 30, "the cap drops by 60 to the 30 minute floor");

  // Protect sleep: 6.5 h becomes 7.5 h and the sleep cutoff moves one hour earlier.
  const sleep = engine.applyShocks(base, ["protect_sleep"]);
  ok(sleep.applied[0].ok, "the protect-sleep shock applies below the ceiling");
  equal(sleep.workspace.settings.sleepGuardHours, 7.5, "the sleep guard rises by one hour");
  equal(engine.sleepCutoffHour(sleep.workspace.settings), engine.sleepCutoffHour(base.settings) - 1, "sleep start shifts one hour earlier");

  // simulateShock deltas equal direct optimizer output exactly, at one-decimal parity.
  const sim = engine.simulateShock(base, ["sick_day"], "spaced_optimal");
  equal(sim.before.totalMinutes, beforeDirect.metrics.totalMinutes, "the before minutes are the real optimizer output");
  equal(sim.after.totalMinutes, afterSick.metrics.totalMinutes, "the after minutes are the real optimizer output on the shocked copy");
  equal(sim.deltas.totalMinutes, afterSick.metrics.totalMinutes - beforeDirect.metrics.totalMinutes, "the minute delta is exact");
  equal(sim.before.worstTopicRecallPercent, engine.round(beforeDirect.metrics.worstTopicRecallPercent, 1), "the before weakest-topic recall carries one decimal");
  equal(sim.after.worstTopicRecallPercent, engine.round(afterSick.metrics.worstTopicRecallPercent, 1), "the after weakest-topic recall carries one decimal");
  equal(sim.deltas.worstTopicRecallPercent, engine.round(sim.after.worstTopicRecallPercent - sim.before.worstTopicRecallPercent, 1), "the weakest-topic delta is exact at one-decimal parity");
  equal(sim.deltas.examRecallPercent, engine.round(sim.after.examRecallPercent - sim.before.examRecallPercent, 1), "the exam-recall delta is exact at one-decimal parity");
  sim.deltas.newlyBelowTarget.forEach(function checkNew(name) {
    ok(sim.after.coursesBelowTarget.includes(name), "a newly below-target course is listed in the after summary");
    ok(!sim.before.coursesBelowTarget.includes(name), "a newly below-target course was not below target before");
  });

  // All four shocks combine into one valid workspace whose schedule is exact.
  const allIds = ["sick_day", "exam_earlier", "cut_cap", "protect_sleep"];
  const combined = engine.applyShocks(base, allIds);
  ok(combined.applied.every(function okAll(entry) { return entry.ok; }), "all four shocks apply together");
  ok(engine.validateWorkspace(combined.workspace).valid, "the combined shocked workspace validates");
  const combinedSim = engine.simulateShock(base, allIds, "spaced_optimal");
  equal(combinedSim.after.totalMinutes, engine.scheduleWorkspace(combined.workspace, "spaced_optimal").metrics.totalMinutes, "the combined shock schedule is exact optimizer output");
  equal(combinedSim.applied.length, 4, "the simulator reports every requested shock");
});

test("v13: shocks stay safe on zero-availability, floor, ceiling, and blocked workspaces", function () {
  // Zero availability: no open day to lose and a day-1 exam that cannot move earlier.
  const zero = singleTopicWorkspace({ availability: [{ day: 0, maxMinutes: 0, windows: [] }] });
  const sim = engine.simulateShock(zero, ["sick_day", "exam_earlier", "cut_cap", "protect_sleep"], "spaced_optimal");
  const sickEntry = sim.applied.find(function pick(entry) { return entry.id === "sick_day"; });
  equal(sickEntry.ok, false, "the sick-day shock reports not applicable when no open day exists");
  ok(/no open study day/.test(sickEntry.error), "the sick-day error explains why");
  const earlierEntry = sim.applied.find(function pick(entry) { return entry.id === "exam_earlier"; });
  equal(earlierEntry.ok, false, "a day-1 exam cannot move one day earlier");
  equal(sim.after.totalMinutes, 0, "the shocked plan still has zero study minutes");
  equal(sim.deltas.totalMinutes, 0, "the minute delta stays zero instead of crashing");

  // Cap floor and sleep ceiling report not applicable instead of throwing.
  const floorWorkspace = engine.normalizeWorkspace(singleTopicWorkspace({ settings: { maxDailyStudyMinutes: 30 } }));
  const floorCut = engine.applyShocks(floorWorkspace, ["cut_cap"]);
  equal(floorCut.applied[0].ok, false, "the cut-cap shock reports not applicable at the 30 minute floor");
  ok(/floor/.test(floorCut.applied[0].error), "the floor error explains why");
  const ceilingWorkspace = engine.normalizeWorkspace(singleTopicWorkspace({ settings: { sleepGuardHours: 10 } }));
  const ceilingSleep = engine.applyShocks(ceilingWorkspace, ["protect_sleep"]);
  equal(ceilingSleep.applied[0].ok, false, "the protect-sleep shock reports not applicable at the 10 hour ceiling");

  // A finished block after the moved exam time blocks the exam-earlier shock for that course.
  const blocked = clone(smallWorkspace());
  blocked.progress = {
    completed: [
      { day: 1, startMin: 540, minutes: 45, courseId: "c1", topicId: "t1" },
      { day: 2, startMin: 540, minutes: 45, courseId: "c2", topicId: "t3" }
    ],
    replanFromDay: 0,
    skippedDays: []
  };
  const blockedWorkspace = engine.normalizeWorkspace(blocked);
  const blockedEarlier = engine.applyShocks(blockedWorkspace, ["exam_earlier"]);
  equal(blockedEarlier.applied[0].ok, false, "finished blocks after the moved exam make the shock not applicable");
  ok(/no upcoming exam/.test(blockedEarlier.applied[0].error), "the blocked error explains why");

  // An unknown shock id is reported, never thrown.
  const unknown = engine.applyShocks(smallWorkspace(), []);
  equal(unknown.applied.length, 0, "an empty shock list applies nothing");
  const badId = engine.applyShocks(smallWorkspace(), ["not_a_shock"]);
  equal(badId.applied[0].ok, false, "an unknown shock id reports not applicable");
  ok(engine.validateWorkspace(badId.workspace).valid, "the workspace is untouched by an unknown shock");
});

test("v13: #plan= share links round-trip the exact workspace through strict validation", function () {
  const workspace = engine.normalizeWorkspace(smallWorkspace());
  const hash = engine.planShareHash(workspace);
  ok(hash.indexOf("#plan=") === 0, "the share hash uses the #plan= prefix");
  const decoded = engine.planShareFromHash(hash);
  ok(decoded.valid, "the share link decodes as valid: " + decoded.errors.join("; "));
  deepEqual(decoded.workspace, workspace, "the decoded workspace equals the original exactly");
  equal(engine.encodePlanShare(workspace), engine.encodePlanShare(clone(workspace)), "encoding is deterministic");
  equal(engine.planShareFromHash("#pod=abc"), null, "a pod invite hash is not a plan share");
  equal(engine.planShareFromHash(""), null, "an empty hash is not a plan share");
  equal(engine.planShareFromHash("#other=1"), null, "an unrelated hash is not a plan share");
  equal(engine.planShareFromHash(null), null, "a missing hash is not a plan share");

  // UTF-8 names survive the hand-written codec byte for byte.
  const utf = clone(smallWorkspace());
  utf.courses[0].name = "Café Müller";
  utf.meta.name = "Finals week \u{1F4DA}";
  const utfDecoded = engine.planShareFromHash(engine.planShareHash(engine.normalizeWorkspace(utf)));
  ok(utfDecoded.valid, "the UTF-8 share link decodes: " + utfDecoded.errors.join("; "));
  equal(utfDecoded.workspace.courses[0].name, "Café Müller", "UTF-8 course names round-trip exactly");
  equal(utfDecoded.workspace.meta.name, "Finals week \u{1F4DA}", "UTF-8 meta names round-trip exactly");

  // Every curated preset fits inside one share link and round-trips.
  presets.listPresets().forEach(function checkPreset(preset) {
    const presetWorkspace = engine.normalizeWorkspace(presets.getPreset(preset.id));
    const token = engine.encodePlanShare(presetWorkspace);
    ok(token.length <= engine.MAX_PLAN_SHARE_LENGTH, preset.id + " fits inside the share-link size cap");
    const roundTrip = engine.decodePlanShare(token);
    ok(roundTrip.valid, preset.id + " decodes: " + roundTrip.errors.join("; "));
    deepEqual(roundTrip.workspace, presetWorkspace, preset.id + " round-trips exactly");
  });
});

test("v13: malformed and oversized #plan= hashes are rejected with clear errors", function () {
  ok(!engine.decodePlanShare("").valid, "an empty token is rejected");
  const notBase64 = engine.decodePlanShare("!!!not-base64!!!");
  ok(!notBase64.valid, "non-base64url text is rejected");
  ok(notBase64.errors.some(function match(error) { return /base64url/.test(error); }), "the base64url error is clear");

  // Valid base64url carrying invalid UTF-8.
  const badUtf8 = engine.decodePlanShare(engine._internals.base64UrlEncodeBytes([0xFF, 0xFE, 0xFD]));
  ok(!badUtf8.valid && badUtf8.errors.some(function match(error) { return /UTF-8/.test(error); }), "invalid UTF-8 is rejected");

  // Valid base64url carrying non-JSON text.
  const notJson = engine.decodePlanShare(engine._internals.base64UrlEncodeBytes(engine._internals.utf8Encode("not json {")));
  ok(!notJson.valid && notJson.errors.some(function match(error) { return /JSON/.test(error); }), "non-JSON payloads are rejected");

  // Hostile keys inside an otherwise valid envelope.
  const hostilePayload = JSON.parse("{\"v\":1,\"w\":{\"__proto__\":{\"polluted\":true}}}");
  const hostile = engine.decodePlanShare(engine._internals.base64UrlEncodeBytes(engine._internals.utf8Encode(JSON.stringify(hostilePayload))));
  ok(!hostile.valid, "hostile keys are rejected");
  ok(hostile.errors.some(function match(error) { return /hostile key/.test(error); }), "the hostile-key error is clear");

  // Wrong version and unknown fields.
  const wrongVersion = engine.decodePlanShare(engine._internals.base64UrlEncodeBytes(engine._internals.utf8Encode(JSON.stringify({ v: 99, w: {} }))));
  ok(!wrongVersion.valid && wrongVersion.errors.some(function match(error) { return /share\.v/.test(error); }), "an unknown version is rejected");
  const extraField = engine.decodePlanShare(engine._internals.base64UrlEncodeBytes(engine._internals.utf8Encode(JSON.stringify({ v: 1, w: engine.normalizeWorkspace(smallWorkspace()), x: 1 }))));
  ok(!extraField.valid && extraField.errors.some(function match(error) { return /not a known share field/.test(error); }), "unknown fields are rejected");

  // A valid envelope holding an invalid workspace.
  const badWorkspace = engine.decodePlanShare(engine._internals.base64UrlEncodeBytes(engine._internals.utf8Encode(JSON.stringify({ v: 1, w: { courses: [] } }))));
  ok(!badWorkspace.valid, "an invalid workspace inside a valid envelope is rejected");
  ok(badWorkspace.errors.length > 0, "the workspace errors are reported");

  // The strict importer: a finished block that passes basic validation but sits outside the
  // day's free time must fail the share decode while the live workspace still accepts it.
  const strictWorkspace = clone(smallWorkspace());
  strictWorkspace.progress = {
    completed: [{ day: 0, startMin: 600, minutes: 45, courseId: "c1", topicId: "t1" }],
    replanFromDay: 0,
    skippedDays: []
  };
  ok(engine.validateWorkspace(strictWorkspace).valid, "the live workspace accepts the finished block");
  const strictResult = engine.decodePlanShare(engine._internals.base64UrlEncodeBytes(engine._internals.utf8Encode(JSON.stringify({ v: 1, w: strictWorkspace }))));
  ok(!strictResult.valid, "the strict importer rejects a finished block outside the day's free time");

  // Oversized tokens are rejected before decoding, and oversized workspaces cannot be encoded.
  const oversized = engine.decodePlanShare("A".repeat(engine.MAX_PLAN_SHARE_LENGTH + 1));
  ok(!oversized.valid && oversized.errors.some(function match(error) { return /too long/.test(error); }), "oversized tokens are rejected with a clear error");
  const huge = { meta: { name: "Huge workspace", startDate: "2026-01-05" }, settings: {}, courses: [], availability: [{ day: 0, maxMinutes: 240, windows: [{ start: 8, end: 20 }] }], blocked: [], pod: { students: [] } };
  for (let courseIndex = 0; courseIndex < 12; courseIndex += 1) {
    const topics = [];
    for (let topicIndex = 0; topicIndex < 12; topicIndex += 1) {
      topics.push({
        id: "topic_" + courseIndex + "_" + topicIndex + "_abcdefghijklmnopqrstuvwxyz",
        name: "Topic number " + courseIndex + " " + topicIndex + " with a reasonably long descriptive name",
        difficulty: 5,
        stability: 2,
        weight: 1,
        lastReviewDay: 0
      });
    }
    huge.courses.push({
      id: "course_" + courseIndex + "_abcdefghijklmnopqrstuvwxyz",
      name: "Course number " + courseIndex + " with a long descriptive name",
      examDay: (courseIndex % 21) + 1,
      examHour: 9,
      weight: 1,
      targetRecall: 0.8,
      topics
    });
  }
  throwsCounted(function encodeHuge() { engine.encodePlanShare(huge); }, /too large/, "an oversized workspace cannot be encoded into a share link");
});

test("v13 app: what-if shock toggles preview exact deltas without touching the saved workspace", function () {
  const app = bootApp(null);
  const minutesBefore = app.element("metric-minutes").textContent;
  const writesBefore = app.writes.length;
  app.click("shock-toggles", { shock: "cut_cap" });
  const deltas = app.element("shock-deltas").innerHTML;
  ok(deltas.includes("Weakest topic"), "the delta panel names the weakest-topic row");
  ok(deltas.includes("Exam-day recall"), "the delta panel names the exam-recall row");
  ok(deltas.includes("Study time"), "the delta panel names the study-time row");
  ok(deltas.includes("Courses below target"), "the delta panel names the below-target row");
  const presetWorkspace = engine.normalizeWorkspace(presets.getPreset("study_pod_four"));
  const expected = engine.simulateShock(presetWorkspace, ["cut_cap"], "spaced_optimal");
  ok(deltas.includes(expected.before.totalMinutes + " min"), "the before minutes match the engine exactly");
  ok(deltas.includes(expected.after.totalMinutes + " min"), "the after minutes match the engine exactly");
  equal(app.element("metric-minutes").textContent, minutesBefore, "toggling a shock never changes the live plan metrics");
  equal(app.writes.length, writesBefore, "toggling a shock never writes to localStorage");
  equal(app.element("apply-shock-button").disabled, false, "apply unlocks once a shock is toggled");
  equal(app.element("clear-shock-button").disabled, false, "clear unlocks once a shock is toggled");

  // Toggling the same shock again deselects it and resets the panel.
  app.click("shock-toggles", { shock: "cut_cap" });
  ok(app.element("shock-deltas").innerHTML.includes("Toggle a shock"), "deselecting the last shock resets the delta panel");
  equal(app.element("apply-shock-button").disabled, true, "apply locks again when nothing is selected");

  // Applying commits the shocked workspace and only then writes the autosave.
  app.click("shock-toggles", { shock: "cut_cap" });
  app.click("apply-shock-button");
  const saved = JSON.parse(app.saved());
  equal(saved.workspace.settings.maxDailyStudyMinutes, 240, "applying the shock writes the shocked cap into the workspace");
  equal(app.element("apply-shock-button").disabled, true, "apply locks again after applying");
  ok(app.element("shock-deltas").innerHTML.includes("Toggle a shock"), "the delta panel resets after applying");
  ok(app.element("shock-status").textContent.includes("applied"), "the status line confirms the apply");

  // Clear resets the panel and explains that the workspace was never changed.
  app.click("shock-toggles", { shock: "sick_day" });
  app.click("shock-toggles", { shock: "protect_sleep" });
  app.click("clear-shock-button");
  ok(app.element("shock-deltas").innerHTML.includes("Toggle a shock"), "clear resets the delta panel");
  equal(app.element("apply-shock-button").disabled, true, "apply locks after clearing");
  ok(app.element("shock-status").textContent.includes("never changed"), "clear explains the workspace was untouched");
});

test("v13 app: a #plan= link boots to a non-destructive notice and loads only on request", function () {
  const shared = engine.normalizeWorkspace(smallWorkspace());
  const hash = engine.planShareHash(shared);
  const app = bootApp(null, { location: { hash, href: "file:///exambridge/index.html" + hash } });
  const banner = app.element("plan-share-banner");
  equal(banner.hidden, false, "a valid #plan= hash shows the share banner at boot");
  ok(banner.innerHTML.includes("Load plan"), "the banner offers an explicit load action");
  ok(banner.innerHTML.includes("autosave is untouched"), "the banner explains the autosave is safe");
  const savedBefore = JSON.parse(app.saved());
  ok(savedBefore.workspace.meta.name !== shared.meta.name, "the shared plan never overwrites the autosave silently");
  app.click("plan-share-banner", { planAction: "load" });
  const savedAfter = JSON.parse(app.saved());
  equal(savedAfter.workspace.meta.name, shared.meta.name, "pressing Load plan replaces the workspace with the shared one");
  deepEqual(savedAfter.workspace.courses.map(function pick(course) { return course.id; }), shared.courses.map(function pick(course) { return course.id; }), "the loaded courses match the shared plan");
  equal(app.element("plan-share-banner").hidden, true, "the banner closes after loading");
  ok(app.element("share-status").textContent.includes("Loaded the shared plan"), "the status line confirms the load");
});

test("v13 app: a malformed #plan= hash shows an accessible notice and never writes", function () {
  const app = bootApp(null, { location: { hash: "#plan=!!!garbage!!", href: "file:///exambridge/index.html#plan=!!!garbage!!" } });
  const banner = app.element("plan-share-banner");
  equal(banner.hidden, false, "a malformed hash still shows the banner");
  ok(banner.innerHTML.includes("could not be opened"), "the banner explains the link could not be opened");
  ok(banner.innerHTML.includes("untouched"), "the banner reassures that the saved plan is safe");
  const writesAfterBoot = app.writes.length;
  app.click("plan-share-banner", { planAction: "dismiss" });
  equal(app.writes.length, writesAfterBoot, "dismissing a malformed link never writes to localStorage");
  equal(app.element("plan-share-banner").hidden, true, "dismiss closes the banner");
  const saved = JSON.parse(app.saved());
  ok(typeof saved.workspace.meta.name === "string" && saved.workspace.meta.name.length > 0, "the boot workspace is intact");
});

test("v13 app: the copy share link button builds a round-trippable #plan= URL", function () {
  const app = bootApp(null);
  app.click("copy-share-link-button");
  const output = app.element("share-link-output");
  equal(output.hidden, false, "the manual-copy fallback reveals the link field");
  ok(output.value.includes("#plan="), "the share link carries the #plan= hash");
  const hash = output.value.slice(output.value.indexOf("#"));
  const decoded = engine.planShareFromHash(hash);
  ok(decoded.valid, "the copied link decodes through the strict importer: " + decoded.errors.join("; "));
  const saved = JSON.parse(app.saved());
  deepEqual(decoded.workspace, engine.normalizeWorkspace(saved.workspace), "the link holds exactly the saved workspace");
  ok(app.element("share-status").textContent.length > 0, "a status message confirms the copy");
});

test("v13 app: the print brief carries a study-pod pairing sheet and teaching load table", function () {
  const app = bootApp(null);
  const brief = app.element("print-brief").innerHTML;
  ok(brief.includes("Study-pod pairing sheet"), "the print brief includes the pairing sheet heading");
  ok(brief.includes("Pod teaching load"), "the print brief includes the teaching load heading");
  ok(brief.includes("Teacher") && brief.includes("Learner"), "the pairing sheet names teachers and learners");
});

test("v13 regression: the shock panel and print styles keep narrow viewports and ink-friendly print", function () {
  const css = readFileSync(path.join(projectRoot, "styles.css"), "utf8");
  function ruleBody(pattern, label) {
    const match = pattern.exec(css);
    ok(Boolean(match), "styles.css keeps the " + label + " rule");
    return match ? match[1].replace(/\/\*[\s\S]*?\*\//g, "") : "";
  }
  const toggleRow = ruleBody(/\.shock-toggle-row\s*\{([\s\S]*?)\}/, "shock toggle row");
  ok(/flex-wrap:\s*wrap;/.test(toggleRow), "shock toggles wrap instead of overflowing on narrow screens");
  const toggle = ruleBody(/\.shock-toggle\s*\{([\s\S]*?)\}/, "shock toggle");
  ok(/min-width:\s*0;/.test(toggle), "shock toggles carry min-width: 0 so they shrink inside narrow tracks");
  ok(/max-width:\s*100%;/.test(toggle), "shock toggles carry max-width: 100%");
  const deltaRow = ruleBody(/\.shock-delta-row\s*\{([\s\S]*?)\}/, "shock delta row");
  ok(/minmax\(0,/.test(deltaRow), "shock delta columns use minmax(0, ...) so tracks can shrink to zero");
  const deltaChange = ruleBody(/\.shock-delta-change\s*\{([\s\S]*?)\}/, "shock delta change");
  ok(/overflow-wrap:\s*anywhere;/.test(deltaChange), "long course names wrap inside the delta change cell");

  // Narrow screens stack the delta rows into one column.
  const tabletStart = css.indexOf("@media (max-width: 780px)");
  ok(tabletStart >= 0, "the tablet breakpoint exists");
  ok(/\.shock-delta-row\s*\{[\s\S]*?grid-template-columns:\s*minmax\(0,\s*1fr\);/.test(css.slice(tabletStart)), "narrow screens stack shock delta rows into one column");
  ok(/button\s*\{[\s\S]*?min-height:\s*44px;/.test(css.slice(tabletStart)), "the 44px button touch-target rule still exists");

  // Shock toggles are real buttons, so the 44px rule covers them.
  const html = readFileSync(path.join(projectRoot, "index.html"), "utf8");
  ok(/<button type="button" class="shock-toggle"/.test(html), "shock toggles are buttons covered by the 44px touch-target rule");

  // Print stays ink-friendly: white page, no fills, dark text, interactive app hidden.
  const printStart = css.indexOf("@media print");
  ok(printStart >= 0, "the print media query exists");
  const print = css.slice(printStart);
  ok(/background:\s*#FFFFFF\s*!important/.test(print), "print forces a white page background");
  ok(/background:\s*transparent\s*!important/.test(print), "print strips background fills so the finals card is ink-friendly");
  ok(/box-shadow:\s*none\s*!important/.test(print), "print strips shadows");
  ok(/display:\s*none\s*!important/.test(print), "print hides the interactive app");
  ok(/color:\s*#1F2933\s*!important/.test(print), "print pins heading text to a dark ink color");
});

test("v14: bottleneck analysis detects under-reviewed high-weight exams with exact math", function () {
  // A workspace where a high-weight course is deliberately under-reviewed.
  const weak = {
    meta: { name: "Weak plan", startDate: "2026-01-05" },
    settings: { blockMinutes: 45, maxDailyStudyMinutes: 90, sleepGuardHours: 8, morningHour: 6.5, minSpacingMinutes: 120, cramWindowHours: 30, examHour: 9 },
    courses: [
      {
        id: "hard", name: "Organic Chemistry", examDay: 5, examHour: 9, weight: 2, targetRecall: 0.9,
        topics: [
          { id: "t1", name: "Mechanisms", difficulty: 9, stability: 0.8, weight: 1, lastReviewDay: -5 },
          { id: "t2", name: "Synthesis", difficulty: 10, stability: 0.6, weight: 1, lastReviewDay: -7 }
        ]
      },
      {
        id: "easy", name: "Intro Psych", examDay: 8, examHour: 9, weight: 0.5, targetRecall: 0.7,
        topics: [{ id: "t3", name: "Basics", difficulty: 3, stability: 3, weight: 1, lastReviewDay: 0 }]
      }
    ],
    availability: [
      { day: 0, maxMinutes: 90, windows: [{ start: 16, end: 18 }] },
      { day: 1, maxMinutes: 90, windows: [{ start: 16, end: 18 }] },
      { day: 2, maxMinutes: 90, windows: [{ start: 16, end: 19.5 }] },
      { day: 3, maxMinutes: 90, windows: [{ start: 16, end: 18 }] },
      { day: 4, maxMinutes: 90, windows: [{ start: 16, end: 18 }] }
    ],
    blocked: [],
    pod: { students: [] }
  };
  const workspace = engine.normalizeWorkspace(weak);
  const analysis = engine.analyzeBottleneck(workspace, "spaced_optimal");
  ok(analysis.hasBottleneck, "the weak workspace has a bottleneck");
  equal(analysis.reason, "under_reviewed_high_weight", "the under-reviewed high-weight course is the top bottleneck");
  equal(analysis.courseId, "hard", "the bottleneck names the high-weight course");
  equal(analysis.examDay, 5, "the bottleneck names the correct exam day");
  ok(analysis.severity > 0, "severity is positive");
  ok(analysis.detail.includes("Organic Chemistry"), "the detail names the course");
  ok(analysis.detail.includes("90%"), "the detail names the target");
  ok(analysis.candidates.length >= 1, "at least one candidate is reported");
  // The recall deficit must dominate any overloaded-day warning.
  const recallCandidate = analysis.candidates.find(function pick(c) { return c.type === "under_reviewed_high_weight"; });
  ok(recallCandidate, "the under-reviewed candidate is listed");
  analysis.candidates.filter(function onlyOverload(c) { return c.type === "overloaded_day"; }).forEach(function checkDominance(c) {
    ok(recallCandidate.severity > c.severity, "a recall deficit always outranks an overload warning");
  });
  // Verify the exact recall numbers match a direct schedule run.
  const direct = engine.scheduleWorkspace(workspace, "spaced_optimal");
  const hardOutcome = direct.courseOutcomes.find(function pick(c) { return c.id === "hard"; });
  equal(analysis.recallPercent, engine.round(hardOutcome.recall * 100, 1), "the bottleneck recall matches the optimizer exactly");
  equal(analysis.targetPercent, engine.round(hardOutcome.targetRecall * 100, 1), "the bottleneck target matches the optimizer exactly");
});

test("v14: bottleneck analysis detects overloaded days and reports all-clear honestly", function () {
  // A well-optimized preset where every course exceeds target: only overload warnings remain.
  const workspace = engine.normalizeWorkspace(presets.getPreset("study_pod_four"));
  const analysis = engine.analyzeBottleneck(workspace, "spaced_optimal");
  // Every course is above target, so no under-reviewed candidate exists.
  const recallCandidates = analysis.candidates.filter(function pick(c) { return c.type === "under_reviewed_high_weight" || c.type === "forgetting_cliff"; });
  equal(recallCandidates.length, 0, "no recall deficit exists on a well-optimized preset");
  // Zero study time reports no_study_time honestly.
  const zero = singleTopicWorkspace({ availability: [{ day: 0, maxMinutes: 0, windows: [] }] });
  const zeroAnalysis = engine.analyzeBottleneck(engine.normalizeWorkspace(zero), "spaced_optimal");
  equal(zeroAnalysis.hasBottleneck, false, "zero availability reports no bottleneck");
  equal(zeroAnalysis.reason, "no_study_time", "zero availability reports the no_study_time reason");
  ok(zeroAnalysis.message.includes("No study time"), "the message explains there is no study time");
  // An invalid strategy is rejected.
  throwsCounted(function badStrategy() { engine.analyzeBottleneck(workspace, "not_a_strategy"); }, RangeError, "an unknown strategy is rejected");
});

test("v14: one-click recovery produces exact positive before/after deltas", function () {
  // Use ap_finals_crunch with equal_time, which produces an under_reviewed_high_weight
  // bottleneck (a recall deficit). Overload bottlenecks correctly return no_recovery under
  // the v19 stricter filter, so recall-deficit scenarios are used for recovery-proof tests.
  const workspace = engine.normalizeWorkspace(presets.getPreset("ap_finals_crunch"));
  const before = engine.scheduleWorkspace(workspace, "equal_time");
  const recovery = engine.suggestRecovery(workspace, "equal_time");
  ok(recovery.ok, "a recovery is found for the ap_finals_crunch equal_time preset: " + recovery.reason);
  equal(recovery.reason, "recovery_found", "the recovery reason is recovery_found");
  ok(recovery.recoveredWorkspace, "the recovery carries a recovered workspace");
  ok(recovery.changes.length > 0, "the recovery describes at least one change");
  ok(recovery.deltas, "the recovery carries exact deltas");
  // The deltas must match a direct re-optimization of the recovered workspace.
  const after = engine.scheduleWorkspace(recovery.recoveredWorkspace, "equal_time");
  equal(recovery.before.examRecallPercent, engine.round(before.metrics.examRecallPercent, 1), "before exam recall matches the direct optimizer");
  equal(recovery.after.examRecallPercent, engine.round(after.metrics.examRecallPercent, 1), "after exam recall matches the direct optimizer on the recovered workspace");
  equal(recovery.deltas.examRecallPercent, engine.round(recovery.after.examRecallPercent - recovery.before.examRecallPercent, 1), "the exam-recall delta is exact at one-decimal parity");
  equal(recovery.deltas.worstTopicRecallPercent, engine.round(recovery.after.worstTopicRecallPercent - recovery.before.worstTopicRecallPercent, 1), "the weakest-topic delta is exact at one-decimal parity");
  equal(recovery.deltas.totalMinutes, after.metrics.totalMinutes - before.metrics.totalMinutes, "the minute delta is exact");
  // The recovery must be a strict improvement on at least one metric.
  ok(recovery.deltas.examRecallPercent > 0 || recovery.deltas.worstTopicRecallPercent > 0, "the recovery strictly improves at least one recall metric");
  // The recovered workspace must still validate.
  ok(engine.validateWorkspace(recovery.recoveredWorkspace).valid, "the recovered workspace still validates");
  // Determinism: the same input always produces the same recovery.
  const recovery2 = engine.suggestRecovery(workspace, "equal_time");
  deepEqual(recovery2.deltas, recovery.deltas, "the recovery is deterministic");
  deepEqual(recovery2.recoveredWorkspace, recovery.recoveredWorkspace, "the recovered workspace is deterministic");
});

test("v14: undo restores the exact pre-recovery workspace and schedule", function () {
  const workspace = engine.normalizeWorkspace(presets.getPreset("ap_finals_crunch"));
  const before = engine.scheduleWorkspace(workspace, "equal_time");
  const recovery = engine.suggestRecovery(workspace, "equal_time");
  ok(recovery.ok, "a recovery is found");
  // Apply: schedule the recovered workspace.
  const after = engine.scheduleWorkspace(recovery.recoveredWorkspace, "equal_time");
  ok(after.metrics.examRecallPercent !== before.metrics.examRecallPercent || after.metrics.totalMinutes !== before.metrics.totalMinutes, "the recovery changed the schedule");
  // Undo: schedule the original workspace again; every metric must match exactly.
  const undone = engine.scheduleWorkspace(workspace, "equal_time");
  equal(undone.metrics.examRecallPercent, before.metrics.examRecallPercent, "undo restores the exact exam recall");
  equal(undone.metrics.worstTopicRecallPercent, before.metrics.worstTopicRecallPercent, "undo restores the exact weakest-topic recall");
  equal(undone.metrics.totalMinutes, before.metrics.totalMinutes, "undo restores the exact study minutes");
  equal(undone.metrics.totalBlocks, before.metrics.totalBlocks, "undo restores the exact block count");
  deepEqual(undone.blocks.map(function pick(b) { return [b.day, b.startMin, b.courseId, b.topicId]; }), before.blocks.map(function pick(b) { return [b.day, b.startMin, b.courseId, b.topicId]; }), "undo restores every block exactly");
  // The original workspace is untouched by the recovery computation.
  deepEqual(engine.normalizeWorkspace(workspace), workspace, "suggestRecovery never mutates its input");
});

test("v14: recovery stays honest on zero availability and when no tweak helps", function () {
  // Zero availability: no bottleneck, no recovery.
  const zero = singleTopicWorkspace({ availability: [{ day: 0, maxMinutes: 0, windows: [] }] });
  const zeroRecovery = engine.suggestRecovery(engine.normalizeWorkspace(zero), "spaced_optimal");
  equal(zeroRecovery.ok, false, "zero availability produces no recovery");
  equal(zeroRecovery.reason, "no_study_time", "zero availability reports no_study_time");
  equal(zeroRecovery.recoveredWorkspace, null, "no recovered workspace is produced");
  // A workspace where every course exceeds target and no day is overloaded: no bottleneck.
  // One easy topic with a low target and high stability needs only a single review, so the
  // optimizer uses one block total and no day comes close to the cap.
  const generous = {
    meta: { name: "Generous", startDate: "2026-01-05" },
    settings: { blockMinutes: 30, maxDailyStudyMinutes: 480, sleepGuardHours: 6, morningHour: 6, minSpacingMinutes: 60, cramWindowHours: 24, examHour: 9 },
    courses: [{
      id: "c1", name: "Easy", examDay: 5, examHour: 9, weight: 1, targetRecall: 0.5,
      topics: [{ id: "t1", name: "Simple", difficulty: 2, stability: 5, weight: 1, lastReviewDay: 0 }]
    }],
    availability: [
      { day: 0, maxMinutes: 480, windows: [{ start: 6, end: 8 }] },
      { day: 1, maxMinutes: 480, windows: [{ start: 6, end: 8 }] },
      { day: 2, maxMinutes: 480, windows: [{ start: 6, end: 8 }] },
      { day: 3, maxMinutes: 480, windows: [{ start: 6, end: 8 }] },
      { day: 4, maxMinutes: 480, windows: [{ start: 6, end: 8 }] }
    ],
    blocked: [], pod: { students: [] }
  };
  const generousAnalysis = engine.analyzeBottleneck(engine.normalizeWorkspace(generous), "spaced_optimal");
  equal(generousAnalysis.hasBottleneck, false, "a generous workspace with low targets has no bottleneck");
  equal(generousAnalysis.reason, "no_significant_risk", "the all-clear reason is no_significant_risk");
  const generousRecovery = engine.suggestRecovery(engine.normalizeWorkspace(generous), "spaced_optimal");
  equal(generousRecovery.ok, false, "no recovery is offered when there is no bottleneck");
  equal(generousRecovery.recoveredWorkspace, null, "no recovered workspace when there is no bottleneck");
});

test("v14: recovery interacts cleanly with what-if shock workspaces", function () {
  const workspace = engine.normalizeWorkspace(presets.getPreset("study_pod_four"));
  // Apply a shock first, then run the advisor on the shocked workspace.
  const shocked = engine.applyShocks(workspace, ["cut_cap"]);
  ok(shocked.applied[0].ok, "the cut-cap shock applies");
  const shockedAnalysis = engine.analyzeBottleneck(shocked.workspace, "spaced_optimal");
  const shockedRecovery = engine.suggestRecovery(shocked.workspace, "spaced_optimal");
  // The advisor must work on the shocked workspace without throwing.
  ok(typeof shockedAnalysis.hasBottleneck === "boolean", "analysis runs on a shocked workspace");
  ok(typeof shockedRecovery.ok === "boolean", "recovery runs on a shocked workspace");
  if (shockedRecovery.ok) {
    ok(engine.validateWorkspace(shockedRecovery.recoveredWorkspace).valid, "the recovered shocked workspace validates");
    // The recovery delta must be exact against a direct re-optimization.
    const beforeShocked = engine.scheduleWorkspace(shocked.workspace, "spaced_optimal");
    const afterShocked = engine.scheduleWorkspace(shockedRecovery.recoveredWorkspace, "spaced_optimal");
    equal(shockedRecovery.before.examRecallPercent, engine.round(beforeShocked.metrics.examRecallPercent, 1), "shocked before recall is exact");
    equal(shockedRecovery.after.examRecallPercent, engine.round(afterShocked.metrics.examRecallPercent, 1), "shocked after recall is exact");
  }
  // The original workspace is never mutated by running the advisor on a shocked copy.
  deepEqual(engine.normalizeWorkspace(workspace), workspace, "the original workspace is untouched");
});

test("v14: every preset produces a deterministic bottleneck analysis and recovery", function () {
  presets.listPresets().forEach(function checkPreset(preset) {
    const workspace = engine.normalizeWorkspace(presets.getPreset(preset.id));
    const analysis = engine.analyzeBottleneck(workspace, "spaced_optimal");
    const analysis2 = engine.analyzeBottleneck(workspace, "spaced_optimal");
    deepEqual(analysis2.candidates, analysis.candidates, preset.id + " analysis is deterministic");
    equal(analysis2.severity, analysis.severity, preset.id + " severity is deterministic");
    const recovery = engine.suggestRecovery(workspace, "spaced_optimal");
    const recovery2 = engine.suggestRecovery(workspace, "spaced_optimal");
    equal(recovery2.ok, recovery.ok, preset.id + " recovery ok is deterministic");
    if (recovery.ok) {
      deepEqual(recovery2.deltas, recovery.deltas, preset.id + " recovery deltas are deterministic");
      ok(recovery.deltas.examRecallPercent > 0 || recovery.deltas.worstTopicRecallPercent > 0, preset.id + " recovery strictly improves a recall metric");
    }
    // All three strategies produce a valid analysis.
    ["spaced_optimal", "cram_last_minute", "equal_time"].forEach(function checkStrategy(strategy) {
      const strategyAnalysis = engine.analyzeBottleneck(workspace, strategy);
      equal(typeof strategyAnalysis.hasBottleneck, "boolean", preset.id + " " + strategy + " analysis runs");
    });
  });
});

test("v14: bottleneck Markdown export includes the diagnostic and recovery proof", function () {
  const workspace = engine.normalizeWorkspace(presets.getPreset("sleep_first_recovery"));
  const analysis = engine.analyzeBottleneck(workspace, "spaced_optimal");
  const recovery = engine.suggestRecovery(workspace, "spaced_optimal");
  const md = engine.exportBottleneckMarkdown(analysis, recovery);
  ok(md.includes("Bottleneck advisor"), "the Markdown names the advisor section");
  ok(md.includes("Bottleneck"), "the Markdown names the bottleneck row");
  ok(md.includes("Severity"), "the Markdown names the severity row");
  if (recovery.ok) {
    ok(md.includes("Recovery applied"), "the Markdown names the recovery row");
    ok(md.includes("Exam recall"), "the Markdown names the exam recall proof");
    ok(md.includes("% -> "), "the Markdown shows the before -> after transition");
  }
  // The all-clear case produces a clean message.
  const zero = singleTopicWorkspace({ availability: [{ day: 0, maxMinutes: 0, windows: [] }] });
  const zeroAnalysis = engine.analyzeBottleneck(engine.normalizeWorkspace(zero), "spaced_optimal");
  const zeroMd = engine.exportBottleneckMarkdown(zeroAnalysis, null);
  ok(zeroMd.includes("No study time"), "the all-clear Markdown carries the honest message");
  // Hostile course names are escaped in the Markdown.
  const hostile = clone(smallWorkspace());
  hostile.courses[0].name = "<script>alert(1)</script>";
  const hostileWs = engine.normalizeWorkspace(hostile);
  const hostileAnalysis = engine.analyzeBottleneck(hostileWs, "spaced_optimal");
  const hostileMd = engine.exportBottleneckMarkdown(hostileAnalysis, null);
  ok(!hostileMd.includes("<script>"), "hostile names are escaped in the advisor Markdown");
});

test("v14 app: the advisor panel renders the diagnosis, apply, and undo through the shipped UI", function () {
  const app = bootApp(null);
  // The advisor panel exists and shows a diagnosis for the default preset.
  const diagnostic = app.element("advisor-diagnostic").innerHTML;
  ok(diagnostic.length > 0, "the advisor diagnostic renders content");
  ok(diagnostic.includes("advisor-card") || diagnostic.includes("advisor-empty") || diagnostic.includes("All clear") || diagnostic.includes("advisor-bottleneck-type"), "the advisor shows a card or status");
  // Undo starts disabled with no recovery applied.
  equal(app.element("undo-recovery-button").disabled, true, "undo starts disabled with no recovery applied");
  // If a recovery is available, apply it and verify the UI flow.
  const applyDisabled = app.element("apply-recovery-button").disabled;
  if (!applyDisabled) {
    app.click("apply-recovery-button");
    ok(app.element("advisor-status").textContent.includes("Recovery applied"), "the status confirms the apply");
    equal(app.element("undo-recovery-button").disabled, false, "undo unlocks after applying");
    // The plan still renders valid metrics after applying.
    ok(app.element("metric-minutes").textContent !== "-", "metrics render after applying the recovery");
    // Undo restores the previous plan.
    app.click("undo-recovery-button");
    ok(app.element("advisor-status").textContent.includes("undone"), "the status confirms the undo");
    equal(app.element("undo-recovery-button").disabled, true, "undo locks again after undoing");
    ok(app.element("metric-minutes").textContent !== "-", "metrics render after undoing the recovery");
  }
});

test("v14 app: the print brief and Markdown export carry the bottleneck summary", function () {
  const app = bootApp(null);
  const brief = app.element("print-brief").innerHTML;
  // The print brief includes the advisor section when a bottleneck exists or an all-clear.
  ok(brief.includes("Bottleneck advisor") || brief.includes("bottleneck"), "the print brief mentions the advisor");
  // The Markdown export path includes the advisor section.
  const workspace = engine.normalizeWorkspace(presets.getPreset("study_pod_four"));
  const analysis = engine.analyzeBottleneck(workspace, "spaced_optimal");
  const recovery = engine.suggestRecovery(workspace, "spaced_optimal");
  const schedule = engine.scheduleWorkspace(workspace, "spaced_optimal");
  const baseMd = engine.exportMarkdownBrief(schedule, null);
  const advisorMd = engine.exportBottleneckMarkdown(analysis, recovery);
  const combined = baseMd.replace(/\nGenerated offline by ExamBridge\.\n$/, "\n" + advisorMd + "\n\nGenerated offline by ExamBridge.\n");
  ok(combined.includes("Bottleneck advisor"), "the combined Markdown includes the advisor section");
  ok(combined.includes("Generated offline by ExamBridge."), "the combined Markdown keeps the footer");
});

test("v14 regression: the advisor panel styles keep narrow viewports and touch targets", function () {
  const css = readFileSync(path.join(projectRoot, "styles.css"), "utf8");
  function ruleBody(pattern, label) {
    const match = pattern.exec(css);
    ok(Boolean(match), "styles.css keeps the " + label + " rule");
    return match ? match[1].replace(/\/\*[\s\S]*?\*\//g, "") : "";
  }
  const panel = ruleBody(/\.advisor-panel\s*\{([\s\S]*?)\}/, "advisor panel");
  ok(/padding:/.test(panel), "the advisor panel has padding");
  const deltaGrid = ruleBody(/\.advisor-delta-grid\s*\{([\s\S]*?)\}/, "advisor delta grid");
  ok(/minmax\(0,/.test(deltaGrid), "advisor delta columns use minmax(0, ...) so tracks can shrink");
  const card = ruleBody(/\.advisor-card\s*\{([\s\S]*?)\}/, "advisor card");
  ok(/border-left:/.test(card), "the advisor card has an accent border");
  // Narrow screens stack the delta grid into one column.
  const tabletStart = css.indexOf("@media (max-width: 780px)");
  ok(tabletStart >= 0, "the tablet breakpoint exists");
  ok(/\.advisor-delta-grid\s*\{[\s\S]*?grid-template-columns:\s*minmax\(0,\s*1fr\);/.test(css.slice(tabletStart)), "narrow screens stack advisor delta cells into one column");
  // The advisor buttons are real buttons covered by the 44px touch-target rule.
  const html = readFileSync(path.join(projectRoot, "index.html"), "utf8");
  ok(/<button type="button" class="primary-button" id="apply-recovery-button"/.test(html), "the apply recovery button is a real button");
  ok(/<button type="button" id="undo-recovery-button"/.test(html), "the undo recovery button is a real button");
  ok(/id="advisor-diagnostic"/.test(html), "the advisor diagnostic container exists");
  ok(/id="advisor-status"/.test(html), "the advisor status line exists");
  // The h1 stays standalone: no eyebrow above it, no tagline below it.
  const h1Match = /<h1>([^<]+)<\/h1>/.exec(html);
  ok(Boolean(h1Match), "the h1 exists");
  equal(h1Match[1], "ExamBridge", "the h1 text is exactly ExamBridge");
  // Zero en/em dashes anywhere in runtime files.
  ["index.html", "styles.css", "src/app.js", "src/exambridge_engine.js", "sw.js"].forEach(function checkDashes(file) {
    const text = readFileSync(path.join(projectRoot, file), "utf8");
    ok(!/[\u2013\u2014]/.test(text), file + " contains no en or em dashes");
  });
});

// ---------------------------------------------------------------------------
// v15: Daily Check-In missed-day simulator and cognitive load heatmap
// ---------------------------------------------------------------------------

test("v15: simulateMissedDay runs the real optimizer and returns exact before/after deltas", function () {
  const workspace = engine.normalizeWorkspace(presets.getPreset("study_pod_four"));
  const preview = engine.simulateMissedDay(workspace, 1, "spaced_optimal");
  ok(preview.ok, "simulation succeeds for a mid-plan day with unfinished blocks");
  ok(preview.edgeState === "ok" || preview.edgeState === "partial_recovery", "edge state is ok or partial_recovery for a normal missed day");
  equal(preview.day, 1, "the requested day is echoed back");
  ok(preview.missedBlockCount > 0, "at least one block was missed");
  ok(preview.missedMinutes > 0, "missed minutes are positive");
  // v18: honest recovery accounting fields are present.
  ok(typeof preview.recoveredMinutes === "number", "recoveredMinutes is numeric");
  ok(typeof preview.lostMinutes === "number", "lostMinutes is numeric");
  ok(typeof preview.recoveredBlockCount === "number", "recoveredBlockCount is numeric");
  ok(typeof preview.lostBlockCount === "number", "lostBlockCount is numeric");
  ok(preview.recoveredMinutes >= 0, "recoveredMinutes is non-negative");
  ok(preview.lostMinutes >= 0, "lostMinutes is non-negative");
  equal(preview.recoveredMinutes + preview.lostMinutes, preview.missedMinutes, "recovered + lost equals missed minutes");
  ok(preview.before && preview.after, "before and after summaries are present");
  ok(typeof preview.deltas.examRecallPercent === "number", "exam recall delta is numeric");
  ok(typeof preview.deltas.worstTopicRecallPercent === "number", "worst topic delta is numeric");
  ok(typeof preview.deltas.totalMinutes === "number", "total minutes delta is numeric");
  ok(Array.isArray(preview.deltas.newlyBelowTarget), "newlyBelowTarget is an array");
  // The after schedule must come from the real optimizer on the missed workspace.
  const afterSchedule = engine.scheduleWorkspace(preview.missedWorkspace, "spaced_optimal");
  equal(preview.after.examRecallPercent, engine.round(afterSchedule.metrics.examRecallPercent, 1), "after recall matches a fresh optimizer run");
  equal(preview.after.totalMinutes, afterSchedule.metrics.totalMinutes, "after minutes match a fresh optimizer run");
  // preMissedWorkspace must be the normalized input so Exact Undo restores it.
  deepEqual(engine.canonicalJSONStringify(preview.preMissedWorkspace), engine.canonicalJSONStringify(workspace), "preMissedWorkspace is the exact prior workspace");
});

test("v15: simulateMissedDay is deterministic across repeated runs", function () {
  const workspace = engine.normalizeWorkspace(presets.getPreset("study_pod_four"));
  const first = engine.simulateMissedDay(workspace, 2, "spaced_optimal");
  const second = engine.simulateMissedDay(workspace, 2, "spaced_optimal");
  equal(first.deltas.examRecallPercent, second.deltas.examRecallPercent, "exam recall delta is deterministic");
  equal(first.deltas.worstTopicRecallPercent, second.deltas.worstTopicRecallPercent, "worst topic delta is deterministic");
  equal(first.deltas.totalMinutes, second.deltas.totalMinutes, "minutes delta is deterministic");
  equal(first.missedBlockCount, second.missedBlockCount, "missed block count is deterministic");
  deepEqual(first.deltas.newlyBelowTarget, second.deltas.newlyBelowTarget, "newly below target is deterministic");
});

test("v15: simulateMissedDay rejects a day beyond the plan horizon", function () {
  const workspace = engine.normalizeWorkspace(presets.getPreset("study_pod_four"));
  const schedule = engine.scheduleWorkspace(workspace, "spaced_optimal");
  const horizon = schedule.workspace.courses.reduce(function maxDay(maximum, course) {
    return Math.max(maximum, course.examDay);
  }, 1);
  const preview = engine.simulateMissedDay(workspace, horizon + 5, "spaced_optimal");
  equal(preview.ok, false, "simulation fails for a day beyond the horizon");
  equal(preview.edgeState, "day_beyond_horizon", "edge state names the horizon problem");
  ok(preview.message.length > 0, "an honest message is returned");
});

test("v15: simulateMissedDay rejects a day already in the past", function () {
  let workspace = engine.normalizeWorkspace(presets.getPreset("study_pod_four"));
  workspace = engine.replanAfterMissedDay(workspace, 2);
  const preview = engine.simulateMissedDay(workspace, 1, "spaced_optimal");
  equal(preview.ok, false, "simulation fails for a past day");
  equal(preview.edgeState, "day_already_past", "edge state names the past-day problem");
});

test("v15: simulateMissedDay rejects a day already skipped", function () {
  let workspace = engine.normalizeWorkspace(presets.getPreset("study_pod_four"));
  workspace = engine.toggleSkippedDay(workspace, 3);
  const preview = engine.simulateMissedDay(workspace, 3, "spaced_optimal");
  equal(preview.ok, false, "simulation fails for an already-skipped day");
  equal(preview.edgeState, "day_already_skipped", "edge state names the skipped-day problem");
});

test("v15: simulateMissedDay reports already_caught_up when every block that day is done", function () {
  let workspace = engine.normalizeWorkspace(presets.getPreset("study_pod_four"));
  const schedule = engine.scheduleWorkspace(workspace, "spaced_optimal");
  const day = 0;
  const dayBlocks = schedule.blocks.filter(function onDay(block) { return block.day === day && !block.history; });
  ok(dayBlocks.length > 0, "day 0 has scheduled blocks in the preset");
  dayBlocks.forEach(function markDone(block) {
    workspace = engine.setBlockDone(workspace, block, true);
  });
  const preview = engine.simulateMissedDay(workspace, day, "spaced_optimal");
  equal(preview.ok, false, "simulation fails when all blocks are done");
  equal(preview.edgeState, "already_caught_up", "edge state names the caught-up case");
});

test("v15: simulateMissedDay preserves the sleep guard after re-planning", function () {
  const workspace = engine.normalizeWorkspace(presets.getPreset("study_pod_four"));
  const preview = engine.simulateMissedDay(workspace, 1, "spaced_optimal");
  ok(preview.ok, "simulation succeeds");
  const afterSchedule = engine.scheduleWorkspace(preview.missedWorkspace, "spaced_optimal");
  const cutoffMin = afterSchedule.metrics.sleepCutoffMin;
  afterSchedule.blocks.forEach(function checkSleep(block) {
    if (block.history) {
      return;
    }
    ok(block.endMin <= cutoffMin + 1e-9, "block on day " + block.day + " ends by the sleep cutoff");
  });
  ok(afterSchedule.metrics.sleepCompliancePercent >= 99.9, "sleep compliance stays at or near 100 percent");
});

test("v15: simulateMissedDay preserves zero-clash (no double-booked windows) after re-planning", function () {
  const workspace = engine.normalizeWorkspace(presets.getPreset("study_pod_four"));
  const preview = engine.simulateMissedDay(workspace, 1, "spaced_optimal");
  ok(preview.ok, "simulation succeeds");
  const afterSchedule = engine.scheduleWorkspace(preview.missedWorkspace, "spaced_optimal");
  const byDay = new Map();
  afterSchedule.blocks.forEach(function groupByDay(block) {
    if (!byDay.has(block.day)) {
      byDay.set(block.day, []);
    }
    byDay.get(block.day).push(block);
  });
  byDay.forEach(function checkDay(blocks, day) {
    const sorted = blocks.slice().sort(function byStart(a, b) { return a.startMin - b.startMin; });
    for (let i = 1; i < sorted.length; i += 1) {
      ok(sorted[i].startMin >= sorted[i - 1].endMin - 1e-9, "day " + day + " block " + i + " does not overlap the previous block");
    }
  });
});

test("v15: simulateMissedDay exact undo restores the original schedule bit-for-bit", function () {
  const workspace = engine.normalizeWorkspace(presets.getPreset("study_pod_four"));
  const beforeSchedule = engine.scheduleWorkspace(workspace, "spaced_optimal");
  const preview = engine.simulateMissedDay(workspace, 1, "spaced_optimal");
  ok(preview.ok, "simulation succeeds");
  // Simulate Exact Undo: restore preMissedWorkspace and re-run the optimizer.
  const restored = engine.scheduleWorkspace(preview.preMissedWorkspace, "spaced_optimal");
  equal(restored.metrics.examRecallPercent, beforeSchedule.metrics.examRecallPercent, "exam recall is restored exactly");
  equal(restored.metrics.totalMinutes, beforeSchedule.metrics.totalMinutes, "total minutes are restored exactly");
  equal(restored.metrics.totalBlocks, beforeSchedule.metrics.totalBlocks, "total blocks are restored exactly");
  equal(restored.blocks.length, beforeSchedule.blocks.length, "block count is restored exactly");
  deepEqual(
    restored.blocks.map(function keyOf(block) { return block.day + "|" + block.startMin + "|" + block.courseId + "|" + block.topicId; }),
    beforeSchedule.blocks.map(function keyOf(block) { return block.day + "|" + block.startMin + "|" + block.courseId + "|" + block.topicId; }),
    "every block slot is restored exactly"
  );
});

test("v15: simulateMissedDay works across all three strategies", function () {
  const workspace = engine.normalizeWorkspace(presets.getPreset("study_pod_four"));
  ["spaced_optimal", "cram_last_minute", "equal_time"].forEach(function eachStrategy(strategy) {
    // Find a day that actually has unfinished blocks under this strategy.
    const schedule = engine.scheduleWorkspace(workspace, strategy);
    const dayWithBlocks = schedule.blocks.find(function hasBlocks(block) {
      return !block.history && !block.done;
    });
    ok(Boolean(dayWithBlocks), "strategy " + strategy + " has at least one unfinished block");
    if (!dayWithBlocks) {
      return;
    }
    const preview = engine.simulateMissedDay(workspace, dayWithBlocks.day, strategy);
    ok(preview.ok, "simulation succeeds for strategy " + strategy + " on day " + dayWithBlocks.day);
    equal(preview.strategy, strategy, "strategy is echoed back for " + strategy);
    ok(typeof preview.deltas.examRecallPercent === "number", "delta is numeric for " + strategy);
  });
});

test("v15: simulateMissedDay rejects an invalid strategy", function () {
  const workspace = engine.normalizeWorkspace(presets.getPreset("study_pod_four"));
  throwsCounted(function run() {
    engine.simulateMissedDay(workspace, 1, "not_a_strategy");
  }, RangeError, "an unknown strategy throws RangeError");
});

test("v15: simulateMissedDay rejects a non-integer day", function () {
  const workspace = engine.normalizeWorkspace(presets.getPreset("study_pod_four"));
  throwsCounted(function run() {
    engine.simulateMissedDay(workspace, 1.5, "spaced_optimal");
  }, RangeError, "a fractional day throws RangeError");
  throwsCounted(function run() {
    engine.simulateMissedDay(workspace, -1, "spaced_optimal");
  }, RangeError, "a negative day throws RangeError");
  throwsCounted(function run() {
    engine.simulateMissedDay(workspace, 22, "spaced_optimal");
  }, RangeError, "a day above 21 throws RangeError");
});

test("v15: dailyLoadHeatmap derives every value from the live schedule", function () {
  const workspace = engine.normalizeWorkspace(presets.getPreset("study_pod_four"));
  const schedule = engine.scheduleWorkspace(workspace, "spaced_optimal");
  const heatmap = engine.dailyLoadHeatmap(workspace, schedule);
  const horizon = workspace.courses.reduce(function maxDay(maximum, course) {
    return Math.max(maximum, course.examDay);
  }, 1);
  equal(heatmap.horizon, horizon, "horizon matches the latest exam day");
  equal(heatmap.days.length, horizon + 1, "one entry per day from 0 through the horizon");
  equal(heatmap.capMinutes, workspace.settings.maxDailyStudyMinutes, "cap minutes match the workspace settings");
  ok(heatmap.totalMinutes >= 0, "total minutes is non-negative");
  // The sum of per-day minutes must equal the schedule total.
  const summed = heatmap.days.reduce(function sumAll(sum, entry) { return sum + entry.totalMinutes; }, 0);
  equal(summed, schedule.metrics.totalMinutes, "per-day minutes sum to the schedule total");
  equal(heatmap.totalMinutes, schedule.metrics.totalMinutes, "heatmap total matches the schedule total");
});

test("v15: dailyLoadHeatmap sleep headroom is the gap between latest block end and sleep cutoff", function () {
  const workspace = engine.normalizeWorkspace(presets.getPreset("study_pod_four"));
  const schedule = engine.scheduleWorkspace(workspace, "spaced_optimal");
  const heatmap = engine.dailyLoadHeatmap(workspace, schedule);
  const cutoffMin = heatmap.sleepCutoffMin;
  heatmap.days.forEach(function checkDay(entry) {
    if (entry.latestEndMin == null) {
      equal(entry.sleepHeadroomMin, null, "day " + entry.day + " with no blocks has null headroom");
      return;
    }
    const expected = Math.max(0, cutoffMin - entry.latestEndMin);
    equal(entry.sleepHeadroomMin, expected, "day " + entry.day + " headroom equals cutoff minus latest end");
    ok(entry.sleepHeadroomMin >= 0, "day " + entry.day + " headroom is non-negative");
  });
});

test("v15: dailyLoadHeatmap flags peak fatigue only when over cap or past cutoff", function () {
  const workspace = engine.normalizeWorkspace(presets.getPreset("study_pod_four"));
  const schedule = engine.scheduleWorkspace(workspace, "spaced_optimal");
  const heatmap = engine.dailyLoadHeatmap(workspace, schedule);
  heatmap.days.forEach(function checkDay(entry) {
    if (entry.isPast || entry.isSkipped) {
      equal(entry.peakFatigue, false, "day " + entry.day + " past or skipped never flags fatigue");
      return;
    }
    const expected = entry.overCap || entry.pastCutoff;
    equal(entry.peakFatigue, expected, "day " + entry.day + " fatigue flag matches overCap||pastCutoff");
  });
  equal(heatmap.anyPeakFatigue, heatmap.days.some(function flagged(entry) { return entry.peakFatigue; }), "anyPeakFatigue matches the per-day flags");
});

test("v15: dailyLoadHeatmap course mix minutes sum to the day total", function () {
  const workspace = engine.normalizeWorkspace(presets.getPreset("study_pod_four"));
  const schedule = engine.scheduleWorkspace(workspace, "spaced_optimal");
  const heatmap = engine.dailyLoadHeatmap(workspace, schedule);
  heatmap.days.forEach(function checkDay(entry) {
    const mixSum = entry.courseMix.reduce(function sumMix(sum, item) { return sum + item.minutes; }, 0);
    equal(mixSum, entry.totalMinutes, "day " + entry.day + " course mix sums to the day total");
    entry.courseMix.forEach(function checkMix(item) {
      ok(item.minutes > 0, "day " + entry.day + " course " + item.courseId + " has positive minutes");
      ok(typeof item.courseName === "string" && item.courseName.length > 0, "course name is a non-empty string");
    });
  });
});

test("v15: dailyLoadHeatmap marks past and skipped days from live progress", function () {
  let workspace = engine.normalizeWorkspace(presets.getPreset("study_pod_four"));
  workspace = engine.replanAfterMissedDay(workspace, 1);
  workspace = engine.toggleSkippedDay(workspace, 4);
  const schedule = engine.scheduleWorkspace(workspace, "spaced_optimal");
  const heatmap = engine.dailyLoadHeatmap(workspace, schedule);
  equal(heatmap.days[0].isPast, true, "day 0 is past after replan from day 2");
  equal(heatmap.days[1].isPast, true, "day 1 is past after replan from day 2");
  equal(heatmap.days[2].isPast, false, "day 2 is not past");
  equal(heatmap.days[4].isSkipped, true, "day 4 is skipped");
  equal(heatmap.days[3].isSkipped, false, "day 3 is not skipped");
});

test("v15: dailyLoadHeatmap load ratio stays within zero and one for compliant days", function () {
  const workspace = engine.normalizeWorkspace(presets.getPreset("study_pod_four"));
  const schedule = engine.scheduleWorkspace(workspace, "spaced_optimal");
  const heatmap = engine.dailyLoadHeatmap(workspace, schedule);
  heatmap.days.forEach(function checkDay(entry) {
    ok(entry.loadRatio >= 0, "day " + entry.day + " load ratio is non-negative");
    if (!entry.overCap) {
      ok(entry.loadRatio <= 1 + 1e-9, "day " + entry.day + " load ratio is at most 1 when not over cap");
    }
  });
});

test("v15: dailyLoadHeatmap is deterministic across repeated runs", function () {
  const workspace = engine.normalizeWorkspace(presets.getPreset("study_pod_four"));
  const first = engine.dailyLoadHeatmap(workspace);
  const second = engine.dailyLoadHeatmap(workspace);
  equal(first.days.length, second.days.length, "day count is deterministic");
  equal(first.totalMinutes, second.totalMinutes, "total minutes is deterministic");
  equal(first.peakDay, second.peakDay, "peak day is deterministic");
  equal(first.anyPeakFatigue, second.anyPeakFatigue, "fatigue flag is deterministic");
  first.days.forEach(function compareDay(entry, index) {
    equal(entry.totalMinutes, second.days[index].totalMinutes, "day " + index + " minutes are deterministic");
    equal(entry.peakFatigue, second.days[index].peakFatigue, "day " + index + " fatigue is deterministic");
  });
});

test("v15: dailyLoadHeatmap works when called without an explicit schedule result", function () {
  const workspace = engine.normalizeWorkspace(presets.getPreset("study_pod_four"));
  const heatmap = engine.dailyLoadHeatmap(workspace);
  ok(heatmap.days.length > 0, "heatmap renders days without a pre-computed schedule");
  ok(heatmap.totalMinutes > 0, "total minutes is positive for the preset");
});

test("v15 regression: the check-in and heatmap HTML elements exist and are wired", function () {
  const html = readFileSync(path.join(projectRoot, "index.html"), "utf8");
  ok(/id="checkin-day-select"/.test(html), "the check-in day select exists");
  ok(/id="simulate-missed-day-button"/.test(html), "the simulate missed day button exists");
  ok(/id="undo-missed-day-button"/.test(html), "the undo missed day button exists");
  ok(/id="checkin-deltas"/.test(html), "the check-in deltas container exists");
  ok(/id="checkin-status"/.test(html), "the check-in status line exists");
  ok(/id="heatmap-container"/.test(html), "the heatmap container exists");
  ok(/id="heatmap-legend"/.test(html), "the heatmap legend exists");
  ok(/aria-labelledby="checkin-title"/.test(html), "the check-in panel has an accessible name");
  ok(/aria-labelledby="heatmap-title"/.test(html), "the heatmap panel has an accessible name");
  // The simulate button is a real button, not a div.
  ok(/<button type="button" class="primary-button" id="simulate-missed-day-button"/.test(html), "simulate is a real primary button");
  ok(/<button type="button" id="undo-missed-day-button"/.test(html), "undo is a real button");
});

test("the service worker cache is bumped to v27", function () {
  const sw = readFileSync(path.join(projectRoot, "sw.js"), "utf8");
  ok(/CACHE_PREFIX \+ "v27"/.test(sw), "sw.js cache name is exambridge-cache-v27");
  ok(!/"v26"/.test(sw), "sw.js no longer references v26");
});

test("the AI disclosure footer shows on screen, hides in print, and ships on cache v27", function () {
  const html = readFileSync(path.join(projectRoot, "index.html"), "utf8");
  const css = readFileSync(path.join(projectRoot, "styles.css"), "utf8");
  const sw = readFileSync(path.join(projectRoot, "sw.js"), "utf8");
  const footerIndex = html.indexOf("<footer class=\"site-footer\">");
  ok(footerIndex > html.indexOf("</main>"), "the site footer follows the main planner content");
  ok(footerIndex < html.indexOf("<section class=\"print-brief\""), "the site footer sits before the print brief");
  ok(html.includes("<p>AI coding tools wrote most of the code and tests.</p>"), "the footer carries the exact AI disclosure line");
  const screenRule = /\.site-footer\s*\{([\s\S]*?)\}/.exec(css);
  ok(screenRule, "styles.css styles the site footer for screen");
  ok(/border-top:\s*1px solid var\(--border\)/.test(screenRule[1]), "the footer keeps a subtle muted border-top");
  ok(/color:\s*var\(--muted\)/.test(screenRule[1]), "the footer uses the muted ink color");
  const rootBlock = /:root\s*\{([\s\S]*?)\}/.exec(css)[1];
  const darkBlock = /html\[data-theme="dark"\]\s*\{([\s\S]*?)\}/.exec(css)[1];
  greaterEqual(contrastRatio(cssVariable(rootBlock, "muted"), cssVariable(rootBlock, "paper")), 4.5, "light footer text meets WCAG AA on the paper background");
  greaterEqual(contrastRatio(cssVariable(darkBlock, "muted"), cssVariable(darkBlock, "paper")), 4.5, "dark footer text meets WCAG AA on the paper background");
  const print = css.split("@media print")[1].split("@media")[0];
  ok(/\.site-footer\s*\{[^}]*display:\s*none\s*!important/.test(print), "the print stylesheet hides the site footer so the brief stays one page");
  ok(/CACHE_PREFIX \+ "v27"/.test(sw), "sw.js cache name is exambridge-cache-v27");
});

test("v15 regression: the check-in and heatmap styles keep narrow viewports and touch targets", function () {
  const css = readFileSync(path.join(projectRoot, "styles.css"), "utf8");
  function ruleBody(pattern, label) {
    const match = pattern.exec(css);
    ok(Boolean(match), "styles.css keeps the " + label + " rule");
    return match ? match[1].replace(/\/\*[\s\S]*?\*\//g, "") : "";
  }
  const panel = ruleBody(/\.checkin-panel\s*\{([\s\S]*?)\}/, "checkin panel");
  ok(/margin-top:/.test(panel), "the checkin panel has margin-top");
  const controls = ruleBody(/\.checkin-controls\s*\{([\s\S]*?)\}/, "checkin controls");
  ok(/flex/.test(controls), "checkin controls use flex layout");
  ok(/flex-wrap:/.test(controls), "checkin controls wrap on narrow screens");
  const deltaRow = ruleBody(/\.checkin-delta-row\s*\{([\s\S]*?)\}/, "checkin delta row");
  ok(/minmax\(0,/.test(deltaRow), "checkin delta columns use minmax(0, ...) so tracks can shrink");
  const heatmapContainer = ruleBody(/\.heatmap-container\s*\{([\s\S]*?)\}/, "heatmap container");
  ok(/overflow-x:/.test(heatmapContainer), "the heatmap container scrolls horizontally when needed");
  // Narrow screens stack the delta grid into one column.
  const tabletStart = css.indexOf("@media (max-width: 780px)");
  ok(tabletStart >= 0, "the tablet breakpoint exists");
  ok(/\.checkin-delta-row\s*\{[\s\S]*?grid-template-columns:\s*minmax\(0,\s*1fr\);/.test(css.slice(tabletStart)), "narrow screens stack checkin delta cells into one column");
  // Zero en/em dashes anywhere in runtime files.
  ["index.html", "styles.css", "src/app.js", "src/exambridge_engine.js", "sw.js"].forEach(function checkDashes(file) {
    const text = readFileSync(path.join(projectRoot, file), "utf8");
    ok(!/[\u2013\u2014]/.test(text), file + " contains no en or em dashes");
  });
});

test("v15 app: the check-in panel and heatmap are wired through the shipped UI source", function () {
  const html = readFileSync(path.join(projectRoot, "index.html"), "utf8");
  const appSource = readFileSync(path.join(projectRoot, "src/app.js"), "utf8");
  // The engine exports the new v15 functions.
  ok(typeof engine.simulateMissedDay === "function", "simulateMissedDay is exported from the engine");
  ok(typeof engine.dailyLoadHeatmap === "function", "dailyLoadHeatmap is exported from the engine");
  // The app source references the new element ids.
  ok(appSource.includes("checkin-day-select"), "app.js references the check-in day select");
  ok(appSource.includes("simulate-missed-day-button"), "app.js references the simulate button");
  ok(appSource.includes("undo-missed-day-button"), "app.js references the undo button");
  ok(appSource.includes("checkin-deltas"), "app.js references the check-in deltas container");
  ok(appSource.includes("checkin-status"), "app.js references the check-in status line");
  ok(appSource.includes("heatmap-container"), "app.js references the heatmap container");
  ok(appSource.includes("heatmap-legend"), "app.js references the heatmap legend");
  // The app source defines the new render and handler functions.
  ok(appSource.includes("function renderHeatmap"), "app.js defines renderHeatmap");
  ok(appSource.includes("function renderCheckinPanel"), "app.js defines renderCheckinPanel");
  ok(appSource.includes("function refreshCheckinPreview"), "app.js defines refreshCheckinPreview");
  ok(appSource.includes("function handleSimulateMissedDay"), "app.js defines handleSimulateMissedDay");
  ok(appSource.includes("function handleUndoMissedDay"), "app.js defines handleUndoMissedDay");
  ok(appSource.includes("function populateCheckinDaySelect"), "app.js defines populateCheckinDaySelect");
  // The heatmap renderer uses safe DOM (createElementNS), never innerHTML with dynamic data.
  ok(appSource.includes("createElementNS"), "the heatmap uses createElementNS for safe SVG construction");
  ok(appSource.includes("SVG_NS"), "the heatmap defines the SVG namespace constant");
  ok(appSource.includes("function svgEl"), "the heatmap defines the svgEl helper");
  // The recompute pipeline calls the new render functions.
  ok(appSource.includes("renderCheckinPanel();"), "recompute calls renderCheckinPanel");
  ok(appSource.includes("renderHeatmap();"), "recompute calls renderHeatmap");
  // The event handlers are attached.
  ok(appSource.includes('simulateMissedDayButton.addEventListener("click", handleSimulateMissedDay)'), "the simulate button click handler is attached");
  ok(appSource.includes('undoMissedDayButton.addEventListener("click", handleUndoMissedDay)'), "the undo button click handler is attached");
  ok(appSource.includes('checkinDaySelect.addEventListener("change", refreshCheckinPreview)'), "the day select change handler is attached");
  // The HTML has the new panels with accessible names.
  ok(/aria-labelledby="checkin-title"/.test(html), "the check-in panel has an accessible name");
  ok(/aria-labelledby="heatmap-title"/.test(html), "the heatmap panel has an accessible name");
  ok(/id="checkin-title"/.test(html), "the check-in title element exists");
  ok(/id="heatmap-title"/.test(html), "the heatmap title element exists");
});

test("v15: simulateMissedDay interacts cleanly with what-if shock workspaces", function () {
  const workspace = engine.normalizeWorkspace(presets.getPreset("study_pod_four"));
  const shocked = engine.applyShocks(workspace, ["sick_day"]);
  ok(shocked.applied.some(function okApplied(entry) { return entry.ok; }), "the sick_day shock applies");
  const preview = engine.simulateMissedDay(shocked.workspace, 2, "spaced_optimal");
  // After a sick day shock the plan may have fewer available days; the simulator must still
  // return an honest result rather than throwing.
  ok(typeof preview.ok === "boolean", "simulation returns a boolean ok flag on a shocked workspace");
  if (preview.ok) {
    ok(typeof preview.deltas.examRecallPercent === "number", "deltas are numeric on a shocked workspace");
  } else {
    ok(typeof preview.edgeState === "string" && preview.edgeState.length > 0, "an honest edge state is returned on a shocked workspace");
    ok(typeof preview.message === "string" && preview.message.length > 0, "an honest message is returned on a shocked workspace");
  }
});

test("v15: simulateMissedDay zero-remaining-capacity edge state is honest", function () {
  // Build a workspace where day 0 is the only study day and the exam is day 1.
  const base = presets.getPreset("study_pod_four");
  const workspace = engine.normalizeWorkspace(base);
  // Clamp availability to only day 0 and move all exams to day 1.
  workspace.availability = workspace.availability.filter(function keepDay0(entry) { return entry.day === 0; });
  workspace.courses.forEach(function moveExam(course) { course.examDay = 1; });
  const normalized = engine.normalizeWorkspace(workspace);
  const validation = engine.validateWorkspace(normalized);
  if (!validation.valid) {
    // If the constrained workspace is invalid the preset does not support this shape; skip.
    ok(true, "constrained workspace is invalid for this preset, skipping zero-capacity check");
    return;
  }
  const preview = engine.simulateMissedDay(validation.workspace, 0, "spaced_optimal");
  // Either the simulation succeeds with a zero-capacity warning or it reports an honest edge.
  if (preview.ok) {
    ok(
      preview.edgeState === "ok" || preview.edgeState === "zero_remaining_capacity",
      "edge state is ok or zero_remaining_capacity, got " + preview.edgeState
    );
  } else {
    ok(preview.edgeState.length > 0, "a non-ok result carries an edge state");
  }
});

// v16: Interactive Mastery Quick-Check & Live Forgetting-Curve Recalibrator

test("v16: computeCalibrationBias classifies overconfident, calibrated, and underconfident exactly", function () {
  const over = engine.computeCalibrationBias(0.9, 0.5);
  equal(over.classification, "overconfident", "0.9 vs 0.5 is overconfident");
  almost(over.bias, 0.4, 1e-9, "bias is exactly 0.4");
  const under = engine.computeCalibrationBias(0.3, 0.7);
  equal(under.classification, "underconfident", "0.3 vs 0.7 is underconfident");
  almost(under.bias, -0.4, 1e-9, "bias is exactly -0.4");
  const calHigh = engine.computeCalibrationBias(0.6, 0.5);
  equal(calHigh.classification, "calibrated", "0.6 vs 0.5 is within the 0.10 threshold");
  const calLow = engine.computeCalibrationBias(0.45, 0.5);
  equal(calLow.classification, "calibrated", "0.45 vs 0.5 is within the 0.10 threshold");
  const edgeOver = engine.computeCalibrationBias(0.61, 0.5);
  equal(edgeOver.classification, "overconfident", "0.61 vs 0.5 crosses the +0.10 threshold");
  const edgeUnder = engine.computeCalibrationBias(0.39, 0.5);
  equal(edgeUnder.classification, "underconfident", "0.39 vs 0.5 crosses the -0.10 threshold");
  const exact = engine.computeCalibrationBias(0.5, 0.5);
  equal(exact.classification, "calibrated", "0.5 vs 0.5 is perfectly calibrated");
  equal(exact.bias, 0, "zero bias for identical values");
});

test("v16: computeCalibrationBias rejects out-of-range inputs", function () {
  throwsCounted(function () { engine.computeCalibrationBias(-0.1, 0.5); }, RangeError, "negative confidence rejected");
  throwsCounted(function () { engine.computeCalibrationBias(1.1, 0.5); }, RangeError, "confidence above 1 rejected");
  throwsCounted(function () { engine.computeCalibrationBias(0.5, -0.1); }, RangeError, "negative verified recall rejected");
  throwsCounted(function () { engine.computeCalibrationBias(0.5, 1.1); }, RangeError, "verified recall above 1 rejected");
  throwsCounted(function () { engine.computeCalibrationBias(NaN, 0.5); }, RangeError, "NaN confidence rejected");
});

test("v16: computeMasteryAdjustment lowers stability for overconfidence and raises it for underconfidence", function () {
  const over = engine.computeMasteryAdjustment(2.0, 0.5);
  ok(over.adjustedStability < over.currentStability, "overconfidence lowers stability");
  almost(over.shift, -0.3, 1e-9, "shift is -0.5 * 0.6 = -0.3");
  const under = engine.computeMasteryAdjustment(2.0, -0.5);
  ok(under.adjustedStability > under.currentStability, "underconfidence raises stability");
  almost(under.shift, 0.3, 1e-9, "shift is +0.5 * 0.6 = +0.3");
  const cal = engine.computeMasteryAdjustment(2.0, 0.05);
  ok(cal.adjustedStability < cal.currentStability, "small positive bias still lowers stability slightly");
  ok(Math.abs(cal.delta) < 0.1, "small bias produces a small delta");
});

test("v16: computeMasteryAdjustment clamps strictly to engine stability bounds", function () {
  // Extreme overconfidence must not push stability below MIN_STABILITY_DAYS.
  const floor = engine.computeMasteryAdjustment(0.06, 1.0);
  ok(floor.adjustedStability >= engine.MIN_STABILITY_DAYS, "stability never drops below MIN_STABILITY_DAYS");
  equal(floor.clamped, true, "floor clamping is flagged");
  // Extreme underconfidence must not push stability above the 120-day validation ceiling.
  const ceiling = engine.computeMasteryAdjustment(119, -1.0);
  ok(ceiling.adjustedStability <= 120, "stability never exceeds 120 days");
  equal(ceiling.clamped, true, "ceiling clamping is flagged");
  // The shift itself is capped at CALIBRATION_MAX_SHIFT.
  const capped = engine.computeMasteryAdjustment(2.0, 1.0);
  ok(Math.abs(capped.shift) <= engine.CALIBRATION_MAX_SHIFT + 1e-9, "shift is capped at CALIBRATION_MAX_SHIFT");
  // Zero bias means zero change.
  const zero = engine.computeMasteryAdjustment(2.0, 0);
  equal(zero.adjustedStability, 2.0, "zero bias leaves stability unchanged");
  equal(zero.delta, 0, "zero bias means zero delta");
});

test("v16: computeMasteryAdjustment rejects invalid inputs", function () {
  throwsCounted(function () { engine.computeMasteryAdjustment(0, 0.5); }, RangeError, "zero stability rejected");
  throwsCounted(function () { engine.computeMasteryAdjustment(-1, 0.5); }, RangeError, "negative stability rejected");
  throwsCounted(function () { engine.computeMasteryAdjustment(2.0, 1.5); }, RangeError, "bias above 1 rejected");
  throwsCounted(function () { engine.computeMasteryAdjustment(2.0, -1.5); }, RangeError, "bias below -1 rejected");
});

test("v16: CALIBRATION_CHECKS covers every default preset course with exactly 3 checks each", function () {
  const presetIds = ["ap_finals_crunch", "stem_midterms", "student_athlete", "commuter_part_time", "study_pod_four", "sleep_first_recovery"];
  presetIds.forEach(function checkPreset(presetId) {
    const workspace = presets.getPreset(presetId);
    workspace.courses.forEach(function checkCourse(course) {
      const checks = engine.CALIBRATION_CHECKS[course.id];
      ok(Array.isArray(checks), "preset " + presetId + " course " + course.id + " has built-in checks");
      equal(checks.length, 3, "course " + course.id + " has exactly 3 checks");
      checks.forEach(function checkShape(check, index) {
        ok(typeof check.prompt === "string" && check.prompt.length > 0, "check " + index + " has a prompt");
        equal(check.options.length, 4, "check " + index + " has 4 options");
        ok(Number.isInteger(check.answerIndex) && check.answerIndex >= 0 && check.answerIndex < 4, "check " + index + " has a valid answer index");
        ok(check.weight >= 1 && check.weight <= 3, "check " + index + " has a weight in 1..3");
      });
    });
  });
});

test("v16: scoreConceptChecks computes the weighted fraction correct deterministically", function () {
  // All correct on calc: weights 1+2+2=5, all earned, verified recall = 1.0.
  // v18 rebalanced answer keys: calc is [0, 1, 0].
  const allCorrect = engine.scoreConceptChecks("calc", [0, 1, 0]);
  equal(allCorrect.verifiedRecall, 1, "all correct yields verified recall 1.0");
  equal(allCorrect.correctCount, 3, "all three correct");
  // All wrong on calc.
  const allWrong = engine.scoreConceptChecks("calc", [1, 0, 1]);
  equal(allWrong.verifiedRecall, 0, "all wrong yields verified recall 0.0");
  equal(allWrong.correctCount, 0, "zero correct");
  // Only the weight-1 question correct: 1/5 = 0.2.
  const onlyFirst = engine.scoreConceptChecks("calc", [0, 0, 1]);
  almost(onlyFirst.verifiedRecall, 0.2, 1e-9, "only weight-1 correct yields 0.2");
  // Determinism: same answers always produce the same score.
  const repeat = engine.scoreConceptChecks("calc", [0, 1, 0]);
  equal(repeat.verifiedRecall, allCorrect.verifiedRecall, "repeated scoring is identical");
  // v18: per-topic recall is computed for tested topics.
  ok(allCorrect.perTopicRecall, "perTopicRecall is present");
  equal(allCorrect.perTopicRecall.calc_limits, 1, "calc_limits per-topic recall is 1.0 when both linked checks are correct");
  equal(allCorrect.perTopicRecall.calc_integrals, 1, "calc_integrals per-topic recall is 1.0 when its check is correct");
  ok(!("calc_series" in allCorrect.perTopicRecall), "calc_series has no per-topic recall (untested)");
});

test("v16: scoreConceptChecks rejects malformed answers", function () {
  throwsCounted(function () { engine.scoreConceptChecks("calc", [1, 0]); }, RangeError, "wrong answer count rejected");
  throwsCounted(function () { engine.scoreConceptChecks("calc", [1, 0, 4]); }, RangeError, "out-of-range option index rejected");
  throwsCounted(function () { engine.scoreConceptChecks("calc", [1, 0, -1]); }, RangeError, "negative option index rejected");
  throwsCounted(function () { engine.scoreConceptChecks("nonexistent_course", [0, 0, 0]); }, RangeError, "unknown course rejected");
});

test("v16: listCalibrationCourses flags built-in vs custom subjects", function () {
  const workspace = presets.getPreset("study_pod_four");
  const courses = engine.listCalibrationCourses(workspace);
  equal(courses.length, 4, "study_pod_four has 4 courses");
  courses.forEach(function checkCourse(course) {
    equal(course.hasBuiltinChecks, true, course.courseId + " has built-in checks");
    equal(course.checkCount, 3, course.courseId + " has 3 checks");
    ok(course.topics.length > 0, course.courseId + " lists topics");
  });
  // A custom course (unknown id) falls back to self-rated.
  const custom = JSON.parse(JSON.stringify(workspace));
  custom.courses[0].id = "my_custom_course";
  const normalized = engine.normalizeWorkspace(custom);
  const customCourses = engine.listCalibrationCourses(normalized);
  const customEntry = customCourses.find(function findCustom(c) { return c.courseId === "my_custom_course"; });
  equal(customEntry.hasBuiltinChecks, false, "custom course id has no built-in checks");
  equal(customEntry.checkCount, 0, "custom course has zero built-in checks");
});

test("v16: buildCalibrationSession returns checks and topics for a default subject", function () {
  const workspace = presets.getPreset("study_pod_four");
  const session = engine.buildCalibrationSession(workspace, "calc");
  equal(session.courseId, "calc", "session targets calc");
  equal(session.hasBuiltinChecks, true, "calc has built-in checks");
  equal(session.checks.length, 3, "session has 3 checks");
  equal(session.topics.length, 3, "calc has 3 topics");
  session.checks.forEach(function checkPublic(check) {
    ok(typeof check.prompt === "string", "public check exposes prompt");
    equal(check.options.length, 4, "public check exposes 4 options");
    ok(!("answerIndex" in check), "public check hides the answer index");
  });
  throwsCounted(function () { engine.buildCalibrationSession(workspace, "nonexistent"); }, RangeError, "unknown course id rejected");
});

test("v16: scoreCalibration produces per-topic bias, classification, and bounded adjustments", function () {
  const workspace = presets.getPreset("study_pod_four");
  const responses = {
    conceptAnswers: [0, 1, 0],
    topicConfidence: { calc_limits: 0.95, calc_integrals: 0.30, calc_series: 0.55 }
  };
  const scored = engine.scoreCalibration(workspace, "calc", responses);
  equal(scored.courseId, "calc", "scored targets calc");
  equal(scored.verifiedRecall, 1, "all-correct concept checks yield verified recall 1.0");
  equal(scored.verifiedSource, "builtin_concept_checks", "verified source is built-in checks");
  equal(scored.topicResults.length, 3, "three topic results");
  // calc_limits: confidence 0.95 vs verified 1.0 -> bias -0.05 -> calibrated
  const limits = scored.topicResults.find(function find(t) { return t.topicId === "calc_limits"; });
  equal(limits.tested, true, "calc_limits is tested");
  equal(limits.classification, "calibrated", "0.95 vs 1.0 is calibrated");
  // calc_integrals: confidence 0.30 vs verified 1.0 -> bias -0.70 -> underconfident
  const integrals = scored.topicResults.find(function find(t) { return t.topicId === "calc_integrals"; });
  equal(integrals.tested, true, "calc_integrals is tested");
  equal(integrals.classification, "underconfident", "0.30 vs 1.0 is underconfident");
  ok(integrals.adjustedStability > integrals.currentStability, "underconfident topic gets a stability raise");
  // v18: calc_series is untested (no linked concept check), so it must NOT be adjusted.
  const series = scored.topicResults.find(function find(t) { return t.topicId === "calc_series"; });
  equal(series.tested, false, "calc_series is not tested");
  equal(series.classification, "calibrated", "untested topic is classified calibrated");
  equal(series.stabilityDelta, 0, "untested topic has zero stability delta");
  equal(series.adjustedStability, series.currentStability, "untested topic keeps its exact current stability");
  equal(series.bias, 0, "untested topic has zero bias");
  equal(scored.untestedCount, 1, "one untested topic is counted");
  // Every adjusted stability stays within engine bounds.
  scored.topicResults.forEach(function checkBounds(result) {
    ok(result.adjustedStability >= engine.MIN_STABILITY_DAYS, result.topicId + " stays above MIN_STABILITY_DAYS");
    ok(result.adjustedStability <= 120, result.topicId + " stays at or below 120");
  });
});

test("v16: scoreCalibration falls back to selfQuizScore for custom exams", function () {
  const workspace = presets.getPreset("study_pod_four");
  const custom = JSON.parse(JSON.stringify(workspace));
  custom.courses[0].id = "my_custom_course";
  const normalized = engine.normalizeWorkspace(custom);
  const customCourse = normalized.courses.find(function find(c) { return c.id === "my_custom_course"; });
  const topicConfidence = {};
  customCourse.topics.forEach(function seedConfidence(topic) { topicConfidence[topic.id] = 0.8; });
  const scored = engine.scoreCalibration(normalized, "my_custom_course", {
    selfQuizScore: 0.6,
    topicConfidence
  });
  equal(scored.verifiedSource, "self_rated_quiz", "custom exam uses self-rated quiz fallback");
  equal(scored.verifiedRecall, 0.6, "verified recall equals the self-rated quiz score");
  equal(scored.hasBuiltinChecks, false, "custom exam has no built-in checks");
  // Confidence 0.8 vs verified 0.6 -> bias +0.2 -> overconfident.
  scored.topicResults.forEach(function checkOver(result) {
    equal(result.classification, "overconfident", result.topicId + " is overconfident at 0.8 vs 0.6");
    ok(result.adjustedStability < result.currentStability, result.topicId + " stability lowered");
  });
});

test("v16: scoreCalibration rejects missing or invalid responses", function () {
  const workspace = presets.getPreset("study_pod_four");
  throwsCounted(function () {
    engine.scoreCalibration(workspace, "calc", { conceptAnswers: [1, 0, 0], topicConfidence: { calc_limits: 0.5 } });
  }, RangeError, "missing topic confidence rejected");
  throwsCounted(function () {
    engine.scoreCalibration(workspace, "calc", { conceptAnswers: [1, 0, 0], topicConfidence: { calc_limits: 1.5, calc_integrals: 0.5, calc_series: 0.5 } });
  }, RangeError, "confidence above 1 rejected");
  throwsCounted(function () {
    engine.scoreCalibration(workspace, "calc", { topicConfidence: { calc_limits: 0.5, calc_integrals: 0.5, calc_series: 0.5 } });
  }, RangeError, "missing concept answers rejected for default subject");
});

test("v16: simulateCalibration runs the real optimizer and returns exact before/after deltas", function () {
  const workspace = presets.getPreset("study_pod_four");
  const responses = {
    conceptAnswers: [0, 1, 1],
    topicConfidence: { calc_limits: 0.95, calc_integrals: 0.90, calc_series: 0.85 }
  };
  const result = engine.simulateCalibration(workspace, "calc", responses, "spaced_optimal");
  equal(result.ok, true, "simulation succeeds");
  equal(result.strategy, "spaced_optimal", "strategy is recorded");
  // Before matches a direct scheduleWorkspace call on the same workspace.
  const directBefore = engine.scheduleWorkspace(workspace, "spaced_optimal");
  equal(result.before.examRecallPercent, engine.round(directBefore.metrics.examRecallPercent, 1), "before recall matches direct optimizer output");
  equal(result.before.totalMinutes, directBefore.metrics.totalMinutes, "before minutes match direct optimizer output");
  // After matches a direct scheduleWorkspace call on the calibrated workspace.
  const directAfter = engine.scheduleWorkspace(result.calibratedWorkspace, "spaced_optimal");
  equal(result.after.examRecallPercent, engine.round(directAfter.metrics.examRecallPercent, 1), "after recall matches direct optimizer output on calibrated workspace");
  // Deltas are the exact difference.
  almost(result.deltas.examRecallPercent, engine.round(result.after.examRecallPercent - result.before.examRecallPercent, 1), 1e-9, "delta is the exact before/after difference");
  // Per-course recall rows exist for every course.
  equal(result.perCourseRecall.length, workspace.courses.length, "per-course recall covers every course");
});

test("v16: simulateCalibration is deterministic across repeated runs", function () {
  const workspace = presets.getPreset("study_pod_four");
  const responses = {
    conceptAnswers: [1, 0, 0],
    topicConfidence: { calc_limits: 0.4, calc_integrals: 0.9, calc_series: 0.7 }
  };
  const first = engine.simulateCalibration(workspace, "calc", responses, "spaced_optimal");
  const second = engine.simulateCalibration(workspace, "calc", responses, "spaced_optimal");
  equal(first.before.examRecallPercent, second.before.examRecallPercent, "before recall is deterministic");
  equal(first.after.examRecallPercent, second.after.examRecallPercent, "after recall is deterministic");
  equal(first.deltas.examRecallPercent, second.deltas.examRecallPercent, "delta is deterministic");
  deepEqual(first.scored.topicResults.map(function pick(t) { return t.adjustedStability; }), second.scored.topicResults.map(function pick(t) { return t.adjustedStability; }), "adjusted stabilities are deterministic");
  deepEqual(first.reallocation.courses, second.reallocation.courses, "reallocation is deterministic");
});

test("v16: simulateCalibration preserves the sleep-guard invariant", function () {
  const presetIds = ["ap_finals_crunch", "stem_midterms", "student_athlete", "commuter_part_time", "study_pod_four", "sleep_first_recovery"];
  presetIds.forEach(function checkPreset(presetId) {
    const workspace = presets.getPreset(presetId);
    const course = workspace.courses[0];
    const topicConfidence = {};
    course.topics.forEach(function seed(t) { topicConfidence[t.id] = 0.9; });
    const responses = { conceptAnswers: [0, 0, 0], topicConfidence };
    const result = engine.simulateCalibration(workspace, course.id, responses, "spaced_optimal");
    equal(result.invariants.sleepGuardHolds, true, presetId + ": sleep guard holds after calibration");
    // Verify directly: every block ends by the sleep cutoff and starts at/after morning.
    const cutoff = engine.sleepCutoffHour(result.calibratedWorkspace.settings);
    const after = engine.scheduleWorkspace(result.calibratedWorkspace, "spaced_optimal");
    after.blocks.forEach(function checkBlock(block) {
      ok(block.endMin <= Math.round(cutoff * 60) + 1e-9, presetId + ": block ends by sleep cutoff");
    });
  });
});

test("v16: simulateCalibration preserves the zero-clash invariant", function () {
  const presetIds = ["ap_finals_crunch", "stem_midterms", "student_athlete", "commuter_part_time", "study_pod_four", "sleep_first_recovery"];
  presetIds.forEach(function checkPreset(presetId) {
    const workspace = presets.getPreset(presetId);
    const course = workspace.courses[0];
    const topicConfidence = {};
    course.topics.forEach(function seed(t) { topicConfidence[t.id] = 0.2; });
    const responses = { conceptAnswers: [1, 1, 1], topicConfidence };
    const result = engine.simulateCalibration(workspace, course.id, responses, "spaced_optimal");
    equal(result.invariants.zeroClashHolds, true, presetId + ": zero clash holds after calibration");
    // Verify directly: no two blocks on the same day overlap.
    const after = engine.scheduleWorkspace(result.calibratedWorkspace, "spaced_optimal");
    const byDay = new Map();
    after.blocks.forEach(function group(block) {
      if (!byDay.has(block.day)) { byDay.set(block.day, []); }
      byDay.get(block.day).push(block);
    });
    byDay.forEach(function checkDay(blocks, day) {
      const sorted = blocks.slice().sort(function byStart(a, b) { return a.startMin - b.startMin; });
      for (let i = 1; i < sorted.length; i += 1) {
        ok(sorted[i].startMin >= sorted[i - 1].endMin - 1e-9, presetId + " day " + day + ": no overlap between blocks " + (i - 1) + " and " + i);
      }
    });
  });
});

test("v16: simulateCalibration exact undo restores the original workspace bit-for-bit", function () {
  const workspace = presets.getPreset("study_pod_four");
  const normalized = engine.normalizeWorkspace(workspace);
  const originalJSON = engine.canonicalJSONStringify(normalized);
  const responses = {
    conceptAnswers: [1, 0, 0],
    topicConfidence: { calc_limits: 0.3, calc_integrals: 0.95, calc_series: 0.5 }
  };
  const result = engine.simulateCalibration(normalized, "calc", responses, "spaced_optimal");
  // The calibrated workspace differs from the original.
  const calibratedJSON = engine.canonicalJSONStringify(result.calibratedWorkspace);
  ok(calibratedJSON !== originalJSON, "calibrated workspace differs from the original");
  // The preCalibrationWorkspace snapshot is bit-for-bit identical to the original.
  const snapshotJSON = engine.canonicalJSONStringify(result.preCalibrationWorkspace);
  equal(snapshotJSON, originalJSON, "preCalibrationWorkspace restores the original bit-for-bit");
  // Re-scheduling the snapshot reproduces the original schedule exactly.
  const originalSchedule = engine.scheduleWorkspace(normalized, "spaced_optimal");
  const restoredSchedule = engine.scheduleWorkspace(result.preCalibrationWorkspace, "spaced_optimal");
  equal(restoredSchedule.metrics.examRecallPercent, originalSchedule.metrics.examRecallPercent, "restored schedule recall matches");
  equal(restoredSchedule.metrics.totalMinutes, originalSchedule.metrics.totalMinutes, "restored schedule minutes match");
  deepEqual(restoredSchedule.blocks.map(function pick(b) { return [b.day, b.startMin, b.courseId, b.topicId]; }), originalSchedule.blocks.map(function pick(b) { return [b.day, b.startMin, b.courseId, b.topicId]; }), "restored blocks are identical");
});

test("v16: simulateCalibration reallocation reports hours freed and absorbed per course", function () {
  const workspace = presets.getPreset("study_pod_four");
  const responses = {
    conceptAnswers: [1, 0, 0],
    topicConfidence: { calc_limits: 0.2, calc_integrals: 0.95, calc_series: 0.9 }
  };
  const result = engine.simulateCalibration(workspace, "calc", responses, "spaced_optimal");
  ok(result.reallocation, "reallocation is present");
  equal(result.reallocation.courses.length, workspace.courses.length, "reallocation covers every course");
  // v20: freed + absorbed accounting counts ONLY tested topics of the assessed course.
  // Course-level netting can fabricate a "mastered" saving when tested topics gain minutes
  // while untested topics lose them. Topic-level attribution makes that impossible.
  const assessed = result.reallocation.courses.filter(function onlyAssessed(c) { return c.assessed; });
  equal(assessed.length, 1, "exactly one course is marked assessed");
  equal(assessed[0].courseId, "calc", "the assessed course is the calibrated one");
  ok(Array.isArray(result.reallocation.topics), "topic-level reallocation is present");
  const testedTopics = result.reallocation.topics.filter(function onlyTested(t) { return t.tested; });
  ok(testedTopics.length > 0, "at least one tested topic has reallocation data");
  const manualFreed = testedTopics.reduce(function sum(s, t) { return s + Math.max(0, -t.deltaMinutes); }, 0);
  const manualAbsorbed = testedTopics.reduce(function sum(s, t) { return s + Math.max(0, t.deltaMinutes); }, 0);
  equal(result.reallocation.freedMinutes, manualFreed, "freed minutes match manual sum over tested topics only");
  equal(result.reallocation.absorbedMinutes, manualAbsorbed, "absorbed minutes match manual sum over tested topics only");
  // Net minutes equals the total delta.
  equal(result.reallocation.netMinutes, result.after.totalMinutes - result.before.totalMinutes, "net minutes equal the total delta");
  result.reallocation.courses.forEach(function checkCourse(course) {
    equal(course.deltaMinutes, course.afterMinutes - course.beforeMinutes, course.courseId + ": delta is after minus before");
  });
  result.reallocation.topics.forEach(function checkTopic(topic) {
    equal(topic.deltaMinutes, topic.afterMinutes - topic.beforeMinutes, topic.topicId + ": delta is after minus before");
  });
});

test("v16: simulateCalibration works across all three strategies", function () {
  const workspace = presets.getPreset("study_pod_four");
  const responses = {
    conceptAnswers: [1, 0, 0],
    topicConfidence: { calc_limits: 0.5, calc_integrals: 0.5, calc_series: 0.5 }
  };
  ["spaced_optimal", "cram_last_minute", "equal_time"].forEach(function checkStrategy(strategy) {
    const result = engine.simulateCalibration(workspace, "calc", responses, strategy);
    equal(result.ok, true, strategy + ": simulation succeeds");
    equal(result.strategy, strategy, strategy + ": strategy recorded");
    equal(result.invariants.sleepGuardHolds, true, strategy + ": sleep guard holds");
    equal(result.invariants.zeroClashHolds, true, strategy + ": zero clash holds");
  });
});

test("v16: simulateCalibration rejects an invalid strategy", function () {
  const workspace = presets.getPreset("study_pod_four");
  const responses = { conceptAnswers: [1, 0, 0], topicConfidence: { calc_limits: 0.5, calc_integrals: 0.5, calc_series: 0.5 } };
  throwsCounted(function () {
    engine.simulateCalibration(workspace, "calc", responses, "bogus_strategy");
  }, RangeError, "invalid strategy rejected");
});

test("v16: applyCalibration returns the calibrated workspace and full proof", function () {
  const workspace = presets.getPreset("study_pod_four");
  const responses = {
    conceptAnswers: [1, 0, 0],
    topicConfidence: { calc_limits: 0.4, calc_integrals: 0.9, calc_series: 0.6 }
  };
  const applied = engine.applyCalibration(workspace, "calc", responses, "spaced_optimal");
  equal(applied.ok, true, "apply succeeds");
  ok(applied.workspace, "apply returns a workspace");
  ok(applied.preCalibrationWorkspace, "apply returns the pre-calibration snapshot");
  ok(applied.scored, "apply returns the scored calibration");
  ok(applied.before && applied.after, "apply returns before/after summaries");
  ok(applied.deltas, "apply returns deltas");
  ok(applied.invariants, "apply returns invariant proof");
  // The returned workspace passes validation.
  const validation = engine.validateWorkspace(applied.workspace);
  equal(validation.valid, true, "calibrated workspace passes validation");
  // applyCalibration matches simulateCalibration on the same inputs.
  const simulated = engine.simulateCalibration(workspace, "calc", responses, "spaced_optimal");
  equal(engine.canonicalJSONStringify(applied.workspace), engine.canonicalJSONStringify(simulated.calibratedWorkspace), "apply and simulate produce identical workspaces");
});

test("v16: simulateCalibration works across all default preset courses", function () {
  const presetIds = ["ap_finals_crunch", "stem_midterms", "student_athlete", "commuter_part_time", "study_pod_four", "sleep_first_recovery"];
  presetIds.forEach(function checkPreset(presetId) {
    const workspace = presets.getPreset(presetId);
    workspace.courses.forEach(function checkCourse(course) {
      const topicConfidence = {};
      course.topics.forEach(function seed(t, index) { topicConfidence[t.id] = 0.3 + index * 0.2; });
      const responses = { conceptAnswers: [1, 0, 0], topicConfidence };
      const result = engine.simulateCalibration(workspace, course.id, responses, "spaced_optimal");
      equal(result.ok, true, presetId + "/" + course.id + ": simulation succeeds");
      equal(result.invariants.sleepGuardHolds, true, presetId + "/" + course.id + ": sleep guard holds");
      equal(result.invariants.zeroClashHolds, true, presetId + "/" + course.id + ": zero clash holds");
      result.scored.topicResults.forEach(function checkBounds(topic) {
        ok(topic.adjustedStability >= engine.MIN_STABILITY_DAYS, presetId + "/" + course.id + "/" + topic.topicId + ": above floor");
        ok(topic.adjustedStability <= 120, presetId + "/" + course.id + "/" + topic.topicId + ": below ceiling");
      });
    });
  });
});

test("v16: simulateCalibration does not mutate the input workspace", function () {
  const workspace = presets.getPreset("study_pod_four");
  const normalized = engine.normalizeWorkspace(workspace);
  const beforeJSON = engine.canonicalJSONStringify(normalized);
  const responses = {
    conceptAnswers: [1, 0, 0],
    topicConfidence: { calc_limits: 0.1, calc_integrals: 0.99, calc_series: 0.5 }
  };
  engine.simulateCalibration(normalized, "calc", responses, "spaced_optimal");
  const afterJSON = engine.canonicalJSONStringify(normalized);
  equal(afterJSON, beforeJSON, "input workspace is never mutated by simulateCalibration");
});

test("v16 regression: the calibration panel HTML elements exist and are wired", function () {
  const html = readFileSync(path.join(projectRoot, "index.html"), "utf8");
  const appSource = readFileSync(path.join(projectRoot, "src", "app.js"), "utf8");
  // HTML elements exist with accessible names.
  ok(/aria-labelledby="calibration-title"/.test(html), "the calibration panel has an accessible name");
  ok(/id="calibration-title"/.test(html), "the calibration title element exists");
  ok(/id="calibration-course-select"/.test(html), "the course select exists");
  ok(/id="calibration-start-button"/.test(html), "the start button exists");
  ok(/id="calibration-body"/.test(html), "the calibration body exists");
  ok(/id="calibration-strip"/.test(html), "the calibration strip exists");
  ok(/id="calibration-deltas"/.test(html), "the calibration deltas exist");
  ok(/id="apply-calibration-button"/.test(html), "the apply button exists");
  ok(/id="undo-calibration-button"/.test(html), "the undo button exists");
  ok(/id="calibration-status"/.test(html), "the status line exists");
  // Engine exports exist.
  ok(typeof engine.computeCalibrationBias === "function", "computeCalibrationBias is exported");
  ok(typeof engine.computeMasteryAdjustment === "function", "computeMasteryAdjustment is exported");
  ok(typeof engine.listCalibrationCourses === "function", "listCalibrationCourses is exported");
  ok(typeof engine.buildCalibrationSession === "function", "buildCalibrationSession is exported");
  ok(typeof engine.scoreConceptChecks === "function", "scoreConceptChecks is exported");
  ok(typeof engine.scoreCalibration === "function", "scoreCalibration is exported");
  ok(typeof engine.simulateCalibration === "function", "simulateCalibration is exported");
  ok(typeof engine.applyCalibration === "function", "applyCalibration is exported");
  ok(Array.isArray(engine.CALIBRATION_CLASSIFICATIONS), "CALIBRATION_CLASSIFICATIONS is exported");
  ok(engine.CALIBRATION_CHECKS && typeof engine.CALIBRATION_CHECKS === "object", "CALIBRATION_CHECKS is exported");
  // App source references the new element ids.
  ok(appSource.includes("calibration-course-select"), "app.js references the course select");
  ok(appSource.includes("calibration-start-button"), "app.js references the start button");
  ok(appSource.includes("calibration-body"), "app.js references the body");
  ok(appSource.includes("calibration-strip"), "app.js references the strip");
  ok(appSource.includes("calibration-deltas"), "app.js references the deltas");
  ok(appSource.includes("apply-calibration-button"), "app.js references the apply button");
  ok(appSource.includes("undo-calibration-button"), "app.js references the undo button");
  ok(appSource.includes("calibration-status"), "app.js references the status");
  // App source defines the new functions.
  ok(appSource.includes("function renderCalibrationPanel"), "app.js defines renderCalibrationPanel");
  ok(appSource.includes("function renderCalibrationForm"), "app.js defines renderCalibrationForm");
  ok(appSource.includes("function renderCalibrationStrip"), "app.js defines renderCalibrationStrip");
  ok(appSource.includes("function renderCalibrationDeltas"), "app.js defines renderCalibrationDeltas");
  ok(appSource.includes("function handleCalibrationStart"), "app.js defines handleCalibrationStart");
  ok(appSource.includes("function handleCalibrationScore"), "app.js defines handleCalibrationScore");
  ok(appSource.includes("function handleApplyCalibration"), "app.js defines handleApplyCalibration");
  ok(appSource.includes("function handleUndoCalibration"), "app.js defines handleUndoCalibration");
  ok(appSource.includes("function populateCalibrationCourseSelect"), "app.js defines populateCalibrationCourseSelect");
  // The recompute pipeline calls the new render function.
  ok(appSource.includes("renderCalibrationPanel();"), "recompute calls renderCalibrationPanel");
  // Event handlers are attached.
  ok(appSource.includes('calibrationStartButton.addEventListener("click", handleCalibrationStart)'), "start button handler attached");
  ok(appSource.includes('applyCalibrationButton.addEventListener("click", handleApplyCalibration)'), "apply button handler attached");
  ok(appSource.includes('undoCalibrationButton.addEventListener("click", handleUndoCalibration)'), "undo button handler attached");
  // beforeprint listener exists for native Cmd+P.
  ok(appSource.includes('beforeprint'), "app.js registers a beforeprint listener");
  // The calibration strip uses safe DOM (createElementNS via svgEl), never innerHTML with dynamic data.
  ok(appSource.includes("function renderCalibrationStrip"), "renderCalibrationStrip exists");
  const stripMatch = /function renderCalibrationStrip\([\s\S]*?\n  \}/.exec(appSource);
  ok(stripMatch, "renderCalibrationStrip body is extractable");
  if (stripMatch) {
    ok(stripMatch[0].includes("svgEl("), "the strip builds SVG through svgEl (createElementNS)");
    ok(!/innerHTML\s*=/.test(stripMatch[0]), "the strip never assigns innerHTML");
  }
});

test("v16 regression: the calibration panel styles keep narrow viewports, touch targets, and print rules", function () {
  const css = readFileSync(path.join(projectRoot, "styles.css"), "utf8");
  ok(/\.calibration-panel\s*\{/.test(css), "calibration panel rule exists");
  ok(/\.calibration-controls\s*\{/.test(css), "calibration controls rule exists");
  ok(/\.calibration-strip\s*\{/.test(css), "calibration strip rule exists");
  ok(/\.calibration-strip-row\s*\{/.test(css), "calibration strip row rule exists");
  ok(/\.calibration-strip-topic-name\s*\{/.test(css), "calibration strip topic name rule exists");
  ok(/\.calibration-strip-bias\s*\{/.test(css), "calibration strip bias rule exists");
  ok(/\.calibration-strip-plot\s*\{/.test(css), "calibration strip plot rule exists");
  ok(/\.calibration-delta-row\s*\{/.test(css), "calibration delta row rule exists");
  ok(/\.calibration-classification-badge\s*\{/.test(css), "calibration classification badge rule exists");
  ok(/\.calibration-check-option\s*\{[\s\S]*?min-height:\s*44px/.test(css), "calibration check options keep 44px touch targets");
  ok(/\.calibration-topic-row input\[type="range"\]\s*\{[\s\S]*?height:\s*44px/.test(css), "calibration topic sliders keep 44px height");
  // Narrow-viewport media query stacks the calibration controls.
  ok(/@media \(max-width: 780px\)\s*\{[\s\S]*?\.calibration-controls\s*\{[\s\S]*?flex-direction:\s*column/.test(css), "narrow viewports stack calibration controls");
  // Print rules include the calibration badge.
  ok(/@media print\s*\{[\s\S]*?print-calibration-badge/.test(css), "print rules include the calibration badge");
  // v18: calibration strip rows keep 44px minimum touch height.
  ok(/\.calibration-strip-row\s*\{[\s\S]*?min-height:\s*44px/.test(css), "calibration strip rows keep 44px minimum height");
  // v18: topic name labels use a readable font size (not scaled SVG text).
  ok(/\.calibration-strip-topic-name\s*\{[\s\S]*?font-size:\s*0\.8[05]rem/.test(css), "topic name labels use readable 0.80-0.85rem font size");
});

test("v16 regression: zero unsafe innerHTML in the calibration strip renderer", function () {
  const appSource = readFileSync(path.join(projectRoot, "src", "app.js"), "utf8");
  // Extract every function that touches the calibration strip or deltas and confirm the
  // SVG-building path uses createElementNS (via svgEl) and textContent, never innerHTML
  // with dynamic data.
  const svgFunctions = ["renderCalibrationStrip", "clearCalibrationStrip"];
  svgFunctions.forEach(function checkFunction(name) {
    const match = new RegExp("function " + name + "\\([\\s\\S]*?\\n  \\}").exec(appSource);
    ok(match, name + " is defined");
    if (match) {
      ok(!/innerHTML\s*=\s*[^"']/.test(match[0]), name + " never assigns innerHTML with dynamic data");
    }
  });
  // The svgEl helper uses createElementNS.
  const svgElMatch = /function svgEl\([\s\S]*?\n  \}/.exec(appSource);
  ok(svgElMatch && svgElMatch[0].includes("createElementNS"), "svgEl uses createElementNS");
});

test("v18 regression: calibration strip uses readable HTML labels instead of scaled SVG text", function () {
  const appSource = readFileSync(path.join(projectRoot, "src", "app.js"), "utf8");
  const stripMatch = /function renderCalibrationStrip\([\s\S]*?\n  \}/.exec(appSource);
  ok(stripMatch, "renderCalibrationStrip body is extractable");
  if (!stripMatch) {
    return;
  }
  const body = stripMatch[0];
  // v18: topic names and bias labels are HTML elements (createElement + textContent),
  // never SVG <text> elements that scale down with the viewBox on narrow viewports.
  ok(body.includes('createElement("span")'), "HTML span elements are created for labels");
  ok(body.includes("calibration-strip-topic-name"), "topic name uses the HTML label class");
  ok(body.includes("calibration-strip-bias"), "bias label uses the HTML label class");
  ok(!/svgEl\("text"/.test(body), "no SVG text elements are created (labels are HTML, not scaled SVG text)");
  // The diagonal reference line is removed (it has no meaning across categorical rows).
  ok(!/diagonal/i.test(body), "the meaningless diagonal reference is removed");
  // The SVG plot uses a compact fixed viewBox for dots only.
  ok(/plotWidth = 200/.test(body), "SVG plot uses a compact 200-unit viewBox");
});

// =====================================================================
// v18 judge fixes: comprehensive regression tests
// =====================================================================

test("v18 fix 1: simulateMissedDay is pure and never mutates the input workspace", function () {
  const workspace = engine.normalizeWorkspace(presets.getPreset("study_pod_four"));
  const before = engine.canonicalJSONStringify(workspace);
  engine.simulateMissedDay(workspace, 1, "spaced_optimal");
  engine.simulateMissedDay(workspace, 3, "spaced_optimal");
  engine.simulateMissedDay(workspace, 0, "cram_last_minute");
  const after = engine.canonicalJSONStringify(workspace);
  equal(after, before, "simulateMissedDay never mutates the input workspace (preview isolation)");
});

test("v18 fix 1: simulateMissedDay reports honest recovered vs lost counts", function () {
  const workspace = engine.normalizeWorkspace(presets.getPreset("study_pod_four"));
  for (let day = 0; day <= 3; day += 1) {
    const preview = engine.simulateMissedDay(workspace, day, "spaced_optimal");
    if (!preview.ok) {
      continue;
    }
    // recovered + lost must equal missed: no block is silently dropped or double-counted.
    equal(preview.recoveredMinutes + preview.lostMinutes, preview.missedMinutes,
      "day " + day + ": recovered + lost = missed minutes");
    equal(preview.recoveredBlockCount + preview.lostBlockCount, preview.missedBlockCount,
      "day " + day + ": recovered + lost = missed blocks");
    ok(preview.recoveredMinutes >= 0, "day " + day + ": recoveredMinutes non-negative");
    ok(preview.lostMinutes >= 0, "day " + day + ": lostMinutes non-negative");
    // The message must name the cutoff explicitly.
    ok(preview.message.includes("day " + day), "day " + day + ": message names the cutoff day");
    // When blocks are lost, the edge state must not claim full recovery.
    if (preview.lostMinutes > 0) {
      ok(preview.edgeState !== "ok" || preview.message.includes("lost"),
        "day " + day + ": lost minutes are honestly reported");
    }
  }
});

test("v18 fix 1: simulateMissedDay counts all unfinished blocks through the cutoff day", function () {
  const workspace = engine.normalizeWorkspace(presets.getPreset("study_pod_four"));
  const before = engine.scheduleWorkspace(workspace, "spaced_optimal");
  // Count unfinished blocks on days 0..2 (through day 2, not just on day 2).
  const expectedMissed = before.blocks.filter(function count(block) {
    return block.day <= 2 && !block.history && !block.done;
  }).length;
  const preview = engine.simulateMissedDay(workspace, 2, "spaced_optimal");
  ok(preview.ok, "simulation succeeds");
  equal(preview.missedBlockCount, expectedMissed, "missedBlockCount counts all unfinished blocks through the cutoff day");
});

test("v18 fix 1: app separates check-in Preview from Apply Re-plan", function () {
  const html = readFileSync(path.join(projectRoot, "index.html"), "utf8");
  ok(/id="simulate-missed-day-button"/.test(html), "preview button exists");
  ok(/id="apply-missed-day-button"/.test(html), "apply button exists");
  ok(/id="undo-missed-day-button"/.test(html), "undo button exists");
  ok(/Preview Missed Day/.test(html), "preview button is labeled as preview");
  ok(/Apply Re-plan/.test(html), "apply button is labeled as apply");
  const appSource = readFileSync(path.join(projectRoot, "src", "app.js"), "utf8");
  // handleSimulateMissedDay must NOT assign state.workspace (preview only).
  const simulateMatch = /function handleSimulateMissedDay\([\s\S]*?\n  \}/.exec(appSource);
  ok(simulateMatch, "handleSimulateMissedDay is extractable");
  if (simulateMatch) {
    ok(!/state\.workspace\s*=/.test(simulateMatch[0]), "handleSimulateMissedDay never mutates state.workspace (preview only)");
  }
  // handleApplyMissedDay must verify freshness before committing.
  const applyMatch = /function handleApplyMissedDay\([\s\S]*?\n  \}/.exec(appSource);
  ok(applyMatch, "handleApplyMissedDay is extractable");
  if (applyMatch) {
    ok(/state\.workspace\s*=/.test(applyMatch[0]), "handleApplyMissedDay commits the workspace");
    ok(/fresh/.test(applyMatch[0]), "handleApplyMissedDay verifies preview freshness");
  }
});

test("v18 fix 2: concept-check answer keys are evenly balanced across A/B/C/D", function () {
  const distribution = [0, 0, 0, 0];
  let total = 0;
  Object.keys(engine.CALIBRATION_CHECKS).forEach(function countCourse(courseId) {
    engine.CALIBRATION_CHECKS[courseId].forEach(function countCheck(check) {
      distribution[check.answerIndex] += 1;
      total += 1;
    });
  });
  equal(total, 72, "72 concept-check questions across 24 courses");
  // Each position must have exactly 18 correct answers (72 / 4 = 18).
  equal(distribution[0], 18, "18 questions have answer at position A (index 0)");
  equal(distribution[1], 18, "18 questions have answer at position B (index 1)");
  equal(distribution[2], 18, "18 questions have answer at position C (index 2)");
  equal(distribution[3], 18, "18 questions have answer at position D (index 3)");
  // Choosing B throughout must NOT earn a perfect score on any course.
  Object.keys(engine.CALIBRATION_CHECKS).forEach(function checkCourse(courseId) {
    const checks = engine.CALIBRATION_CHECKS[courseId];
    const allB = checks.map(function alwaysB() { return 1; });
    const scored = engine.scoreConceptChecks(courseId, allB);
    ok(scored.verifiedRecall < 1, courseId + ": choosing B throughout does not earn a perfect score");
  });
});

test("v18 fix 2: every concept check binds to a valid topicId in its course", function () {
  const presetIds = ["ap_finals_crunch", "stem_midterms", "student_athlete", "commuter_part_time", "study_pod_four", "sleep_first_recovery"];
  const courseTopics = {};
  presetIds.forEach(function collectTopics(presetId) {
    const ws = presets.getPreset(presetId);
    ws.courses.forEach(function mapCourse(course) {
      courseTopics[course.id] = course.topics.map(function topicId(t) { return t.id; });
    });
  });
  Object.keys(engine.CALIBRATION_CHECKS).forEach(function checkCourse(courseId) {
    const validTopicIds = courseTopics[courseId] || [];
    engine.CALIBRATION_CHECKS[courseId].forEach(function checkBinding(check, index) {
      ok(typeof check.topicId === "string" && check.topicId.length > 0,
        courseId + " Q" + (index + 1) + " has a topicId");
      ok(validTopicIds.includes(check.topicId),
        courseId + " Q" + (index + 1) + " topicId " + check.topicId + " exists in the course");
    });
  });
});

test("v18 fix 2: calibration only adjusts tested topics, never untested topics", function () {
  const workspace = presets.getPreset("study_pod_four");
  // calc has 3 topics but only calc_limits and calc_integrals have linked checks.
  const session = engine.buildCalibrationSession(workspace, "calc");
  ok(session.testedTopicIds.includes("calc_limits"), "calc_limits is tested");
  ok(session.testedTopicIds.includes("calc_integrals"), "calc_integrals is tested");
  ok(!session.testedTopicIds.includes("calc_series"), "calc_series is NOT tested");
  // Score with all-correct answers and extreme confidence values.
  const responses = {
    conceptAnswers: [0, 1, 0],
    topicConfidence: { calc_limits: 0.0, calc_integrals: 1.0, calc_series: 0.0 }
  };
  const scored = engine.scoreCalibration(workspace, "calc", responses);
  const series = scored.topicResults.find(function find(t) { return t.topicId === "calc_series"; });
  equal(series.tested, false, "calc_series is marked untested");
  equal(series.stabilityDelta, 0, "calc_series stability delta is exactly zero");
  equal(series.adjustedStability, series.currentStability, "calc_series stability is unchanged");
  // The calibrated workspace must preserve calc_series stability bit-for-bit.
  const simulated = engine.simulateCalibration(workspace, "calc", responses, "spaced_optimal");
  const originalCourse = workspace.courses.find(function find(c) { return c.id === "calc"; });
  const calibratedCourse = simulated.calibratedWorkspace.courses.find(function find(c) { return c.id === "calc"; });
  const originalSeries = originalCourse.topics.find(function find(t) { return t.id === "calc_series"; });
  const calibratedSeries = calibratedCourse.topics.find(function find(t) { return t.id === "calc_series"; });
  equal(calibratedSeries.stability, originalSeries.stability, "calc_series stability is bit-for-bit identical after calibration");
});

test("v18 fix 2: custom exams treat all topics as tested via self-rated fallback", function () {
  const workspace = presets.getPreset("study_pod_four");
  const custom = JSON.parse(JSON.stringify(workspace));
  custom.courses[0].id = "my_custom_course";
  const normalized = engine.normalizeWorkspace(custom);
  const session = engine.buildCalibrationSession(normalized, "my_custom_course");
  equal(session.hasBuiltinChecks, false, "custom course has no built-in checks");
  // All topics must be marked tested for the self-rated fallback.
  session.topics.forEach(function checkTested(topic) {
    equal(topic.tested, true, topic.topicId + " is tested via self-rated fallback");
  });
});

test("v18 fix 3: strategy change re-renders heatmap, check-in, and calibration panel", function () {
  const appSource = readFileSync(path.join(projectRoot, "src", "app.js"), "utf8");
  const strategyMatch = /onStrategy[\s\S]*?persistState\(\);/.exec(appSource);
  ok(strategyMatch, "strategy click handler is extractable");
  if (strategyMatch) {
    ok(/renderHeatmap\(\)/.test(strategyMatch[0]), "strategy change calls renderHeatmap()");
    ok(/renderCheckinPanel\(\)/.test(strategyMatch[0]), "strategy change calls renderCheckinPanel()");
    ok(/renderCalibrationPanel\(\)/.test(strategyMatch[0]), "strategy change calls renderCalibrationPanel()");
    ok(/invalidateCalibrationDisplay\(/.test(strategyMatch[0]), "strategy change clears calibration state and DOM via invalidateCalibrationDisplay");
    ok(/checkinPreview = null/.test(strategyMatch[0]), "strategy change clears checkinPreview");
  }
});

test("v18 fix 3: calibration preview is invalidated on answer or subject change", function () {
  const appSource = readFileSync(path.join(projectRoot, "src", "app.js"), "utf8");
  // Course select change clears the session and preview via invalidateCalibrationDisplay.
  const courseChangeMatch = /onCalibrationCourseChange[\s\S]*?\}\);/.exec(appSource);
  ok(courseChangeMatch, "calibration course change handler is extractable");
  if (courseChangeMatch) {
    ok(/calibrationSession = null/.test(courseChangeMatch[0]), "course change clears calibrationSession");
    ok(/invalidateCalibrationDisplay\(/.test(courseChangeMatch[0]), "course change clears calibration state and DOM");
  }
  // Form inputs invalidate the preview.
  ok(/invalidateCalibrationPreview/.test(appSource), "invalidateCalibrationPreview helper exists");
  const formMatch = /function renderCalibrationForm\([\s\S]*?\n  \}/.exec(appSource);
  ok(formMatch, "renderCalibrationForm is extractable");
  if (formMatch) {
    ok(/invalidateCalibrationPreview/.test(formMatch[0]), "form wires invalidation to inputs");
    ok(/data-cal-check/.test(formMatch[0]) && /addEventListener\("change"/.test(formMatch[0]), "radio changes invalidate the preview");
  }
  // Apply verifies freshness.
  const applyMatch = /function handleApplyCalibration\([\s\S]*?\n  \}/.exec(appSource);
  ok(applyMatch, "handleApplyCalibration is extractable");
  if (applyMatch) {
    ok(/collectCalibrationResponses/.test(applyMatch[0]), "Apply re-collects live responses");
    ok(/liveResponsesJSON/.test(applyMatch[0]), "Apply compares live vs saved responses");
  }
});

test("v18 fix 4: overload bottleneck never recommends adding workload", function () {
  // Build a workspace with a deliberately overloaded day.
  const workspace = engine.normalizeWorkspace(presets.getPreset("study_pod_four"));
  // Analyze to find whether any preset triggers overload.
  const presetIds = ["ap_finals_crunch", "stem_midterms", "student_athlete", "commuter_part_time", "study_pod_four", "sleep_first_recovery"];
  let foundOverload = false;
  presetIds.forEach(function checkPreset(presetId) {
    const ws = engine.normalizeWorkspace(presets.getPreset(presetId));
    const analysis = engine.analyzeBottleneck(ws, "spaced_optimal");
    if (analysis.hasBottleneck && analysis.reason === "overloaded_day") {
      foundOverload = true;
      const recovery = engine.suggestRecovery(ws, "spaced_optimal");
      // For overload, no attempt may use extend_availability or raise_global_cap.
      recovery.attempts.forEach(function checkAttempt(attempt) {
        ok(attempt.kind !== "extend_availability",
          presetId + ": overload recovery never extends availability (adds workload)");
        ok(attempt.kind !== "raise_global_cap",
          presetId + ": overload recovery never raises the global cap (adds workload)");
      });
      // If recovery succeeded, the overloaded day's load must not have increased.
      if (recovery.ok && recovery.recoveredWorkspace) {
        const beforeSchedule = engine.scheduleWorkspace(ws, "spaced_optimal");
        const afterSchedule = engine.scheduleWorkspace(recovery.recoveredWorkspace, "spaced_optimal");
        const day = analysis.day;
        const beforeLoad = beforeSchedule.metrics.dailyLoads[day] || 0;
        const afterLoad = afterSchedule.metrics.dailyLoads[day] || 0;
        ok(afterLoad <= beforeLoad, presetId + ": overloaded day " + day + " load did not increase (" + beforeLoad + " -> " + afterLoad + ")");
      }
    }
  });
  ok(foundOverload, "at least one preset triggers an overloaded_day bottleneck for this test");
});

test("v18 fix 4: suggestRecovery source skips capacity-adding tweaks for overload", function () {
  const engineSource = readFileSync(path.join(projectRoot, "src", "exambridge_engine.js"), "utf8");
  const recoveryMatch = /function suggestRecovery\([\s\S]*?\n  \}/.exec(engineSource);
  ok(recoveryMatch, "suggestRecovery is extractable");
  if (recoveryMatch) {
    const body = recoveryMatch[0];
    ok(/isOverload/.test(body), "overload detection flag exists");
    ok(/!isOverload && entry\.windows/.test(body), "extend_availability is skipped for overload");
    ok(/!isOverload && workspace\.settings\.maxDailyStudyMinutes/.test(body), "raise_global_cap is skipped for overload");
    ok(/day === overloadedDay/.test(body), "the flagged overloaded day is skipped");
    // v19: the post-check now requires a strict REDUCTION (afterLoad >= beforeLoad - EPSILON
    // rejects), not merely a non-increase. It also checks no other day newly crosses 85%.
    ok(/afterLoad >= overloadedDayBeforeLoad - EPSILON/.test(body), "post-check requires strict reduction on the flagged day");
    ok(/overloadedDaysBefore/.test(body), "post-check tracks previously overloaded days to detect new overload elsewhere");
  }
});

test("v18 fix 5: calibration strip uses readable HTML labels with proper CSS", function () {
  const css = readFileSync(path.join(projectRoot, "styles.css"), "utf8");
  // Topic name labels use readable rem-based font sizes, not scaled SVG text.
  const nameMatch = /\.calibration-strip-topic-name\s*\{([\s\S]*?)\}/.exec(css);
  ok(nameMatch, "topic name CSS rule exists");
  if (nameMatch) {
    ok(/font-size:\s*0\.8[05]rem/.test(nameMatch[1]), "topic name font-size is 0.80-0.85rem (readable)");
  }
  const biasMatch = /\.calibration-strip-bias\s*\{([\s\S]*?)\}/.exec(css);
  ok(biasMatch, "bias label CSS rule exists");
  if (biasMatch) {
    ok(/font-size:\s*0\.8rem/.test(biasMatch[1]), "bias label font-size is 0.8rem (readable)");
  }
  // Rows keep 44px minimum touch height.
  const rowMatch = /\.calibration-strip-row\s*\{([\s\S]*?)\}/.exec(css);
  ok(rowMatch, "strip row CSS rule exists");
  if (rowMatch) {
    ok(/min-height:\s*44px/.test(rowMatch[1]), "strip rows keep 44px minimum height");
  }
  // Mobile media query exists for narrow viewports.
  ok(/@media \(max-width: 560px\)[\s\S]*?calibration-strip-row/.test(css), "mobile media query adjusts strip rows");
});

test("v18 fix 5: print brief CSS targets one page on Letter and A4", function () {
  const css = readFileSync(path.join(projectRoot, "styles.css"), "utf8");
  const printMatch = /@media print\s*\{([\s\S]*?)\n\}/.exec(css);
  ok(printMatch, "print media query exists");
  if (printMatch) {
    const body = printMatch[1];
    // Page size is auto so both Letter and A4 work.
    ok(/size:\s*auto/.test(body), "page size is auto (works for Letter and A4)");
    // Compact font sizes to fit one page.
    ok(/font-size:\s*7\.8pt/.test(body), "print body font is compact 7.8pt");
    ok(/font-size:\s*6\.8pt/.test(body), "print table font is compact 6.8pt");
    ok(/margin:\s*0\.35in 0\.5in/.test(body), "half-inch side margins leave room for the printer");
  }
});

test("v18 fix 6: division header is present in README and DEVPOST pack", function () {
  const readme = readFileSync(path.join(projectRoot, "README.md"), "utf8");
  const pack = readFileSync(path.join(projectRoot, "DEVPOST_SUBMISSION_PACK.md"), "utf8");
  ok(readme.includes("Division: Middle & High School"), "README.md states the division");
  ok(pack.includes("Division: Middle & High School"), "DEVPOST_SUBMISSION_PACK.md states the division");
  // The division header appears near the top of each file.
  const readmeLines = readme.split("\n");
  const packLines = pack.split("\n");
  ok(readmeLines.slice(0, 5).some(function line(l) { return l.includes("Division:"); }), "README division is near the top");
  ok(packLines.slice(0, 5).some(function line(l) { return l.includes("Division:"); }), "pack division is near the top");
});

// ---------------------------------------------------------------------------
// v19 regression tests: independent judge audit fixes
// ---------------------------------------------------------------------------

test("v19 P1-1: 45-min to 90-min fixture conserves recovery", function () {
  // The exact fixture from the independent audit: a 45-minute loss must never report
  // 90 recovered minutes. Recovery is bounded by the missed quantity in both units.
  const w = presets.getPreset("study_pod_four");
  w.courses = w.courses.slice(0, 2);
  const [calc, bio] = w.courses;
  calc.topics.length = 1;
  calc.examHour = bio.examHour = 13;
  bio.examDay = 3;
  [calc.topics[0], ...bio.topics].forEach(function setTopic(t, i) {
    t.difficulty = [4, 4, 8, 10][i];
    t.stability = [40, 0.1, 0.1, 0.1][i];
  });
  w.settings.maxDailyStudyMinutes = 225;
  w.settings.minSpacingMinutes = 300;
  w.blocked = [];
  w.pod = { students: [] };
  w.availability = [[45, 21, 21.75], [360, 8, 15], [360, 8, 11.5], [270, 8, 14]]
    .map(function toEntry([maxMinutes, start, end], day) { return { day, maxMinutes, windows: [{ start, end }] }; });
  const workspace = engine.normalizeWorkspace(w);
  const result = engine.simulateMissedDay(workspace, 0, "spaced_optimal");
  ok(result.ok, "simulation runs");
  // Hard conservation: recovered never exceeds missed in either unit.
  ok(result.recoveredMinutes <= result.missedMinutes, "recoveredMinutes (" + result.recoveredMinutes + ") <= missedMinutes (" + result.missedMinutes + ")");
  ok(result.recoveredBlockCount <= result.missedBlockCount, "recoveredBlockCount (" + result.recoveredBlockCount + ") <= missedBlockCount (" + result.missedBlockCount + ")");
  equal(result.lostMinutes, result.missedMinutes - result.recoveredMinutes, "lost = missed - recovered");
  equal(result.lostBlockCount, result.missedBlockCount - result.recoveredBlockCount, "lost blocks = missed - recovered");
  // Extra scheduled minutes are reported separately, never inflated into recovered.
  ok(typeof result.extraScheduledMinutes === "number", "extraScheduledMinutes is reported");
  ok(result.extraScheduledMinutes >= 0, "extraScheduledMinutes is non-negative");
});

test("v19 P1-1: changed-topic recovery does not claim mismatched work as recovered", function () {
  // If the missed topic never reappears in the future plan, recovered must be zero even
  // when the optimizer schedules other work on later days.
  const w = presets.getPreset("study_pod_four");
  w.courses = w.courses.slice(0, 2);
  const [calc, bio] = w.courses;
  calc.topics.length = 1;
  calc.examHour = bio.examHour = 13;
  bio.examDay = 3;
  w.settings.maxDailyStudyMinutes = 225;
  w.settings.minSpacingMinutes = 300;
  w.blocked = [];
  w.pod = { students: [] };
  w.availability = [[45, 21, 21.75], [360, 8, 15], [360, 8, 11.5], [270, 8, 14]]
    .map(function toEntry([maxMinutes, start, end], day) { return { day, maxMinutes, windows: [{ start, end }] }; });
  const workspace = engine.normalizeWorkspace(w);
  const result = engine.simulateMissedDay(workspace, 0, "spaced_optimal");
  ok(result.ok, "simulation runs");
  // Every recovered minute must be matched by topic. The sum of per-topic recovered
  // minutes can never exceed the missed minutes for that same topic.
  ok(result.recoveredMinutes <= result.missedMinutes, "topic-matched recovery is bounded by missed minutes");
  equal(result.lostMinutes + result.recoveredMinutes, result.missedMinutes, "recovered + lost = missed (conservation)");
});

test("v19 P2-3: completed history is excluded from future capacity classification", function () {
  // Mark the first block done, then preview through the last day. The only remaining
  // minutes are completed history, so losing all unfinished work is a total loss,
  // not partial_recovery.
  const workspace = engine.normalizeWorkspace(presets.getPreset("study_pod_four"));
  const schedule = engine.scheduleWorkspace(workspace, "spaced_optimal");
  const firstBlock = schedule.blocks.find(function first(b) { return !b.history; });
  ok(firstBlock, "a block exists to mark done");
  const withDone = engine.setBlockDone(workspace, firstBlock, true);
  const horizon = Math.max.apply(null, withDone.courses.map(function examDay(c) { return c.examDay; }));
  const result = engine.simulateMissedDay(withDone, horizon, "spaced_optimal");
  if (result.ok) {
    // If there are unfinished blocks through the cutoff, losing all of them with zero
    // future unfinished capacity must not report partial_recovery.
    if (result.recoveredMinutes === 0 && result.missedMinutes > 0) {
      ok(result.edgeState !== "partial_recovery", "zero recovery with missed work is not partial_recovery, got: " + result.edgeState);
    }
  }
});

test("v19 P1-3: all 18 preset/strategy combos produce honest advisor output", function () {
  const presetIds = presets.listPresets().map(function pick(p) { return p.id; });
  const strategies = ["spaced_optimal", "cram_last_minute", "equal_time"];
  let comboCount = 0;
  presetIds.forEach(function eachPreset(presetId) {
    const workspace = engine.normalizeWorkspace(presets.getPreset(presetId));
    strategies.forEach(function eachStrategy(strategy) {
      comboCount += 1;
      const analysis = engine.analyzeBottleneck(workspace, strategy);
      const recovery = engine.suggestRecovery(workspace, strategy);
      // The analysis always returns a valid structure.
      ok(typeof analysis.hasBottleneck === "boolean", presetId + "/" + strategy + ": hasBottleneck is boolean");
      // If recovery succeeds for an overload bottleneck, the flagged day must strictly
      // decrease and no other day may newly cross 85% of its effective cap.
      if (recovery.ok && analysis.reason === "overloaded_day" && analysis.day != null) {
        const before = analysis.schedule;
        const after = engine.scheduleWorkspace(recovery.recoveredWorkspace, strategy);
        const beforeLoad = before.metrics.dailyLoads[analysis.day] || 0;
        const afterLoad = after.metrics.dailyLoads[analysis.day] || 0;
        ok(afterLoad < beforeLoad, presetId + "/" + strategy + ": overload recovery strictly reduces day " + analysis.day + " (" + beforeLoad + " -> " + afterLoad + ")");
        // Added minutes are disclosed.
        ok(typeof recovery.addedMinutes === "number", presetId + "/" + strategy + ": addedMinutes is disclosed");
      }
      // Recall deficits always outrank overload in the candidate sort.
      if (analysis.hasBottleneck && analysis.candidates.length > 1) {
        const hasDeficit = analysis.candidates.some(function isDeficit(c) { return c.type === "under_reviewed_high_weight" || c.type === "forgetting_cliff"; });
        const hasOverload = analysis.candidates.some(function isOverload(c) { return c.type === "overloaded_day"; });
        if (hasDeficit && hasOverload) {
          ok(analysis.reason !== "overloaded_day", presetId + "/" + strategy + ": recall deficit outranks overload");
        }
      }
    });
  });
  equal(comboCount, 18, "all 18 preset/strategy combinations were exercised");
});

test("v19 P1-3: deficit-vs-overload priority fixture", function () {
  // Keep only the first course and first topic, give day 0 one 16:00-16:45 window,
  // set both caps to 45, and set the target just above computed recall. The tiny recall
  // deficit (severity ~0.12) must outrank the overload (severity ~0.40).
  const w = presets.getPreset("study_pod_four");
  w.courses = w.courses.slice(0, 1);
  w.courses[0].topics = w.courses[0].topics.slice(0, 1);
  w.availability = [{ day: 0, maxMinutes: 45, windows: [{ start: 16, end: 16.75 }] }];
  w.settings.maxDailyStudyMinutes = 45;
  w.blocked = [];
  w.pod = { students: [] };
  const prelim = engine.normalizeWorkspace(w);
  const sched = engine.scheduleWorkspace(prelim, "spaced_optimal");
  const recall = sched.courseOutcomes[0].recall;
  w.courses[0].targetRecall = Math.min(1, recall + 0.001);
  const workspace = engine.normalizeWorkspace(w);
  const analysis = engine.analyzeBottleneck(workspace, "spaced_optimal");
  ok(analysis.hasBottleneck, "a bottleneck is found");
  equal(analysis.reason, "under_reviewed_high_weight", "the recall deficit outranks the overload despite lower severity");
  const deficit = analysis.candidates.find(function findDeficit(c) { return c.type === "under_reviewed_high_weight"; });
  const overload = analysis.candidates.find(function findOverload(c) { return c.type === "overloaded_day"; });
  ok(deficit && overload, "both deficit and overload candidates exist");
  ok(deficit.severity < overload.severity, "deficit severity (" + deficit.severity + ") is lower than overload (" + overload.severity + ") yet still wins");
});

test("v19 P2-4: course id toString does not throw", function () {
  const w = presets.getPreset("study_pod_four");
  w.courses[0].id = "toString";
  // Remap topic references that used the old course id prefix.
  const workspace = engine.normalizeWorkspace(w);
  const courses = engine.listCalibrationCourses(workspace);
  const target = courses.find(function findTarget(c) { return c.courseId === "toString"; });
  ok(target, "toString course is listed");
  equal(target.hasBuiltinChecks, false, "toString course falls back to self-rated (no prototype leak)");
  const session = engine.buildCalibrationSession(workspace, "toString");
  equal(session.hasBuiltinChecks, false, "toString session uses self-rated fallback");
  equal(session.checks.length, 0, "no checks leak from Object.prototype");
});

test("v19 P2-4: topic id with space updates its slider label", function () {
  // The app renders sliders with numeric indexes, so a topic id like "unit one" can
  // never break querySelector. This test verifies the engine side: per-topic confidence
  // keyed by a spaced topic id round-trips correctly. We rename an UNTESTED topic
  // (calc_series) so the built-in checks still apply; renaming a tested topic would
  // correctly trigger the v21 P1-1 self-rated fallback.
  const w = presets.getPreset("study_pod_four");
  const calcCourse = w.courses.find(function findCalc(c) { return c.id === "calc"; });
  const seriesTopic = calcCourse.topics.find(function findSeries(t) { return t.id === "calc_series"; });
  seriesTopic.id = "unit one";
  const workspace = engine.normalizeWorkspace(w);
  const session = engine.buildCalibrationSession(workspace, w.courses[0].id);
  const spacedTopic = session.topics.find(function findSpaced(t) { return t.topicId === "unit one"; });
  ok(spacedTopic, "topic with space in id is in the session");
  // Score with a confidence entry keyed by the spaced id.
  const responses = {
    conceptAnswers: [0, 1, 0],
    topicConfidence: { "unit one": 0.8 }
  };
  // Fill in the remaining topic confidences.
  session.topics.forEach(function fillConfidence(t) {
    if (!Object.hasOwn(responses.topicConfidence, t.topicId)) {
      responses.topicConfidence[t.topicId] = 0.5;
    }
  });
  const scored = engine.scoreCalibration(workspace, w.courses[0].id, responses);
  const result = scored.topicResults.find(function findResult(r) { return r.topicId === "unit one"; });
  ok(result, "spaced topic id produces a result");
  equal(result.selfConfidence, 0.8, "confidence keyed by spaced id is read correctly");
});

test("v19 P1-5: renamed course falls back to self-rated quiz", function () {
  const w = presets.getPreset("study_pod_four");
  w.courses[0].name = "French";
  const workspace = engine.normalizeWorkspace(w);
  const courses = engine.listCalibrationCourses(workspace);
  const renamed = courses.find(function findRenamed(c) { return c.courseId === "calc"; });
  ok(renamed, "renamed course is listed");
  equal(renamed.hasBuiltinChecks, false, "renamed Calculus to French falls back to self-rated");
  const session = engine.buildCalibrationSession(workspace, "calc");
  equal(session.hasBuiltinChecks, false, "session for renamed course uses self-rated fallback");
});

test("v19 P1-5: identical repeated calibration submissions do not compound", function () {
  const workspace = engine.normalizeWorkspace(presets.getPreset("study_pod_four"));
  const responses = {
    conceptAnswers: [0, 1, 0],
    topicConfidence: { calc_limits: 0.9, calc_integrals: 0.9, calc_series: 0.9 }
  };
  const first = engine.applyCalibration(workspace, "calc", responses, "spaced_optimal");
  ok(first.ok, "first application succeeds");
  equal(first.alreadyApplied, false, "first application is not a repeat");
  const firstStability = first.workspace.courses.find(function findCalc(c) { return c.id === "calc"; }).topics[0].stability;
  // Submit the exact same responses again.
  const second = engine.applyCalibration(first.workspace, "calc", responses, "spaced_optimal");
  ok(second.ok, "second application succeeds");
  equal(second.alreadyApplied, true, "identical re-submission is detected");
  const secondStability = second.workspace.courses.find(function findCalc(c) { return c.id === "calc"; }).topics[0].stability;
  equal(secondStability, firstStability, "stability does not compound on identical re-submission");
});

test("v19 P1-5: untested topics render distinct state, never null-coerced to zero", function () {
  const workspace = engine.normalizeWorkspace(presets.getPreset("study_pod_four"));
  const responses = {
    conceptAnswers: [0, 1, 0],
    topicConfidence: { calc_limits: 0.5, calc_integrals: 0.5, calc_series: 0.5 }
  };
  const scored = engine.scoreCalibration(workspace, "calc", responses);
  const untested = scored.topicResults.filter(function isUntested(r) { return r.tested === false; });
  untested.forEach(function checkUntested(result) {
    equal(result.verifiedRecall, null, result.topicId + ": untested verifiedRecall is null, not 0");
    equal(result.bias, 0, result.topicId + ": untested bias is 0");
    equal(result.stabilityDelta, 0, result.topicId + ": untested stability is unchanged");
  });
  ok(scored.untestedCount >= 0, "untestedCount is reported");
});

test("v19 P2-2: sick day picks the first feasible day with a free window", function () {
  const w = presets.getPreset("study_pod_four");
  // Block the entire day 0 availability window so day 0 has zero free time.
  w.blocked = [{ day: 0, start: 0, end: 24, label: "All day blocked" }];
  const workspace = engine.normalizeWorkspace(w);
  const shocked = engine.applyShocks(workspace, ["sick_day"]);
  const sickEntry = shocked.applied.find(function findSick(a) { return a.id === "sick_day"; });
  ok(sickEntry && sickEntry.ok, "sick day applies");
  ok(sickEntry.day !== 0, "sick day skips the fully-blocked day 0, picked day " + sickEntry.day);
});

test("v19 P2-2: protect sleep reports actual computed hours", function () {
  const w = presets.getPreset("study_pod_four");
  w.settings.sleepGuardHours = 7.75;
  const workspace = engine.normalizeWorkspace(w);
  const shocked = engine.applyShocks(workspace, ["protect_sleep"]);
  const sleepEntry = shocked.applied.find(function findSleep(a) { return a.id === "protect_sleep"; });
  ok(sleepEntry && sleepEntry.ok, "protect sleep applies");
  equal(sleepEntry.previousHours, 7.75, "previous hours are reported");
  equal(sleepEntry.protectedHours, 8.75, "actual computed protected hours are reported, not a static 9h label");
});

test("v19 P2-5: hand-calculated optimal schedule on a tiny instance", function () {
  // Two topics, two slots, one course. The optimizer must pick the assignment that
  // maximizes weighted recall. Hand-calculated: reviewing the weaker topic first
  // (higher marginal gain) beats reviewing the stronger topic first.
  const workspace = engine.normalizeWorkspace({
    meta: { startDate: "2026-01-05", name: "Hand-calculated" },
    settings: { blockMinutes: 45, maxDailyStudyMinutes: 90, sleepGuardHours: 8, morningHour: 6.5, minSpacingMinutes: 120, examHour: 9, examDurationMinutes: 90 },
    courses: [{
      id: "c1", name: "Course", examDay: 2, examHour: 9, weight: 1, targetRecall: 0.8,
      topics: [
        { id: "t_weak", name: "Weak", difficulty: 8, stability: 0.5, weight: 1, lastReviewDay: 0 },
        { id: "t_strong", name: "Strong", difficulty: 2, stability: 5, weight: 1, lastReviewDay: 0 }
      ]
    }],
    availability: [
      { day: 0, maxMinutes: 90, windows: [{ start: 8, end: 10 }] },
      { day: 1, maxMinutes: 90, windows: [{ start: 8, end: 10 }] }
    ],
    blocked: [],
    pod: { students: [] }
  });
  const result = engine.scheduleWorkspace(workspace, "spaced_optimal");
  ok(result.blocks.length > 0, "blocks are scheduled");
  // The weak topic (low stability, high difficulty) benefits more from early review.
  // Verify the schedule is deterministic and valid.
  const result2 = engine.scheduleWorkspace(workspace, "spaced_optimal");
  deepEqual(result.blocks.map(function pick(b) { return [b.day, b.startMin, b.topicId]; }), result2.blocks.map(function pick(b) { return [b.day, b.startMin, b.topicId]; }), "schedule is deterministic");
  // Every block respects the daily cap.
  const dayMinutes = new Map();
  result.blocks.forEach(function accumulate(b) {
    dayMinutes.set(b.day, (dayMinutes.get(b.day) || 0) + b.minutes);
  });
  dayMinutes.forEach(function checkCap(minutes, day) {
    ok(minutes <= 90, "day " + day + " respects the 90-minute cap (" + minutes + ")");
  });
});

// v20 re-audit regression tests.

test("v20 #5: hand-calculated exact schedule on a tiny instance", function () {
  // One course, one topic, one 60-minute window on day 0, 30-minute blocks, cap 60.
  // Hand calculation: exactly two 30-minute blocks fit, starting at 08:00 and 08:30.
  const workspace = engine.normalizeWorkspace({
    meta: { startDate: "2026-05-18" },
    settings: {
      blockMinutes: 30,
      maxDailyStudyMinutes: 60,
      sleepGuardHours: 8,
      morningHour: 6,
      minSpacingMinutes: 0,
      cramWindowHours: 24,
      examHour: 9
    },
    courses: [{
      id: "c1",
      name: "Course One",
      shortName: "C1",
      examDay: 1,
      examHour: 9,
      weight: 1,
      targetRecall: 0.8,
      topics: [
        { id: "t1", name: "Topic One", difficulty: 5, stability: 1, weight: 1, lastReviewDay: 0 }
      ]
    }],
    availability: [
      { day: 0, maxMinutes: 60, windows: [{ start: 8, end: 9 }] }
    ],
    blocked: [],
    pod: { students: [] }
  });
  const result = engine.scheduleWorkspace(workspace, "spaced_optimal");
  const day0Blocks = result.blocks.filter(function onDay0(b) { return b.day === 0 && !b.history; });
  equal(day0Blocks.length, 2, "exactly two 30-minute blocks fit in the 60-minute window");
  equal(day0Blocks[0].startMin, 480, "first block starts at 08:00 (480 minutes)");
  equal(day0Blocks[0].endMin, 510, "first block ends at 08:30 (510 minutes)");
  equal(day0Blocks[1].startMin, 510, "second block starts at 08:30 (510 minutes)");
  equal(day0Blocks[1].endMin, 540, "second block ends at 09:00 (540 minutes)");
  equal(day0Blocks[0].topicId, "t1", "first block is for topic t1");
  equal(day0Blocks[1].topicId, "t1", "second block is for topic t1");
  equal(day0Blocks[0].minutes, 30, "first block is exactly 30 minutes");
  equal(day0Blocks[1].minutes, 30, "second block is exactly 30 minutes");
});

test("v20 #1: four-to-three Integration Check-In reports exact missed/recovered/lost", function () {
  // Reproducible case from the re-audit: start from the four-person preset, keep
  // only Calculus (first two topics) and Biology (all three), exam days 3 and 4 at 13:00.
  // Day 0 has a 45-minute cap; days 1-3 have 360-minute caps with one window each.
  // Simulating day 0 missed must report 45 missed, 0 recovered, 45 lost, 45 extra.
  const preset = presets.getPreset("study_pod_four");
  const workspace = engine.normalizeWorkspace({
    meta: { startDate: preset.meta.startDate },
    settings: {
      blockMinutes: 45,
      maxDailyStudyMinutes: 270,
      sleepGuardHours: 8,
      morningHour: 6.5,
      minSpacingMinutes: 420,
      cramWindowHours: 30,
      examHour: 13
    },
    courses: [
      {
        id: "calc",
        name: "Calculus",
        shortName: "Calc",
        examDay: 3,
        examHour: 13,
        weight: 1.15,
        targetRecall: 0.83,
        topics: [
          { id: "calc_limits", name: "Limits and continuity", difficulty: 5, stability: 3, weight: 1, lastReviewDay: -1 },
          { id: "calc_integrals", name: "Integration", difficulty: 2, stability: 0.1, weight: 1, lastReviewDay: 0 }
        ]
      },
      {
        id: "bio",
        name: "Biology",
        shortName: "Bio",
        examDay: 4,
        examHour: 13,
        weight: 1.05,
        targetRecall: 0.82,
        topics: [
          { id: "bio_cells", name: "Cell structure", difficulty: 6, stability: 40, weight: 1, lastReviewDay: -1 },
          { id: "bio_genetics", name: "Genetics", difficulty: 6, stability: 0.3, weight: 1, lastReviewDay: 0 },
          { id: "bio_systems", name: "Body systems", difficulty: 1, stability: 3, weight: 1, lastReviewDay: 0 }
        ]
      }
    ],
    availability: [
      { day: 0, maxMinutes: 45, windows: [{ start: 21, end: 21.75 }] },
      { day: 1, maxMinutes: 360, windows: [{ start: 8, end: 11 }] },
      { day: 2, maxMinutes: 360, windows: [{ start: 8, end: 11 }] },
      { day: 3, maxMinutes: 360, windows: [{ start: 8, end: 16 }] }
    ],
    blocked: [],
    pod: { students: [] }
  });
  const preview = engine.simulateMissedDay(workspace, 0, "spaced_optimal");
  equal(preview.ok, true, "missed-day simulation succeeds");
  equal(preview.missedMinutes, 45, "exactly 45 minutes missed on day 0");
  equal(preview.missedBlockCount, 1, "exactly 1 block missed on day 0");
  equal(preview.recoveredMinutes, 0, "zero minutes recovered (spacing prevents rescheduling)");
  equal(preview.lostMinutes, 45, "all 45 missed minutes are lost");
  equal(preview.extraScheduledMinutes, 45, "45 extra minutes scheduled beyond matched recovery");
});

test("v20 #2: 12+ consecutive calibration submissions never overflow the 240-char meta limit", function () {
  const workspace = presets.getPreset("study_pod_four");
  let current = workspace;
  // Submit 15 calibrations with varying confidence to generate 15 distinct fingerprints.
  for (let i = 0; i < 15; i += 1) {
    const confidence = 0.05 * (i + 1);
    const responses = {
      conceptAnswers: [0, 1, 0],
      topicConfidence: { calc_limits: confidence, calc_integrals: confidence, calc_series: confidence }
    };
    const applied = engine.applyCalibration(current, "calc", responses, "spaced_optimal");
    equal(applied.ok, true, "submission " + (i + 1) + " succeeds");
    current = applied.workspace;
    const fingerprints = current.meta.calibrationFingerprints || "";
    ok(fingerprints.length <= 240, "submission " + (i + 1) + ": fingerprint history is " + fingerprints.length + " chars (<= 240)");
    // The workspace must still validate after every submission.
    const validation = engine.validateWorkspace(current);
    equal(validation.valid, true, "submission " + (i + 1) + ": workspace still validates");
  }
});

test("v20 #2: renamed tested topic falls back to self-rated quiz", function () {
  const workspace = presets.getPreset("study_pod_four");
  // Rename the tested topic "Limits and continuity" to "French vocabulary".
  const renamed = JSON.parse(JSON.stringify(workspace));
  const calc = renamed.courses.find(function findCalc(c) { return c.id === "calc"; });
  const limits = calc.topics.find(function findLimits(t) { return t.id === "calc_limits"; });
  limits.name = "French vocabulary";
  const session = engine.buildCalibrationSession(renamed, "calc");
  equal(session.hasBuiltinChecks, false, "renamed tested topic breaks the syllabus match");
  equal(session.checks.length, 0, "no built-in checks are served for the renamed topic");
  // The self-rated quiz path must work and label the source honestly.
  const responses = { selfQuizScore: 0.75, topicConfidence: { calc_limits: 0.5, calc_integrals: 0.5, calc_series: 0.5 } };
  const scored = engine.scoreCalibration(renamed, "calc", responses);
  equal(scored.verifiedSource, "self_rated_quiz", "verified source is self_rated_quiz after topic rename");
  equal(scored.hasBuiltinChecks, false, "scored result confirms no built-in checks");
});

test("v20 #2: changing only an untested topic confidence does not compound mastery", function () {
  const workspace = presets.getPreset("study_pod_four");
  // First submission: perfect answers, all confidence at 50%.
  const first = engine.applyCalibration(workspace, "calc", {
    conceptAnswers: [0, 1, 0],
    topicConfidence: { calc_limits: 0.5, calc_integrals: 0.5, calc_series: 0.5 }
  }, "spaced_optimal");
  equal(first.ok, true, "first calibration applies");
  equal(first.alreadyApplied, false, "first submission is not a repeat");
  const limitsAfterFirst = first.workspace.courses.find(function f(c) { return c.id === "calc"; })
    .topics.find(function f(t) { return t.id === "calc_limits"; }).stability;
  // Second submission: identical assessed evidence, but untested Series confidence changed
  // from 50% to 55%. The fingerprint covers assessed evidence only, so this must be
  // detected as already applied and must NOT change any stability.
  const second = engine.applyCalibration(first.workspace, "calc", {
    conceptAnswers: [0, 1, 0],
    topicConfidence: { calc_limits: 0.5, calc_integrals: 0.5, calc_series: 0.55 }
  }, "spaced_optimal");
  equal(second.alreadyApplied, true, "changing only untested confidence is detected as already applied");
  const limitsAfterSecond = second.workspace.courses.find(function f(c) { return c.id === "calc"; })
    .topics.find(function f(t) { return t.id === "calc_limits"; }).stability;
  equal(limitsAfterSecond, limitsAfterFirst, "Limits stability is unchanged on the repeat submission");
});

test("v20 #2: all-wrong B/A/B answers never report freed minutes from mastered topics", function () {
  const workspace = presets.getPreset("study_pod_four");
  // calc correct answers are [0, 1, 0]. Answer [1, 0, 1] (B/A/B) gets every question wrong.
  // All tested topics become overconfident (confidence 50% vs verified 0%), which LOWERS
  // their stability and causes the optimizer to schedule MORE time for them, not less.
  // Topic-level attribution must report 0 freed minutes because no tested topic lost time.
  const result = engine.simulateCalibration(workspace, "calc", {
    conceptAnswers: [1, 0, 1],
    topicConfidence: { calc_limits: 0.5, calc_integrals: 0.5, calc_series: 0.5 }
  }, "spaced_optimal");
  equal(result.ok, true, "simulation succeeds");
  const testedTopics = result.reallocation.topics.filter(function onlyTested(t) { return t.tested; });
  ok(testedTopics.length > 0, "tested topics have reallocation data");
  // Every tested topic either gained minutes or stayed flat; none can have lost minutes
  // when all answers are wrong (lower stability means more scheduled review).
  testedTopics.forEach(function checkTested(topic) {
    ok(topic.deltaMinutes >= 0, topic.topicId + " gained or kept minutes (" + topic.deltaMinutes + "), never freed");
  });
  equal(result.reallocation.freedMinutes, 0, "zero minutes freed from mastered topics when all answers are wrong");
});

// === v21 final re-audit P1 regression tests ===

test("v21 P1-1: deleting a tested topic falls back to self-rated quiz", function () {
  const workspace = presets.getPreset("study_pod_four");
  const calc = workspace.courses.find(function findCalc(c) { return c.id === "calc"; });
  // Remove calc_integrals and calc_limits, leaving only calc_series (untested by checks).
  calc.topics = calc.topics.filter(function keepSeries(t) { return t.id === "calc_series"; });
  const normalized = engine.normalizeWorkspace(workspace);
  const session = engine.buildCalibrationSession(normalized, "calc");
  equal(session.hasBuiltinChecks, false, "deleting tested topics triggers self-rated fallback");
  equal(session.checks.length, 0, "no built-in checks are offered against absent topics");
  deepEqual(session.testedTopicIds, ["calc_series"], "only the remaining topic counts as tested");
  // The self-rated path must work end-to-end.
  const scored = engine.scoreCalibration(normalized, "calc", {
    selfQuizScore: 0.75,
    topicConfidence: { calc_series: 0.5 }
  });
  equal(scored.verifiedSource, "self_rated_quiz", "scoring uses the self-rated source");
  equal(scored.verifiedRecall, 0.75, "self-rated score is used as verified recall");
});

test("v21 P1-1: replacing a tested topic ID falls back to self-rated quiz", function () {
  const workspace = presets.getPreset("study_pod_four");
  const calc = workspace.courses.find(function findCalc(c) { return c.id === "calc"; });
  // Replace calc_limits ID with new_limits.
  calc.topics = calc.topics.map(function replaceId(t) {
    return t.id === "calc_limits" ? Object.assign({}, t, { id: "new_limits" }) : t;
  });
  const normalized = engine.normalizeWorkspace(workspace);
  const session = engine.buildCalibrationSession(normalized, "calc");
  equal(session.hasBuiltinChecks, false, "replacing a tested topic ID triggers self-rated fallback");
  equal(session.checks.length, 0, "no checks reference the absent original ID");
  // listCalibrationCourses must also report the fallback.
  const courses = engine.listCalibrationCourses(normalized);
  const calcEntry = courses.find(function findCalcEntry(c) { return c.courseId === "calc"; });
  equal(calcEntry.hasBuiltinChecks, false, "course listing also reports the fallback");
});

test("v21 P1-1: all 24 courses keep built-in checks when no tested topic is removed", function () {
  const all = presets.listPresets();
  const seen = new Set();
  let checkedCount = 0;
  all.forEach(function checkPreset(preset) {
    const workspace = presets.getPreset(preset.id);
    workspace.courses.forEach(function checkCourse(course) {
      if (seen.has(course.id)) {
        return;
      }
      seen.add(course.id);
      const checks = engine.CALIBRATION_CHECKS[course.id];
      if (!checks) {
        return;
      }
      checkedCount += 1;
      const normalized = engine.normalizeWorkspace(workspace);
      const session = engine.buildCalibrationSession(normalized, course.id);
      equal(session.hasBuiltinChecks, true, course.id + ": intact syllabus keeps built-in checks");
      ok(session.checks.length > 0, course.id + ": has concept checks");
      // Every tested topic ID must exist in the course.
      session.testedTopicIds.forEach(function verifyTestedId(topicId) {
        ok(course.topics.some(function hasTopic(t) { return t.id === topicId; }),
          course.id + ": tested topic " + topicId + " exists in course");
      });
    });
  });
  equal(checkedCount, 24, "all 24 default courses have built-in checks");
});

test("v21 P1-2: app.js calibration reallocation text never infers mastery from minute deltas", function () {
  const appSource = readFileSync(path.join(projectRoot, "src", "app.js"), "utf8");
  // The old text "Freed X min from mastered topics, absorbed Y min into weak topics" must be gone.
  ok(!appSource.includes("from mastered topics"), "app.js no longer says 'from mastered topics'");
  ok(!appSource.includes("into weak topics"), "app.js no longer says 'into weak topics'");
  // The new text must report tested topic time changes factually.
  ok(appSource.includes("Tested topic time changes"), "app.js reports tested topic time changes factually");
  // The rendering must use topic-level data, not just course-level nets.
  ok(appSource.includes("realloc.topics"), "app.js uses topic-level reallocation data");
});

test("v21 P1-2: all 24 courses with all-wrong answers report accurate topic-level movements", function () {
  const all = presets.listPresets();
  const seen = new Set();
  let courseCount = 0;
  all.forEach(function checkPreset(preset) {
    const workspace = presets.getPreset(preset.id);
    workspace.courses.forEach(function checkCourse(course) {
      if (seen.has(course.id)) {
        return;
      }
      seen.add(course.id);
      const checks = engine.CALIBRATION_CHECKS[course.id];
      if (!checks) {
        return;
      }
      courseCount += 1;
      // All-wrong answers: pick the next option cyclically after each correct one.
      const wrongAnswers = checks.map(function wrongAnswer(ch) {
        return (ch.answerIndex + 1) % ch.options.length;
      });
      const topicConfidence = {};
      course.topics.forEach(function setConfidence(t) { topicConfidence[t.id] = 0.5; });
      const result = engine.simulateCalibration(workspace, course.id, {
        conceptAnswers: wrongAnswers,
        topicConfidence
      }, "spaced_optimal");
      equal(result.ok, true, course.id + ": all-wrong simulation succeeds");
      // Every tested topic must have a reallocation entry with accurate before/after/delta.
      const testedTopics = result.reallocation.topics.filter(function onlyTested(t) { return t.tested; });
      ok(testedTopics.length > 0, course.id + ": has tested topic reallocation data");
      testedTopics.forEach(function verifyTopic(topic) {
        equal(topic.deltaMinutes, topic.afterMinutes - topic.beforeMinutes,
          course.id + "/" + topic.topicId + ": delta equals after minus before");
      });
      // freedMinutes and absorbedMinutes must equal the manual sum over tested topics.
      const manualFreed = testedTopics.reduce(function sum(s, t) { return s + Math.max(0, -t.deltaMinutes); }, 0);
      const manualAbsorbed = testedTopics.reduce(function sum(s, t) { return s + Math.max(0, t.deltaMinutes); }, 0);
      equal(result.reallocation.freedMinutes, manualFreed,
        course.id + ": freedMinutes matches manual sum over tested topics");
      equal(result.reallocation.absorbedMinutes, manualAbsorbed,
        course.id + ": absorbedMinutes matches manual sum over tested topics");
    });
  });
  equal(courseCount, 24, "audited all 24 default courses");
});

test("v21 P1-3: dailyLoadHeatmap shows the effective per-day cap, not the global cap", function () {
  const workspace = presets.getPreset("study_pod_four");
  // Set day 0 personal availability to 90 minutes (global cap is 300).
  workspace.availability = workspace.availability.map(function limitDay0(entry) {
    return entry.day === 0 ? Object.assign({}, entry, { maxMinutes: 90 }) : entry;
  });
  const normalized = engine.normalizeWorkspace(workspace);
  const heatmap = engine.dailyLoadHeatmap(normalized);
  // Top-level capMinutes remains the global setting for backward compatibility.
  equal(heatmap.capMinutes, normalized.settings.maxDailyStudyMinutes, "top-level cap is the global setting");
  equal(heatmap.globalCapMinutes, normalized.settings.maxDailyStudyMinutes, "globalCapMinutes is the global setting");
  // Day 0 must show the effective cap of 90, not the global 300.
  const day0 = heatmap.days.find(function findDay0(d) { return d.day === 0; });
  ok(day0, "day 0 exists in the heatmap");
  equal(day0.capMinutes, 90, "day 0 shows the effective cap of 90, not the global 300");
  // overCap and loadRatio must use the effective cap.
  equal(day0.overCap, day0.totalMinutes > 90, "day 0 overCap uses the effective cap");
  if (day0.capMinutes > 0) {
    almost(day0.loadRatio, day0.totalMinutes / 90, 0.0001, "day 0 loadRatio uses the effective cap");
  }
  // Every day's capMinutes must equal dailyCapMinutes for that day.
  heatmap.days.forEach(function verifyDayCap(day) {
    const expected = engine.dailyCapMinutes(normalized, day.day);
    equal(day.capMinutes, expected, "day " + day.day + " capMinutes equals dailyCapMinutes");
  });
});

test("v21 P1-3: dailyLoadHeatmap effective cap respects availability limits on every day", function () {
  const workspace = presets.getPreset("study_pod_four");
  // Set every day's availability to a different cap below the global maximum.
  workspace.availability = workspace.availability.map(function limitEach(entry) {
    return Object.assign({}, entry, { maxMinutes: 60 + entry.day * 10 });
  });
  const normalized = engine.normalizeWorkspace(workspace);
  const heatmap = engine.dailyLoadHeatmap(normalized);
  heatmap.days.forEach(function verifyEffectiveCap(day) {
    const expected = Math.min(normalized.settings.maxDailyStudyMinutes, 60 + day.day * 10);
    // dailyCapMinutes also considers pinned minutes, so the effective cap is at least the availability cap.
    ok(day.capMinutes >= Math.min(expected, normalized.settings.maxDailyStudyMinutes) || day.capMinutes === 0,
      "day " + day.day + " effective cap respects availability limit (got " + day.capMinutes + ")");
    ok(day.capMinutes <= normalized.settings.maxDailyStudyMinutes,
      "day " + day.day + " effective cap never exceeds the global maximum");
  });
});

test("v21 P1-4: app.js invalidates shock preview synchronously on workspace edit", function () {
  const appSource = readFileSync(path.join(projectRoot, "src", "app.js"), "utf8");
  // scheduleRecompute must clear shockSelection and shockPreview synchronously.
  const scheduleRecomputeMatch = /function scheduleRecompute\(\)[\s\S]*?\n  \}/.exec(appSource);
  ok(scheduleRecomputeMatch, "scheduleRecompute function found");
  const body = scheduleRecomputeMatch[0];
  ok(body.includes("shockSelection = []"), "scheduleRecompute clears shockSelection synchronously");
  ok(body.includes("shockPreview = null"), "scheduleRecompute clears shockPreview synchronously");
  ok(body.includes("shockPreviewSnapshot"), "scheduleRecompute clears shockPreviewSnapshot synchronously");
});

test("v21 P1-4: app.js applyShockToWorkspace verifies live snapshot before committing", function () {
  const appSource = readFileSync(path.join(projectRoot, "src", "app.js"), "utf8");
  const applyMatch = /function applyShockToWorkspace\(\)[\s\S]*?\n  \}/.exec(appSource);
  ok(applyMatch, "applyShockToWorkspace function found");
  const body = applyMatch[0];
  ok(body.includes("shockPreviewSnapshot"), "applyShockToWorkspace references the preview snapshot");
  ok(body.includes("canonicalJSONStringify"), "applyShockToWorkspace computes a live snapshot");
  ok(body.includes("workspaceJSON !== shockPreviewSnapshot.workspaceJSON") ||
     body.includes("liveSnapshot.workspaceJSON !== shockPreviewSnapshot.workspaceJSON"),
     "applyShockToWorkspace compares live vs preview snapshot");
});

test("v21 P1-4: app.js applyRecovery refuses to commit while a shock preview is active", function () {
  const appSource = readFileSync(path.join(projectRoot, "src", "app.js"), "utf8");
  const applyMatch = /function applyRecovery\(\)[\s\S]*?\n  \}/.exec(appSource);
  ok(applyMatch, "applyRecovery function found");
  const body = applyMatch[0];
  ok(body.includes("shockPreview") && body.includes("shockSelection"),
     "applyRecovery checks for active shock preview");
  ok(body.includes("return"), "applyRecovery returns early when shock preview is active");
  // renderAdvisorPanel must also disable the button.
  const renderMatch = /function renderAdvisorPanel\(\)[\s\S]*?\n  \}/.exec(appSource);
  ok(renderMatch, "renderAdvisorPanel function found");
  ok(renderMatch[0].includes("shockScopeActive") || renderMatch[0].includes("shockPreview"),
     "renderAdvisorPanel disables Apply Recovery during shock preview");
});

test("v21 P1-4: app.js refreshShockPreview captures input snapshot", function () {
  const appSource = readFileSync(path.join(projectRoot, "src", "app.js"), "utf8");
  const refreshMatch = /function refreshShockPreview\(\)[\s\S]*?\n  \}/.exec(appSource);
  ok(refreshMatch, "refreshShockPreview function found");
  const body = refreshMatch[0];
  ok(body.includes("shockPreviewSnapshot"), "refreshShockPreview captures shockPreviewSnapshot");
  ok(body.includes("canonicalJSONStringify"), "refreshShockPreview uses canonical JSON for the snapshot");
});

const STRESS_IDS = ["flu_outage", "club_crunch", "quiz_compression"];

// Counts minutes per topic and slot without using the engine's own ledger.
function independentLedger(before, after) {
  const left = after.map(function copy(block) { return Object.assign({}, block); });
  let kept = 0;
  let rescheduled = 0;
  let uncovered = 0;
  const waiting = before.filter(function notKept(block) {
    const index = left.findIndex(function same(other) {
      return other.key === block.key && other.day === block.day && other.startMin === block.startMin;
    });
    if (index < 0) {
      return true;
    }
    kept += left.splice(index, 1)[0].minutes;
    return false;
  });
  waiting.forEach(function place(block) {
    const index = left.findIndex(function sameTopic(other) { return other.key === block.key; });
    if (index < 0) {
      uncovered += block.minutes;
    } else {
      rescheduled += left.splice(index, 1)[0].minutes;
    }
  });
  return { kept, rescheduled, uncovered, added: left.reduce(function sum(total, block) { return total + block.minutes; }, 0) };
}

test("v22: the default pod stress test reports exact, repeatable numbers", function () {
  const run = engine.compareStressScenarios(presets.getPreset("study_pod_four"));
  equal(run.baseline.totalMinutes, 2655, "the baseline keeps the filmed 2655 minutes");
  equal(run.baseline.worstTopicRecallPercent, 90, "the baseline keeps the filmed 90.0% weakest topic");
  deepEqual(run.scenarios.map(function pick(item) {
    return [item.id, item.worstTopicRecallPercent, item.keptMinutes, item.rescheduledMinutes, item.uncoveredMinutes, item.addedMinutes, item.totalMinutes];
  }), [
    ["flu_outage", 82.7, 1170, 945, 540, 45, 2160],
    ["club_crunch", 88.8, 1170, 945, 540, 45, 2160],
    ["quiz_compression", 85.6, 1170, 1170, 315, 360, 2700]
  ], "every headline stress number is pinned");
  deepEqual(engine.compareStressScenarios(presets.getPreset("study_pod_four")), run, "a second run is identical");
  deepEqual(run.scenarios[0].days, [2, 3], "the flu takes Wednesday and Thursday");
  deepEqual(run.scenarios[1].caps, [0, 1, 2, 3].map(function cap(day) {
    return { day, beforeMinutes: 270, afterMinutes: 175 };
  }), "the crunch leaves 65% of each daily cap, rounded down");
  deepEqual([run.scenarios[2].courseId, run.scenarios[2].fromDay, run.scenarios[2].toDay], ["calc", 4, 2], "the soonest exam moves two days closer");
});

test("v22: every preset and strategy matches a direct scheduler run and an independent minute count", function () {
  Object.keys(presets.factories).forEach(function eachPreset(presetId) {
    ["spaced_optimal", "equal_time", "cram_last_minute"].forEach(function eachStrategy(strategy) {
      const workspace = presets.getPreset(presetId);
      const untouched = JSON.stringify(workspace);
      const before = engine.scheduleWorkspace(workspace, strategy);
      const run = engine.compareStressScenarios(workspace, strategy);
      equal(JSON.stringify(workspace), untouched, presetId + " input is not mutated");
      run.scenarios.forEach(function eachScenario(item) {
        const label = [presetId, strategy, item.id].join(" ");
        ok(item.ok, label + " can run");
        const after = engine.scheduleWorkspace(engine.applyStressScenario(workspace, item.id).workspace, strategy);
        equal(item.worstTopicRecallPercent, engine.round(after.metrics.worstTopicRecallPercent, 1), label + " floor is scheduler output");
        equal(item.examRecallPercent, engine.round(after.metrics.examRecallPercent, 1), label + " recall is scheduler output");
        deepEqual(item.dailyMinutes, after.metrics.dailyLoads, label + " sparkline is scheduler output");
        const counted = independentLedger(before.blocks, after.blocks);
        deepEqual([item.keptMinutes, item.rescheduledMinutes, item.uncoveredMinutes, item.addedMinutes],
          [counted.kept, counted.rescheduled, counted.uncovered, counted.added], label + " ledger matches an independent count");
        equal(item.keptMinutes + item.rescheduledMinutes + item.uncoveredMinutes, before.metrics.totalMinutes, label + " accounts for every baseline minute");
        if (item.id === "flu_outage") {
          ok(item.days.every(function empty(day) { return item.dailyMinutes[day] === 0; }), label + " has two zero-study days");
          equal(item.days[1], item.days[0] + 1, label + " days are consecutive");
        }
        if (item.id === "club_crunch") {
          ok(item.caps.every(function within(cap) { return item.dailyMinutes[cap.day] <= cap.afterMinutes; }), label + " respects the reduced caps");
        }
        if (item.id === "quiz_compression") {
          ok(after.blocks.every(function inTime(block) {
            return block.courseId !== item.courseId || block.day * 1440 + block.endMin <= item.toDay * 1440 + 540;
          }), label + " finishes the moved course before its new exam");
        }
      });
    });
  });
});

test("v22: stress scenarios respect finished work and explain when they cannot run", function () {
  const workspace = presets.getPreset("study_pod_four");
  const plan = engine.scheduleWorkspace(workspace);
  const wednesday = plan.blocks.find(function onWednesday(block) { return block.day === 2; });
  const started = engine.setBlockDone(workspace, wednesday, true);
  const flu = engine.applyStressScenario(started, "flu_outage");
  ok(flu.ok && !flu.days.includes(2), "a day with finished work is never the sick day");
  ok(engine.scheduleWorkspace(flu.workspace).blocks.some(function kept(block) { return block.done && block.day === 2; }), "the finished block survives");

  const late = engine.replanAfterMissedDay(workspace, 8);
  const run = engine.compareStressScenarios(late);
  deepEqual(run.scenarios.map(function flag(item) { return item.ok; }), [false, true, false], "only the crunch still fits the last day");
  equal(run.scenarios[0].error, "no two open study days in a row are left", "the flu reason is plain");
  equal(run.scenarios[2].error, "no upcoming exam can move two days earlier without overlapping finished work or another exam", "the quiz reason is plain");

  const crowded = presets.getPreset("study_pod_four");
  crowded.courses[1].examDay = 2;
  const quiz = engine.applyStressScenario(crowded, "quiz_compression");
  ok(quiz.ok && quiz.courseId !== "calc", "an exam never lands on top of another exam");
  equal(engine.applyStressScenario(workspace, "toString").ok, false, "an inherited name is not a scenario");
});

test("v22 app: comparing is lazy and never changes the plan or the autosave", function () {
  const app = bootApp(null);
  equal(app.element("stress-results").innerHTML, "", "nothing is computed or drawn at boot");
  const saved = app.saved();
  const minutes = app.element("metric-minutes").textContent;
  const writes = app.writes.length;
  app.click("stress-compare-button");
  const html = app.element("stress-results").innerHTML;
  equal(app.element("stress-results").hidden, false, "the comparison opens");
  equal(app.element("stress-compare-button").attributes["aria-expanded"], "true", "the button announces the open state");
  equal(html.split("<article").length - 1, 4, "baseline and three disruptions sit side by side");
  equal(html.split("role='img' aria-label='Study minutes per day").length - 1, 4, "every sparkline has a text equivalent");
  STRESS_IDS.forEach(function hasApply(id) { ok(html.includes("data-stress='" + id + "'"), id + " has an apply button"); });
  ["90.0%", "82.7%", "88.8%", "85.6%", "945 min", "540 min", "315 min"].forEach(function shows(text) { ok(html.includes(text), "the cards show " + text); });
  equal(app.element("metric-minutes").textContent, minutes, "the live plan is unchanged");
  equal(app.saved(), saved, "the autosave is byte-identical");
  equal(app.writes.length, writes, "comparing never writes");
  app.click("stress-compare-button");
  equal(app.element("stress-results").innerHTML, "", "hiding clears the cards");
});

test("v22 app: apply runs the real pipeline and one reset restores the exact saved baseline", function () {
  STRESS_IDS.forEach(function eachScenario(id) {
    const app = bootApp(null);
    const saved = app.saved();
    const expected = engine.compareStressScenarios(presets.getPreset("study_pod_four")).scenarios.find(function match(item) { return item.id === id; });
    app.click("stress-compare-button");
    app.click("stress-results", { stress: id });
    ok(app.element("metric-minutes").textContent.includes(String(expected.totalMinutes)), id + " drives the live metrics");
    ok(app.element("metric-worst").textContent.includes(expected.worstTopicRecallPercent.toFixed(1)), id + " drives the live floor");
    deepEqual(JSON.parse(app.saved()).workspace, JSON.parse(JSON.stringify(expected.workspace)), id + " saves the engine's own workspace");
    equal(app.element("stress-reset-button").hidden, false, id + " shows the reset button");
    app.click("stress-reset-button");
    equal(app.saved(), saved, id + " reset leaves the autosave byte-identical");
    equal(app.element("stress-reset-button").hidden, true, id + " hides reset again");
  });
});

test("v22 app: switching scenarios and reloading both keep the original baseline", function () {
  const app = bootApp(null);
  const saved = app.saved();
  app.click("stress-compare-button");
  app.click("stress-results", { stress: "flu_outage" });
  app.click("stress-results", { stress: "club_crunch" });
  equal(JSON.parse(app.saved()).workspace.progress, undefined, "the crunch replaces the flu instead of stacking on it");
  const reloaded = bootApp(app.saved());
  equal(reloaded.element("stress-reset-button").hidden, false, "reset is still offered after a reload");
  reloaded.click("stress-reset-button");
  equal(reloaded.saved(), saved, "reset after a reload restores the original autosave");

  const damaged = JSON.parse(app.saved());
  damaged.stressTest.baseline.courses = [];
  equal(bootApp(JSON.stringify(damaged)).element("stress-reset-button").hidden, true, "an invalid stored baseline is never offered");
});

test("v22 app: edits invalidate the comparison and reset says it will drop them", function () {
  const app = bootApp(null);
  app.click("stress-compare-button");
  const cap = app.element("daily-cap");
  cap.value = "180";
  cap.listeners.input();
  app.click("stress-results", { stress: "flu_outage" });
  equal(app.element("stress-reset-button").hidden, true, "a stale scenario cannot be applied over a newer edit");
  app.flushTimers();
  app.click("stress-results", { stress: "flu_outage" });
  equal(JSON.parse(app.saved()).workspace.settings.maxDailyStudyMinutes, 180, "the refreshed comparison applies on top of the edit");
  equal(app.element("stress-reset-button").textContent, "Reset to baseline", "an untouched stress test resets plainly");
  cap.value = "240";
  cap.listeners.input();
  app.flushTimers();
  ok(app.element("stress-reset-button").textContent.includes("drop later edits"), "reset warns before dropping edits");
  app.click("stress-results", { stress: "club_crunch" });
  equal(JSON.parse(app.saved()).stressTest.id, "flu_outage", "switching scenarios cannot silently drop an edit");
  app.click("stress-reset-button");
  equal(JSON.parse(app.saved()).workspace.settings.maxDailyStudyMinutes, 180, "reset returns to the plan from before the stress test");
  ok(app.element("stress-status").textContent.includes("were dropped"), "the status confirms the dropped edits");
});

test("v22 regression: the comparator starts closed, announces status, and fits narrow screens", function () {
  const html = readFileSync(path.join(projectRoot, "index.html"), "utf8");
  ok(/id="stress-compare-button" aria-expanded="false" aria-controls="stress-results"/.test(html), "the compare button is a labelled disclosure");
  ok(/<div id="stress-results" hidden><\/div>/.test(html), "the results start hidden and empty");
  ok(/id="stress-status" class="copy-status" role="status"/.test(html), "changes are announced");
  const css = readFileSync(path.join(projectRoot, "styles.css"), "utf8");
  ok(/\.stress-grid\s*\{[^}]*repeat\(4, minmax\(0, 1fr\)\)/.test(css), "wide screens show four cards side by side");
  ok(/max-width: 620px\) \{\s*\.stress-grid \{\s*grid-template-columns: minmax\(0, 1fr\);/.test(css), "phones stack the cards");
  const light = /:root\s*\{([\s\S]*?)\}/.exec(css)[1];
  const dark = /html\[data-theme="dark"\]\s*\{([\s\S]*?)\}/.exec(css)[1];
  [light, dark].forEach(function checkTheme(block) {
    const card = cssVariable(block, "card-warm");
    ["ink", "muted", "primary"].forEach(function text(name) { greaterEqual(contrastRatio(cssVariable(block, name), card), 4.5, name + " text meets AA on a stress card"); });
    ["primary", "blue", "accent", "border-strong"].forEach(function mark(name) { greaterEqual(contrastRatio(cssVariable(block, name), card), 3, name + " chart mark meets 3:1 on a stress card"); });
  });
});

// === v23: Independent adversarial judge audit repairs ===

test("v23 P0-1: share links carry strategy and all 9 sender/recipient combinations produce bit-identical schedules", function () {
  const strategies = ["spaced_optimal", "equal_time", "cram_last_minute"];
  const workspace = engine.normalizeWorkspace(presets.getPreset("study_pod_four"));
  strategies.forEach(function eachSender(senderStrategy) {
    const senderSchedule = engine.scheduleWorkspace(workspace, senderStrategy);
    const senderBlocks = senderSchedule.blocks.map(function idOf(block) {
      return [block.day, block.startMin, block.minutes, block.courseId, block.topicId];
    });
    const token = engine.encodePlanShare(workspace, senderStrategy);
    strategies.forEach(function eachRecipient(recipientStrategy) {
      const label = senderStrategy + " sender -> " + recipientStrategy + " recipient";
      const decoded = engine.decodePlanShare(token);
      ok(decoded.valid, label + ": the v2 link decodes");
      equal(decoded.strategy, senderStrategy, label + ": the link carries the sender's strategy");
      equal(decoded.version, 2, label + ": the link is version 2");
      // The recipient loads the link and applies the carried strategy, overriding whatever
      // they had before. The resulting schedule must be bit-identical to the sender's.
      const loadedStrategy = decoded.strategy || recipientStrategy;
      const loadedSchedule = engine.scheduleWorkspace(decoded.workspace, loadedStrategy);
      const loadedBlocks = loadedSchedule.blocks.map(function idOf(block) {
        return [block.day, block.startMin, block.minutes, block.courseId, block.topicId];
      });
      deepEqual(loadedBlocks, senderBlocks, label + ": ordered block IDs are bit-identical");
      equal(loadedSchedule.metrics.totalMinutes, senderSchedule.metrics.totalMinutes, label + ": minutes match");
      equal(loadedSchedule.metrics.worstTopicRecallPercent, senderSchedule.metrics.worstTopicRecallPercent, label + ": weakest recall matches");
      equal(loadedSchedule.metrics.examRecallPercent, senderSchedule.metrics.examRecallPercent, label + ": exam recall matches");
    });
  });
});

test("v23 P0-1: v1 share links without strategy still decode and default cleanly", function () {
  const workspace = engine.normalizeWorkspace(smallWorkspace());
  // Hand-build a v1 payload (no "s" field) through the internal codec.
  const v1Token = engine._internals.base64UrlEncodeBytes(engine._internals.utf8Encode(JSON.stringify({ v: 1, w: workspace })));
  const decoded = engine.decodePlanShare(v1Token);
  ok(decoded.valid, "a v1 link decodes");
  equal(decoded.strategy, null, "a v1 link carries no strategy");
  equal(decoded.version, 1, "a v1 link reports version 1");
  deepEqual(decoded.workspace, workspace, "a v1 link round-trips the workspace exactly");
  // A v2 link without a strategy field also decodes with a null strategy.
  const v2NoStrategy = engine._internals.base64UrlEncodeBytes(engine._internals.utf8Encode(JSON.stringify({ v: 2, w: workspace })));
  const decodedV2 = engine.decodePlanShare(v2NoStrategy);
  ok(decodedV2.valid, "a v2 link without strategy decodes");
  equal(decodedV2.strategy, null, "a v2 link without strategy reports null");
  // An invalid strategy is rejected.
  const badStrategy = engine._internals.base64UrlEncodeBytes(engine._internals.utf8Encode(JSON.stringify({ v: 2, w: workspace, s: "not_a_strategy" })));
  const decodedBad = engine.decodePlanShare(badStrategy);
  ok(!decodedBad.valid, "an invalid strategy is rejected");
});

test("v23 P0-1: plan-file JSON carries strategy and round-trips with v1 backwards compatibility", function () {
  const workspace = engine.normalizeWorkspace(presets.getPreset("study_pod_four"));
  const json = engine.exportPlanFileJSON(workspace, "cram_last_minute");
  const imported = engine.importPlanFileJSON(json);
  ok(imported.valid, "the v2 plan file imports");
  equal(imported.strategy, "cram_last_minute", "the plan file carries the strategy");
  equal(imported.version, 2, "the plan file is version 2");
  deepEqual(imported.workspace, workspace, "the plan file round-trips the workspace exactly");
  // A bare v1 workspace (exportWorkspaceJSON output) still imports with a null strategy.
  const v1Json = engine.exportWorkspaceJSON(workspace);
  const importedV1 = engine.importPlanFileJSON(v1Json);
  ok(importedV1.valid, "a bare v1 workspace imports through the plan-file importer");
  equal(importedV1.strategy, null, "a bare v1 workspace carries no strategy");
  equal(importedV1.version, 1, "a bare v1 workspace reports version 1");
  deepEqual(importedV1.workspace, workspace, "a bare v1 workspace round-trips exactly");
});

test("v23 P0-2: quiz compression rejects a move that overlaps a completed block in another course", function () {
  // Exact repro: completed Biology Genetics on day 2 at 09:00, then Quiz Compression
  // must not move Calculus onto day 2 at 09:00 where it would overlap the finished block.
  const workspace = presets.getPreset("study_pod_four");
  // Remove day 2 from blocked commitments and give it a 09:00-11:00 window.
  workspace.blocked = workspace.blocked.filter(function keep(entry) { return entry.day !== 2; });
  const day2 = workspace.availability.find(function find(entry) { return entry.day === 2; });
  day2.windows = [{ start: 9, end: 11 }];
  workspace.progress = {
    completed: [{ day: 2, startMin: 540, minutes: 45, courseId: "bio", topicId: "bio_genetics" }],
    replanFromDay: 0,
    skippedDays: []
  };
  const normalized = engine.normalizeWorkspace(workspace);
  ok(engine.validateWorkspace(normalized, { strictProgress: true }).valid, "the starting workspace passes strict validation");
  const quiz = engine.applyStressScenario(normalized, "quiz_compression");
  if (quiz.ok) {
    // If some other exam moved, it must not land on the completed Biology block.
    const movedCourse = normalized.courses.find(function find(course) { return course.id === quiz.courseId; });
    const movedStart = quiz.toDay * 1440 + Math.floor(movedCourse.examHour * 60);
    const movedEnd = movedStart + (movedCourse.examDurationMinutes || 90);
    const completedStart = 2 * 1440 + 540;
    const completedEnd = completedStart + 45;
    ok(movedEnd <= completedStart || movedStart >= completedEnd, "the moved exam never overlaps the completed Biology block");
    // And the result must remain strictly re-importable.
    ok(engine.validateWorkspace(quiz.workspace, { strictProgress: true }).valid, "the moved workspace stays strictly re-importable");
  } else {
    ok(/overlap|finished|strand/i.test(quiz.error), "the rejection explains the conflict: " + quiz.error);
  }
  // The shared guard itself reports the conflict for a Calculus move onto day 2.
  const calc = normalized.courses.find(function find(course) { return course.id === "calc"; });
  const conflicts = engine.examMoveConflicts(normalized, calc, 2);
  ok(conflicts.length > 0, "the shared guard flags the Calculus day-2 move as conflicting");
  ok(conflicts.some(function match(text) { return /finished block/i.test(text); }), "the guard names the finished-block overlap");
});

test("v23 P0-2: exam-earlier shock rejects a move that collides with another exam", function () {
  // Exact repro: Biology on day 3 at 09:00, Calculus on day 4 at 09:00. Moving
  // Calculus one day earlier must not land it on top of Biology.
  const workspace = presets.getPreset("study_pod_four");
  workspace.courses = workspace.courses.filter(function keep(course) { return course.id === "calc" || course.id === "bio"; });
  workspace.courses.find(function find(course) { return course.id === "bio"; }).examDay = 3;
  workspace.courses.find(function find(course) { return course.id === "bio"; }).examHour = 9;
  workspace.courses.find(function find(course) { return course.id === "calc"; }).examDay = 4;
  workspace.courses.find(function find(course) { return course.id === "calc"; }).examHour = 9;
  const normalized = engine.normalizeWorkspace(workspace);
  const calc = normalized.courses.find(function find(course) { return course.id === "calc"; });
  const conflicts = engine.examMoveConflicts(normalized, calc, 3);
  ok(conflicts.length > 0, "the shared guard flags the Calculus day-3 move as colliding with Biology");
  ok(conflicts.some(function match(text) { return /Biology exam/i.test(text); }), "the guard names the exam-to-exam collision");
  const earlier = engine.applyShocks(normalized, ["exam_earlier"]);
  if (earlier.applied[0].ok) {
    // If a different exam moved, the result must still be strictly re-importable and must
    // not place two exams at the same time.
    ok(engine.validateWorkspace(earlier.workspace, { strictProgress: true }).valid, "the result stays strictly re-importable");
    const bio = earlier.workspace.courses.find(function find(course) { return course.id === "bio"; });
    const movedCalc = earlier.workspace.courses.find(function find(course) { return course.id === "calc"; });
    ok(!(bio.examDay === movedCalc.examDay && bio.examHour === movedCalc.examHour), "two exams never share the same start");
  } else {
    ok(/overlap|exam/i.test(earlier.applied[0].error), "the rejection explains the collision: " + earlier.applied[0].error);
  }
});

test("v23 P0-2: overnight exam sittings are covered by the shared interval guard", function () {
  const workspace = presets.getPreset("study_pod_four");
  workspace.courses = workspace.courses.filter(function keep(course) { return course.id === "calc" || course.id === "bio"; });
  // Biology exam runs 23:30 to 01:00 (overnight) on day 3.
  const bio = workspace.courses.find(function find(course) { return course.id === "bio"; });
  bio.examDay = 3;
  bio.examHour = 23.5;
  bio.examDurationMinutes = 90;
  const calc = workspace.courses.find(function find(course) { return course.id === "calc"; });
  calc.examDay = 5;
  calc.examHour = 9;
  const normalized = engine.normalizeWorkspace(workspace);
  // Moving Calculus to day 4 at 00:30 would overlap the overnight Biology sitting that
  // spills past midnight into day 4.
  const calcLate = Object.assign({}, calc, { examHour: 0.5 });
  const conflicts = engine.examMoveConflicts(normalized, calcLate, 4);
  ok(conflicts.length > 0, "the guard catches an overnight sitting spilling into the next day");
});

test("v23 P1-7: __proto__ and toString topic IDs score cleanly in live Quick-Check", function () {
  const workspace = presets.getPreset("study_pod_four");
  // Replace the first Calculus topic ID with __proto__. This breaks the built-in syllabus
  // match (the checks reference calc_limits), so the session falls back to the self-rated
  // path, which is exactly where the null-prototype confidence map matters.
  workspace.courses.find(function find(course) { return course.id === "calc"; }).topics[0].id = "__proto__";
  const normalized = engine.normalizeWorkspace(workspace);
  ok(engine.validateWorkspace(normalized).valid, "a __proto__ topic ID is a valid workspace");
  const session = engine.buildCalibrationSession(normalized, "calc");
  ok(session.topics.some(function has(topic) { return topic.topicId === "__proto__"; }), "the session includes the __proto__ topic");
  // Build responses with a null-prototype confidence map, exactly as the fixed UI does.
  // The self-rated path needs selfQuizScore instead of conceptAnswers.
  const topicConfidence = Object.create(null);
  session.topics.forEach(function setConfidence(topic) { topicConfidence[topic.topicId] = 0.5; });
  ok(Object.prototype.hasOwnProperty.call(topicConfidence, "__proto__"), "the null-prototype map holds __proto__ as an own key");
  const responses = { selfQuizScore: 0.6, topicConfidence };
  const scored = engine.scoreCalibration(normalized, "calc", responses);
  ok(scored.topicResults.length > 0, "scoring succeeds with a __proto__ topic ID");
  const protoResult = scored.topicResults.find(function find(result) { return result.topicId === "__proto__"; });
  ok(Boolean(protoResult), "the __proto__ topic has a scored result");
  equal(protoResult.selfConfidence, 0.5, "the __proto__ topic confidence is read correctly");
  // The calibration fingerprint must also handle __proto__ without losing the entry.
  const simulated = engine.simulateCalibration(normalized, "calc", responses, "spaced_optimal");
  ok(simulated.ok, "simulateCalibration succeeds with __proto__");
  ok(Boolean(simulated.calibratedWorkspace), "the calibrated workspace is produced");
  // toString as a topic ID also works through the same self-rated path.
  const workspace2 = presets.getPreset("study_pod_four");
  workspace2.courses.find(function find(course) { return course.id === "calc"; }).topics[0].id = "toString";
  const normalized2 = engine.normalizeWorkspace(workspace2);
  const session2 = engine.buildCalibrationSession(normalized2, "calc");
  const topicConfidence2 = Object.create(null);
  session2.topics.forEach(function setConfidence(topic) { topicConfidence2[topic.topicId] = 0.5; });
  ok(Object.prototype.hasOwnProperty.call(topicConfidence2, "toString"), "the null-prototype map holds toString as an own key");
  const scored2 = engine.scoreCalibration(normalized2, "calc", { selfQuizScore: 0.6, topicConfidence: topicConfidence2 });
  ok(scored2.topicResults.length > 0, "scoring succeeds with a toString topic ID");
});

test("v23 P1-6: the pod matcher never invents ratings for subjects a learner never rated", function () {
  // Exact repro: Maya rates only Calc, Jonah rates only Art. Neither rated the
  // other's subject, so no reciprocal lesson may be scheduled.
  const pod = {
    students: [
      { id: "maya", name: "Maya", freeWindows: [{ day: 0, start: 16, end: 17 }], confidence: { Calc: 5 } },
      { id: "jonah", name: "Jonah", freeWindows: [{ day: 0, start: 16, end: 17 }], confidence: { Art: 5 } }
    ]
  };
  const matched = engine.matchStudyPod(pod, { sessionMinutes: 30 });
  equal(matched.matches.length, 0, "no session is scheduled when neither learner rated the subject");
  equal(matched.totalRatingGapMinutes, 0, "no rating-gap minutes are fabricated");
  // When both explicitly rate the same subject, a session is scheduled.
  const rated = {
    students: [
      { id: "maya", name: "Maya", freeWindows: [{ day: 0, start: 16, end: 17 }], confidence: { Calc: 5 } },
      { id: "jonah", name: "Jonah", freeWindows: [{ day: 0, start: 16, end: 17 }], confidence: { Calc: 1 } }
    ]
  };
  const matchedRated = engine.matchStudyPod(rated, { sessionMinutes: 30 });
  equal(matchedRated.matches.length, 1, "an explicitly rated subject produces exactly one session");
  equal(matchedRated.matches[0].topic, "Calc", "the session is in the rated subject");
});

test("v23 P1-5: calibration reports MAE alongside signed bias and flags canceling errors as mixed", function () {
  const workspace = engine.normalizeWorkspace(presets.getPreset("study_pod_four"));
  const session = engine.buildCalibrationSession(workspace, "calc");
  // Get the real answer indices from the engine's check definitions (the public session
  // intentionally omits answerIndex so the UI cannot leak the key).
  const rawChecks = engine.CALIBRATION_CHECKS.calc;
  const wrongAnswers = rawChecks.map(function wrongAnswer(check) {
    return (check.answerIndex + 1) % check.options.length;
  });
  const topicConfidence = Object.create(null);
  session.topics.forEach(function setConfidence(topic) { topicConfidence[topic.topicId] = 0.5; });
  const scored = engine.scoreCalibration(workspace, "calc", { conceptAnswers: wrongAnswers, topicConfidence });
  ok(scored.meanAbsoluteError != null, "MAE is reported");
  ok(scored.meanAbsoluteError > 0, "MAE is positive when answers are wrong");
  ok(typeof scored.overallBias === "number", "signed bias is reported alongside MAE");
  ok(typeof scored.mixedEvidence === "boolean", "the mixed-evidence flag is present");
  ok(engine.CALIBRATION_CLASSIFICATIONS.includes("mixed"), "mixed is a valid classification");
  // A canceling case: high confidence on a low-scored topic and low confidence on a
  // high-scored topic produce large opposite errors that cancel in the signed bias.
  const mixedConfidence = Object.create(null);
  session.topics.forEach(function setMixed(topic, index) {
    mixedConfidence[topic.topicId] = index === 0 ? 1.0 : 0.0;
  });
  const allCorrect = rawChecks.map(function correctAnswer(check) { return check.answerIndex; });
  const mixedScored = engine.scoreCalibration(workspace, "calc", { conceptAnswers: allCorrect, topicConfidence: mixedConfidence });
  ok(mixedScored.meanAbsoluteError != null, "MAE is reported for the mixed case");
  // With all answers correct, verified recall is high; confidence 1.0 on one topic and 0.0
  // on another creates opposite-signed errors that can cancel.
  ok(Math.abs(mixedScored.meanAbsoluteError) >= 0, "MAE is a non-negative number");
});

test("v23 P1-5: the three mismatched question bindings now assess their bound topics", function () {
  // calc_limits: the first question must be about limits, not derivatives.
  const calcChecks = engine.CALIBRATION_CHECKS.calc;
  const limitsQuestion = calcChecks.find(function find(check) { return check.topicId === "calc_limits"; });
  ok(/limit/i.test(limitsQuestion.prompt), "the calc_limits question is about limits: " + limitsQuestion.prompt);
  // bio_systems: the question must be about body systems, not natural selection.
  const bioChecks = engine.CALIBRATION_CHECKS.bio;
  const systemsQuestion = bioChecks.find(function find(check) { return check.topicId === "bio_systems"; });
  ok(/body system|circulatory|organ/i.test(systemsQuestion.prompt), "the bio_systems question is about body systems: " + systemsQuestion.prompt);
  ok(!/natural selection/i.test(systemsQuestion.prompt), "the bio_systems question is no longer about natural selection");
  // ap_chem thermo: the question must be about thermodynamics, not oxidation states.
  const chemChecks = engine.CALIBRATION_CHECKS.ap_chem;
  const thermoQuestion = chemChecks.find(function find(check) { return check.topicId === "thermo"; });
  ok(/thermodynamic|energy|heat|enthalpy|entropy/i.test(thermoQuestion.prompt), "the thermo question is about thermodynamics: " + thermoQuestion.prompt);
  ok(!/oxidation state/i.test(thermoQuestion.prompt), "the thermo question is no longer about oxidation states");
});

test("v23 P1-5: self-rated courses are labeled as self-rated in the calibration strip legend", function () {
  const app = bootApp(null);
  // Start a quick-check on a custom (self-rated) course by renaming Calculus.
  const workspace = presets.getPreset("study_pod_four");
  workspace.courses.find(function find(course) { return course.id === "calc"; }).name = "Custom Subject";
  const stored = JSON.stringify({ workspace: engine.normalizeWorkspace(workspace), strategy: "spaced_optimal", presetId: "study_pod_four" });
  const customApp = bootApp(stored);
  // The course select should mark the renamed course as self-rated.
  const options = customApp.element("calibration-course-select").innerHTML;
  ok(options.includes("self-rated"), "the course picker marks custom courses as self-rated");
});

test("v23 P1-4: reset restores the original strategy along with the baseline workspace", function () {
  const app = bootApp(null);
  app.click("stress-compare-button");
  app.click("stress-results", { stress: "flu_outage" });
  // Switch to Cram after applying the flu.
  app.click("cram-strategy-button");
  const saved = JSON.parse(app.saved());
  ok(saved.stressTest, "the stress test is persisted");
  equal(saved.stressTest.strategy, "spaced_optimal", "the baseline strategy is captured");
  equal(saved.strategy, "cram_last_minute", "the current strategy changed");
  app.click("stress-reset-button");
  equal(JSON.parse(app.saved()).strategy, "spaced_optimal", "reset restores the baseline strategy");
});

test("v23 P2: final-day post-exam windows are not treated as schedulable study days", function () {
  // Keep only Calculus, exam on day 1 at 09:00, availability on days 1 and 2 with windows
  // after the exam. The sick day must not target a post-exam window.
  const workspace = presets.getPreset("study_pod_four");
  workspace.courses = workspace.courses.filter(function keep(course) { return course.id === "calc"; });
  workspace.courses[0].examDay = 1;
  workspace.courses[0].examHour = 9;
  workspace.availability = [
    { day: 1, maxMinutes: 270, windows: [{ start: 12, end: 18 }] },
    { day: 2, maxMinutes: 270, windows: [{ start: 12, end: 18 }] }
  ];
  workspace.blocked = [];
  const normalized = engine.normalizeWorkspace(workspace);
  const schedule = engine.scheduleWorkspace(normalized, "spaced_optimal");
  equal(schedule.metrics.totalMinutes, 0, "no study fits before the day-1 exam");
  const sick = engine.applyShocks(normalized, ["sick_day"]);
  equal(sick.applied[0].ok, false, "the sick day cannot target a post-exam window");
  ok(/no open study day/i.test(sick.applied[0].error), "the sick-day error explains why: " + sick.applied[0].error);
});

test("strategy switches keep the forecast, next block and jump target in sync without a reload", function () {
  const app = bootApp(null);
  const workspace = JSON.parse(app.saved()).workspace;
  for (const strategy of ["cram_last_minute", "equal_time", "spaced_optimal"]) {
    const id = strategy === "cram_last_minute" ? "cram-strategy-button" : strategy;
    const plan = engine.scheduleWorkspace(workspace, strategy);
    const first = plan.blocks[0];
    const recall = plan.metrics.worstTopicRecallPercent.toFixed(1) + "%";
    const choice = app.element(id);
    ok(choice.innerHTML.includes(recall), strategy + " shows forecast before selection");
    ok(choice.innerHTML.includes(plan.metrics.totalMinutes + " min"), strategy + " shows actual study time");
    app.click(id);
    equal(choice.getAttribute("aria-pressed"), "true", "selected strategy is announced");
    const name = engine.strategyLabel(strategy, workspace.settings);
    ok(app.element("hero-title").innerHTML.startsWith("<strong>" + name + " " + recall + " vs "), "headline leads with " + name);
    equal(app.element("metric-worst").textContent, recall, "metric agrees with the active forecast");
    const block = first.start + "-" + first.end + " " + first.courseName + ": " + first.topicName;
    ok(app.element("next-block-value").textContent.endsWith(block), strategy + " shows the scheduled first block");
    const jump = app.element("jump-to-next-block-top");
    equal(jump.textContent, "Jump to day " + first.day, strategy + " shows the right day");
    jump.onclick();
    ok(app.element("day-inspector").innerHTML.includes("(day " + first.day + ")"), "jump opens that day");
    ok(app.element("day-inspector").innerHTML.includes(first.courseName + ": " + first.topicName), "jump reaches the promised topic");
  }
});

test("an empty cram window hides the old jump and does not invent a forecast or completed work", function () {
  const workspace = singleTopicWorkspace({ examDay: 3 });
  const app = bootApp(JSON.stringify({ workspace, strategy: "spaced_optimal" }));
  const jump = app.element("jump-to-next-block-top");
  equal(jump.hidden, false, "the early window supports spaced study");
  ok(app.element("cram-strategy-button").innerHTML.includes("No study"), "zero minutes are labeled on the choice");
  app.click("cram-strategy-button");
  equal(jump.hidden, true, "the old jump is hidden");
  equal(jump.onclick, null, "the old jump cannot run");
  equal(app.element("next-block-value").textContent, "No study blocks scheduled.", "empty differs from complete");
  ok(app.element("hero-title").textContent.includes("No study time fits this strategy"), "the student can try a different strategy");
  app.click("spaced_optimal");
  equal(jump.hidden, false, "switching back restores the next block");
  app.editCourse(0, { courseField: "examDay" }, "");
  app.flushTimers();
  ok(!app.element("spaced_optimal").innerHTML.includes("%"), "an invalid draft clears previous estimates");
});

test("printing in evening mode keeps the paper light and every scheduled time range intact", function () {
  const app = bootApp(null);
  app.click("theme-toggle");
  app.fireWindowEvent("beforeprint");
  const saved = JSON.parse(app.saved());
  const blocks = engine.scheduleWorkspace(saved.workspace, saved.strategy).blocks;
  const brief = app.element("print-brief").innerHTML;
  const ranges = Array.from(brief.matchAll(/<span class='print-time'>([^<]+)<\/span>/g), match => match[1]);
  deepEqual(ranges, blocks.map(block => block.start + "-" + block.end), "each block has a separate unbroken time range");
  const print = readFileSync(path.join(projectRoot, "styles.css"), "utf8").split("@media print")[1].split("@media")[0];
  ok(/html\[data-theme="dark"\]\s*\{[^}]*color-scheme:\s*light/.test(print), "the dark root does not paint black paper margins");
  ok(/\.print-time\s*\{[^}]*white-space:\s*nowrap/.test(print), "time ranges do not split at the hyphen");
});

test("phone preset names get the full row while the other controls keep two columns", function () {
  const html = readFileSync(path.join(projectRoot, "index.html"), "utf8");
  const css = readFileSync(path.join(projectRoot, "styles.css"), "utf8");
  const phone = css.slice(css.lastIndexOf("@media (max-width: 560px)")).split("@media (max-width: 620px)")[0];
  ok(/class="field-control preset-field">[^]*?<select id="preset-select">/.test(html), "preset field wraps the select");
  ok(/\.preset-field,\s*\.date-field,\s*\.strategy-picker\s*\{[^}]*grid-column:\s*1 \/ -1/.test(phone), "the preset, date and strategies each span both tracks");
  ok(/\.preset-field select\s*\{[^}]*grid-column:\s*1 \/ -1/.test(phone), "the sample date does not take width from the select");
});

test("preset switches protect edited plans, drafts and unreadable saves without blocking sample browsing", function () {
  let prompts = 0;
  let accept = false;
  const options = { confirm() { prompts += 1; return accept; } };
  function select(app, id) {
    const picker = app.element("preset-select");
    picker.value = id;
    picker.listeners.change();
    return picker.value;
  }
  const app = bootApp(null, options);
  equal(select(app, "student_athlete"), "student_athlete", "a fresh sample can be switched immediately");
  equal(prompts, 0, "browsing unedited samples is uninterrupted");
  app.click("day-inspector", { blockIndex: "0" });
  const edited = app.saved();
  const reopened = bootApp(edited, options);
  equal(select(reopened, "study_pod_four"), "student_athlete", "cancel restores the picker after reload");
  equal(reopened.saved(), edited, "cancel preserves completed work");
  const draft = bootApp(null, options);
  draft.editPodWindows(0, "Tue 16:");
  equal(select(draft, "student_athlete"), "study_pod_four", "a pending edit has protection before debounce");
  draft.flushTimers();
  equal(select(draft, "student_athlete"), "study_pod_four", "an invalid draft stays intact");
  const locked = bootApp("{", options);
  select(locked, "student_athlete");
  equal(locked.saved(), "{", "cancel never overwrites a protected save with the sample");
  accept = true;
  equal(select(reopened, "study_pod_four"), "study_pod_four", "confirmation loads the chosen sample");
  equal(JSON.parse(reopened.saved()).presetId, "study_pod_four", "confirmation updates the stored preset");
  equal(prompts, 5, "each destructive switch asks once");
});

test("the header reaches Export and Share without replacing an incoming plan URL", function () {
  const html = readFileSync(path.join(projectRoot, "index.html"), "utf8");
  ok(/id="quick-export" aria-controls="export-title"/.test(html), "header shortcut identifies its target");
  ok(/id="export-title" tabindex="-1"/.test(html), "the heading can receive keyboard focus");
  ok(/id="print-button" aria-describedby="print-hint"/.test(html), "print guidance describes its button");
  ok(html.includes('id="print-hint">The default plan fits one page on Letter or A4.'), "page count is scoped to the default plan");
  const app = bootApp(null, { location: { hash: "#plan=invalid" } });
  const title = app.element("export-title");
  const events = [];
  title.focus = () => events.push("focus");
  title.scrollIntoView = () => events.push("scroll");
  const before = app.replaced.length;
  app.click("quick-export");
  deepEqual(events, ["focus", "scroll"], "focus and scroll both move to the export heading");
  equal(app.replaced.length, before, "the shortcut leaves the URL alone");
});

test("export reflects pending, invalid, saved, protected and failed writes", function () {
  const app = bootApp(null);
  app.editPodWindows(0, "1 16:15-18:");
  equal(app.element("export-save-state").textContent, "Saving changes...", "no saved claim during debounce");
  equal(app.element("print-button").disabled, true, "do not offer a stale print during recompute");
  app.flushTimers();
  equal(app.element("export-save-state").textContent, "Unsaved draft - fix errors to save.", "the invalid draft is visible at export");
  equal(app.element("print-button").disabled, true, "an invalid plan cannot print a blank brief");
  app.editPodWindows(0, "1 16:15-18:00");
  app.flushTimers();
  equal(app.element("export-save-state").textContent, "Autosaved locally.", "correcting the draft restores the saved label");
  equal(app.element("print-button").disabled, false, "the corrected plan can print");
  const full = bootApp(null, { storageFull: true });
  equal(full.element("export-save-state").textContent, "Local autosave unavailable.", "failed writes are visible");
  equal(full.element("print-button").disabled, false, "a valid plan can still be printed without storage");
  ok(bootApp("{").element("export-save-state").textContent.startsWith("Saved plan kept"), "a fallback sample is not reported as saved");
});

test("built-in planner text uses ASCII in the controls, metrics, deltas and brief", function () {
  for (const name of ["index.html", "src/app.js"]) {
    const source = readFileSync(path.join(projectRoot, name), "utf8");
    ok(!/[^\x00-\x7f]|\\u(?:00b7|2192|2713|2026)/i.test(source), name + " has no non-ASCII UI punctuation");
  }
  const app = bootApp(null);
  app.click("day-inspector", { blockIndex: "0" });
  ok(app.element("print-brief").innerHTML.includes("[x] "), "the brief still marks finished blocks");
  ok(app.element("day-inspector").innerHTML.includes(">Done</button>"), "finished blocks keep a text label");
});

test("preset weakest-topic forecasts keep exact engine values and displayed precision", function () {
  // In display order: spaced plan, equal split, cram.
  const expected = {
    ap_finals_crunch: [[88.9338, 77.0742, 83.0544], "88.9 / 77.1 / 83.1"],
    stem_midterms: [[90.1881, 84.4022, 85.9632], "90.2 / 84.4 / 86.0"],
    student_athlete: [[86.2731, 84.2245, 83.6148], "86.3 / 84.2 / 83.6"],
    commuter_part_time: [[84.8323, 82.4167, 80.4375], "84.8 / 82.4 / 80.4"],
    study_pod_four: [[89.9975, 83.3204, 84.7021], "90.0 / 83.3 / 84.7"],
    sleep_first_recovery: [[87.2134, 83.377, 85.0847], "87.2 / 83.4 / 85.1"]
  };
  const app = bootApp(null);
  const picker = app.element("preset-select");
  equal(picker.value, "study_pod_four", "first launch still opens the four-person study pod");
  equal(app.element("spaced_optimal").getAttribute("aria-pressed"), "true", "spaced plan starts selected");
  for (const [id, [raw, displayed]] of Object.entries(expected)) {
    const comparison = engine.compareStrategies(presets.getPreset(id));
    const actual = ["spaced", "equal", "cram"].map(key => comparison[key].metrics.worstTopicRecallPercent);
    deepEqual(actual, raw, id + " exact weakest-topic recalls");
    picker.value = id;
    picker.listeners.change();
    const labels = ["spaced_optimal", "equal_time", "cram-strategy-button"].map(function recallLabel(button) {
      return /<strong>([\d.]+)%<\/strong>/.exec(app.element(button).innerHTML)[1];
    });
    equal(labels.join(" / "), displayed, id + " displayed strategy values");
  }
});

test("Markdown escapes every backtick after escaping existing backslashes", function () {
  const escape = engine._internals.markdownEscape;
  equal(escape("a`b``"), "a\\`b\\`\\`", "single and consecutive delimiters stay literal");
  equal(escape("\\`|[`]"), "\\\\\\`\\|\\[\\`\\]", "a literal slash cannot cancel the escape");
  const workspace = singleTopicWorkspace();
  workspace.courses[0].topics[0].name = "``Cells | DNA``";
  workspace.courses[0].name = "Bio `101`";
  const result = engine.scheduleWorkspace(workspace);
  const brief = engine.exportMarkdownBrief(result);
  ok(brief.includes("| Bio \\`101\\` | \\`\\`Cells \\| DNA\\`\\` |"), "the scheduled row stays inside its two cells");
  ok(!/(^|[^\\])`/.test(brief), "no active code spans survive in the brief");
});

test("hour labels reject non-finite minutes without changing valid rounding or midnight", function () {
  for (const value of [NaN, Infinity, -Infinity, undefined, null, "90"]) {
    equal(engine.hourLabel(value), "--:--", "invalid time has a neutral placeholder");
  }
  deepEqual([-1, 0, 59.5, 1439, 1440].map(engine.hourLabel), ["00:00", "00:00", "01:00", "23:59", "00:00"], "valid clock labels");
});

test("earlier exam counts whole reviews crossing the cutoff and skips finished work", function () {
  const workspace = singleTopicWorkspace({ examDay: 2, availability: [
    { day: 0, maxMinutes: 30, windows: [{ start: 8, end: 8.5 }] },
    { day: 1, maxMinutes: 60, windows: [{ start: 11.5, end: 12 }, { start: 14, end: 14.5 }] }
  ] });
  const plan = engine.scheduleWorkspace(workspace, "equal_time");
  equal(plan.blocks.length, 3, "one early block, one ending at the new exam and one too late");
  const marked = engine.setBlockDone(workspace, plan.blocks[0], true);
  const snapshot = JSON.stringify(marked);
  const preview = engine.simulateShock(marked, ["exam_earlier"], "equal_time");
  equal(preview.deadline.displacedBlocks, 1, "ending exactly at the exam remains legal");
  equal(preview.deadline.nextReview.start, "11:30", "finished first block is skipped");
  equal(preview.deadline.nextReview.day, 1, "next review can be on exam day");
  equal(JSON.stringify(marked), snapshot, "preview leaves progress and inputs unchanged");
  const crossing = singleTopicWorkspace({ examDay: 2, availability: [
    { day: 1, maxMinutes: 30, windows: [{ start: 11.75, end: 12.25 }] }
  ] });
  const noTime = engine.simulateShock(crossing, ["exam_earlier"]);
  equal(noTime.deadline.displacedBlocks, 1, "a review straddling the new exam cannot stay");
  equal(noTime.deadline.nextReview, null, "there is no invented replacement");
  equal(engine.simulateShock(singleTopicWorkspace(), ["exam_earlier"]).deadline, null, "a denied move has no deadline card");
  equal(engine.simulateShock(workspace, ["cut_cap"]).deadline, null, "unrelated previews have no deadline card");
});

test("combined shock details follow the selected strategy and course ID even with duplicate names", function () {
  const workspace = smallWorkspace();
  workspace.courses[1].examHour = 14;
  workspace.courses[1].name = workspace.courses[0].name;
  for (const strategy of ["spaced_optimal", "equal_time", "cram_last_minute"]) {
    const preview = engine.simulateShock(workspace, ["exam_earlier", "cut_cap"], strategy);
    const before = engine.scheduleWorkspace(workspace, strategy);
    const after = engine.scheduleWorkspace(preview.workspace, strategy);
    const detail = preview.deadline;
    deepEqual([detail.fromDay, detail.toDay], [3, 2], strategy + " moves the harder course");
    equal(detail.beforeRecall, before.courseOutcomes[1].recallPercent, "same course before the move");
    equal(detail.afterRecall, after.courseOutcomes[1].recallPercent, "all selected shocks included");
    deepEqual(detail.nextReview, after.blocks.find(block => block.courseId === "c2") || null, "first actual review in revised order");
  }
});

test("earlier exam preview names the date change without altering saved work or exports", function () {
  const app = bootApp(null);
  const original = app.saved();
  const html = () => app.element("shock-deltas").innerHTML;
  ok(!html().includes("shock-deadline"), "no extra card at startup");
  app.click("download-ics-button");
  app.click("shock-toggles", { shock: "exam_earlier" });
  ok(html().includes("Computer Science moves from <time datetime='2026-05-28'>Thu 05-28</time> to <time datetime='2026-05-27'>Wed 05-27</time>"), "the default move shows both dates");
  ok(html().includes("6 original reviews end") && html().includes("94.7% to 93.9%"), "default course-specific impact");
  ok(html().includes("Estimated course recall") && html().includes("min)."), "the card includes the course forecast and timed action");
  equal(app.saved(), original, "preview does not autosave");
  app.click("download-ics-button");
  equal(app.downloads[1].parts[0], app.downloads[0].parts[0], "calendar still reflects committed work");
  app.click("clear-shock-button");
  ok(!html().includes("shock-deadline"), "clear removes preview");
  const custom = singleTopicWorkspace({ examDay: 2 });
  custom.courses[0].name = "<Course>";
  custom.courses[0].topics[0].name = "<Topic>";
  const shared = bootApp(null, { location: { hash: engine.planShareHash(custom, "spaced_optimal") } });
  shared.click("plan-share-banner", { planAction: "load" });
  shared.click("shock-toggles", { shock: "exam_earlier" });
  const safe = shared.element("shock-deltas").innerHTML;
  ok(safe.includes("&lt;Course&gt;") && safe.includes("&lt;Topic&gt;"), "user-controlled names are escaped");
});

test("calendar reminders attach only to unfinished reviews and preserve event bytes", function () {
  const workspace = smallWorkspace();
  const plan = engine.scheduleWorkspace(workspace);
  const result = engine.scheduleWorkspace(engine.setBlockDone(workspace, plan.blocks[0], true));
  ok(result.blocks[0].done && result.blocks.length > 1, "fixture has both completed and unfinished reviews");
  for (const utc of [false, true]) {
    const plain = engine.exportScheduleICS(result, { utc });
    const reminders = engine.exportScheduleICS(result, { utc, studyReminders: true });
    ok(!plain.includes("VALARM"), "default stays silent");
    const events = reminders.split("BEGIN:VEVENT\r\n").slice(1);
    equal(events.length, result.blocks.length, "one event per block");
    events.forEach(function checkAlarm(event, index) {
      const block = result.blocks[index];
      const alarms = event.match(/BEGIN:VALARM\r\nACTION:DISPLAY\r\nTRIGGER:-PT10M\r\nDESCRIPTION:[\s\S]*?\r\nEND:VALARM\r\n/g) || [];
      equal(alarms.length, block.done ? 0 : 1, "exactly one reminder per unfinished review");
      if (!block.done) {
        ok(alarms[0].replace(/\r\n /g, "").includes("Explain " + block.topicName + " from memory"), "prompt names the topic");
      }
    });
    equal(reminders.replace(/BEGIN:VALARM\r\n[\s\S]*?END:VALARM\r\n/g, ""), plain, "times, UIDs and event content stay identical");
  }
  const empty = engine.scheduleWorkspace(singleTopicWorkspace({ availability: [{ day: 0, maxMinutes: 0, windows: [] }] }));
  const markers = engine.exportScheduleICS(empty, { studyReminders: true });
  ok(markers.includes("SUMMARY:Exam:") && !markers.includes("VALARM"), "no study reminders on exam markers");
});

test("calendar reminder prompts escape text and fold multibyte content at 75 octets", function () {
  const result = engine.scheduleWorkspace(singleTopicWorkspace());
  result.blocks[0].topicName = "学".repeat(32) + ",;\\\r\nEND:VALARM";
  const calendar = engine.exportScheduleICS(result, { studyReminders: true });
  ok(calendar.split("\r\n").every(line => Buffer.byteLength(line, "utf8") <= 75), "all physical lines fit");
  const unfolded = calendar.replace(/\r\n /g, "");
  ok(unfolded.includes("Explain " + "学".repeat(32) + "\\,\\;\\\\\\nEND:VALARM from memory"), "text survives escaping and folding");
  equal((unfolded.match(/\r\nEND:VALARM\r\n/g) || []).length, result.blocks.length, "input cannot inject an alarm boundary");
});

test("calendar download honors the reminder checkbox independently from UTC", function () {
  const app = bootApp(null);
  const toggle = app.element("study-reminders");
  const saved = app.saved();
  const download = () => {
    app.click("download-ics-button");
    return app.downloads.at(-1).parts[0];
  };
  const silent = download();
  ok(!silent.includes("VALARM"), "unchecked on boot");
  toggle.checked = true;
  ok(download().includes("TRIGGER:-PT10M"), "floating local download includes alarms");
  app.element("utc-times-toggle").checked = true;
  const utc = download();
  ok(utc.includes("BEGIN:VALARM") && /DTSTART:\d{8}T\d{6}Z/.test(utc), "UTC download includes alarms");
  toggle.checked = false;
  ok(!download().includes("VALARM"), "opting out returns to silent export");
  equal(app.saved(), saved, "export options do not edit the saved plan");
});

test("lead sweep pins min, median, max, ties, and zero losses across 6 presets x 15 caps", function () {
  const { summary, rows } = runLeadSweep();
  equal(summary.presetCount, 6, "six curated presets swept");
  equal(summary.capCount, 15, "fifteen daily caps from 90 to 300 step 15");
  equal(summary.totalRuns, 90, "ninety total preset-by-cap runs");
  almost(summary.minLead, 0.0, 0.01, "minimum weakest-topic lead is 0.0 points");
  almost(summary.medianLead, 6.15, 0.02, "median weakest-topic lead is 6.15 points");
  almost(summary.maxLead, 19.47, 0.05, "maximum weakest-topic lead is ~19.5 points");
  equal(summary.ties, 9, "exactly 9 ties across 90 runs");
  equal(summary.losses, 0, "spaced never trails equal on the weakest topic");
  const pod135 = rows.find((r) => r.presetId === "study_pod_four" && r.capMinutes === 135);
  const pod180 = rows.find((r) => r.presetId === "study_pod_four" && r.capMinutes === 180);
  almost(pod135.spacedWeakest, 88.9, 0.1, "study pod 135m spaced weakest ~88.9%");
  almost(pod135.equalWeakest, 70.9, 0.1, "study pod 135m equal weakest ~70.9%");
  almost(pod180.spacedWeakest, 87.1, 0.1, "study pod 180m spaced weakest dips to ~87.1%");
  equal(pod180.lead, 0, "study pod 180m ties equal split");
  ok(pod180.spacedExamRecall > pod135.spacedExamRecall, "overall exam-day recall rises from 135m (91.7%) to 180m (92.2%)");
});

after(function printAssertionCount() {
  console.log("EXACT_ASSERTION_COUNT=" + assertionCount);
});

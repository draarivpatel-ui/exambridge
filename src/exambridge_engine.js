/* ExamBridge deterministic study planning engine. Zero dependencies. */
(function attachExamBridge(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.ExamBridgeEngine = api;
  }
})(typeof self !== "undefined" ? self : globalThis, function buildExamBridge() {
  "use strict";

  const VERSION = "1.0.0";
  const DAY_MINUTES = 1440;
  const MAX_STABILITY_DAYS = 365; // Engine internal ceiling; workspace and calibration validation clamp stability to 0.05 to 120 days.
  const MIN_STABILITY_DAYS = 0.05;
  const STABILITY_GAIN_CAP = MAX_STABILITY_DAYS * 0.9;
  const EPSILON = 1e-9;
  const DEFAULTS = Object.freeze({
    blockMinutes: 45,
    maxDailyStudyMinutes: 240,
    sleepGuardHours: 8,
    morningHour: 6.5,
    minSpacingMinutes: 120,
    cramWindowHours: 30,
    examHour: 9,
    examDurationMinutes: 90,
    startDate: "2026-01-05"
  });

  function isPlainObject(value) {
    if (!value || typeof value !== "object") {
      return false;
    }
    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
  }

  function finiteNumber(value) {
    return typeof value === "number" && Number.isFinite(value);
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function round(value, digits) {
    const scale = Math.pow(10, digits == null ? 6 : digits);
    return Math.round((value + Number.EPSILON) * scale) / scale;
  }

  function pad2(value) {
    return String(value).padStart(2, "0");
  }

  function escapeHtmlText(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }

  function scanHostileKeys(value, path, errors, seen, depth) {
    const visited = seen || new WeakSet();
    const level = depth == null ? 0 : depth;
    if (level > 64) {
      errors.push(path + " exceeds the maximum supported nesting depth");
      return;
    }
    if (!Array.isArray(value) && !isPlainObject(value)) {
      if (typeof value === "number") {
        if (!Number.isFinite(value)) {
          errors.push(path + " must be a finite number");
        }
        return;
      }
      if (value === null || typeof value === "string" || typeof value === "boolean") {
        return;
      }
      errors.push(path + " must contain only JSON-compatible values");
      return;
    }
    if (visited.has(value)) {
      errors.push(path + " contains a circular reference");
      return;
    }
    visited.add(value);
    if (Object.getOwnPropertySymbols(value).length) {
      errors.push(path + " contains a symbol-keyed property");
    }
    Object.getOwnPropertyNames(value).forEach(function scanObjectKey(key) {
      if (Array.isArray(value) && key === "length") {
        return;
      }
      const childPath = Array.isArray(value) ? path + "[" + key + "]" : (path ? path + "." + key : key);
      if (key === "__proto__" || key === "constructor" || key === "prototype") {
        errors.push(childPath + " is a hostile key");
      }
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor) {
        return;
      }
      if (!descriptor.enumerable) {
        errors.push(childPath + " must be an enumerable JSON data property");
      }
      if (Object.prototype.hasOwnProperty.call(descriptor, "get") || Object.prototype.hasOwnProperty.call(descriptor, "set")) {
        errors.push(childPath + " must not use an accessor property");
        return;
      }
      scanHostileKeys(descriptor.value, childPath, errors, visited, level + 1);
    });
    visited.delete(value);
  }

  function canonicalValue(value) {
    if (Array.isArray(value)) {
      return value.map(canonicalValue);
    }
    if (isPlainObject(value)) {
      // Null prototype: a key such as __proto__ or toString becomes a plain own property
      // instead of mutating the prototype or colliding with an inherited member, so canonical
      // fingerprinting of calibration confidence maps keyed by arbitrary topic IDs is exact.
      const output = Object.create(null);
      Object.keys(value).sort().forEach(function copySorted(key) {
        output[key] = canonicalValue(value[key]);
      });
      return output;
    }
    return value;
  }

  function canonicalJSONStringify(value, space) {
    return JSON.stringify(canonicalValue(value), null, space == null ? 0 : space);
  }

  function retrievability(daysSinceReview, stability) {
    if (!finiteNumber(daysSinceReview) || daysSinceReview < 0) {
      throw new RangeError("daysSinceReview must be a finite non-negative number");
    }
    if (!finiteNumber(stability) || stability <= 0) {
      throw new RangeError("stability must be a finite positive number");
    }
    return Math.pow(1 + daysSinceReview / (9 * stability), -1);
  }

  function examPressureFactor(stability, difficulty) {
    if (!finiteNumber(stability) || stability <= 0) {
      throw new RangeError("stability must be a finite positive number");
    }
    if (!finiteNumber(difficulty) || difficulty < 1 || difficulty > 10) {
      throw new RangeError("difficulty must be in the range 1..10");
    }
    const robustnessScale = 4.5 + difficulty * 0.35;
    const robustness = 1 - Math.exp(-stability / robustnessScale);
    return 0.68 + 0.32 * robustness;
  }

  function examRecallProbability(daysSinceReview, stability, difficulty) {
    return retrievability(daysSinceReview, stability) * examPressureFactor(stability, difficulty);
  }

  function inferElapsedDays(stability, recall) {
    if (!finiteNumber(stability) || stability <= 0) {
      throw new RangeError("stability must be a finite positive number");
    }
    if (!finiteNumber(recall) || recall <= 0 || recall > 1) {
      throw new RangeError("recall must be greater than 0 and at most 1");
    }
    return Math.max(0, 9 * stability * (1 / recall - 1));
  }

  function timingMultiplier(recall) {
    if (!finiteNumber(recall)) {
      throw new RangeError("recall must be finite");
    }
    const r = clamp(recall, 0, 1);
    if (r >= 0.7 && r <= 0.9) {
      return 1;
    }
    if (r < 0.7) {
      const x = r / 0.7;
      return 0.38 + 0.62 * x * x;
    }
    const x = (1 - r) / 0.1;
    return 0.38 + 0.62 * x * x;
  }

  function difficultyMultiplier(difficulty) {
    if (!finiteNumber(difficulty) || difficulty < 1 || difficulty > 10) {
      throw new RangeError("difficulty must be in the range 1..10");
    }
    return 1.25 - 0.055 * difficulty;
  }

  function durationMultiplier(minutes) {
    if (!finiteNumber(minutes) || minutes < 0) {
      throw new RangeError("minutes must be a finite non-negative number");
    }
    return Math.log1p(minutes / 30) / Math.log1p(1.5);
  }

  function spacingMultiplier(elapsedDays) {
    if (!finiteNumber(elapsedDays) || elapsedDays < 0) {
      throw new RangeError("elapsedDays must be a finite non-negative number");
    }
    const x = clamp(elapsedDays / 1.5, 0, 1);
    return 0.42 + 0.58 * x;
  }

  function explainStabilityUpdate(options) {
    const stability = options.stability;
    const minutes = options.minutes;
    const difficulty = options.difficulty;
    const reviewCount = options.reviewCount == null ? 0 : options.reviewCount;
    const recall = options.retrievability;
    if (!finiteNumber(stability) || stability <= 0) {
      throw new RangeError("stability must be a finite positive number");
    }
    if (!finiteNumber(minutes) || minutes < 0) {
      throw new RangeError("minutes must be a finite non-negative number");
    }
    if (!finiteNumber(reviewCount) || reviewCount < 0) {
      throw new RangeError("reviewCount must be a finite non-negative number");
    }
    const elapsedDays = options.elapsedDays == null ? inferElapsedDays(stability, recall) : options.elapsedDays;
    if (!finiteNumber(elapsedDays) || elapsedDays < 0) {
      throw new RangeError("elapsedDays must be a finite non-negative number");
    }
    const timing = timingMultiplier(recall);
    const difficultyPart = difficultyMultiplier(difficulty);
    const durationPart = durationMultiplier(minutes);
    const spacingPart = spacingMultiplier(elapsedDays);
    const repetitionPart = 1 / (1 + 0.16 * reviewCount);
    const baseGain = 1.7 + 0.1 * minutes;
    const uncappedGain = baseGain * timing * difficultyPart * durationPart * spacingPart * repetitionPart;
    // Capping the raw gain below the ceiling keeps next = S + G * (1 - S / MAX) strictly
    // increasing in S (slope 1 - G / MAX >= 0.1) and strictly below MAX for any duration.
    const rawGain = uncappedGain < STABILITY_GAIN_CAP ? uncappedGain : STABILITY_GAIN_CAP;
    const modelStability = Math.min(stability, MAX_STABILITY_DAYS - 1e-9);
    const headroom = clamp(1 - modelStability / MAX_STABILITY_DAYS, 0, 1);
    const gain = rawGain * headroom;
    const next = Math.min(modelStability + gain, MAX_STABILITY_DAYS - 1e-12);
    return {
      stability: next,
      gain,
      rawGain,
      uncappedGain,
      elapsedDays,
      factors: {
        timing,
        difficulty: difficultyPart,
        duration: durationPart,
        spacing: spacingPart,
        repetition: repetitionPart,
        headroom
      }
    };
  }

  function updateStability(options) {
    return explainStabilityUpdate(options).stability;
  }

  function asString(value) {
    return typeof value === "string" ? value.trim() : "";
  }

  function hasControlCharacters(value) {
    return /[\u0000-\u001F\u007F]/.test(value);
  }

  function utcMillis(year, monthIndex, day) {
    // Date.UTC maps years 0..99 to 1900..1999, so set the full year explicitly.
    const date = new Date(Date.UTC(2000, monthIndex, day));
    date.setUTCFullYear(year, monthIndex, day);
    return date.getTime();
  }

  function pad4(value) {
    return String(value).padStart(4, "0");
  }

  function validDateString(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      return false;
    }
    const year = Number(value.slice(0, 4));
    const month = Number(value.slice(5, 7));
    const day = Number(value.slice(8, 10));
    if (year < 1) {
      return false;
    }
    const date = new Date(utcMillis(year, month - 1, day));
    return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  }

  // Real-world progress: blocks the student finished ("completed"), days they cannot study
  // ("skippedDays"), and the first day still open for new study after a missed day
  // ("replanFromDay"). Completed blocks before replanFromDay are fixed history; the
  // optimizer re-plans only the days that are still ahead.
  const MAX_COMPLETED_BLOCKS = 400;

  function validateProgressSection(inputProgress, courses, errors) {
    if (!isPlainObject(inputProgress)) {
      errors.push("progress must be an object when present");
      return null;
    }
    Object.keys(inputProgress).forEach(function checkKey(key) {
      if (key !== "completed" && key !== "skippedDays" && key !== "replanFromDay") {
        errors.push("progress." + key + " is not a known progress field");
      }
    });
    const replanFromDay = inputProgress.replanFromDay == null ? 0 : inputProgress.replanFromDay;
    if (!Number.isInteger(replanFromDay) || replanFromDay < 0 || replanFromDay > 22) {
      errors.push("progress.replanFromDay must be an integer in the range 0..22");
    }
    const skippedDays = [];
    if (inputProgress.skippedDays != null) {
      if (!Array.isArray(inputProgress.skippedDays) || inputProgress.skippedDays.length > 22) {
        errors.push("progress.skippedDays must be an array of at most 22 days");
      } else {
        inputProgress.skippedDays.forEach(function checkDay(day, index) {
          if (!Number.isInteger(day) || day < 0 || day > 21) {
            errors.push("progress.skippedDays[" + index + "] must be an integer in the range 0..21");
          } else if (skippedDays.includes(day)) {
            errors.push("progress.skippedDays[" + index + "] repeats day " + day);
          } else {
            skippedDays.push(day);
          }
        });
      }
    }
    const completed = [];
    if (inputProgress.completed != null) {
      if (!Array.isArray(inputProgress.completed) || inputProgress.completed.length > MAX_COMPLETED_BLOCKS) {
        errors.push("progress.completed must be an array of at most " + MAX_COMPLETED_BLOCKS + " blocks");
      } else {
        const courseById = new Map(courses.map(function pair(course) { return [course.id, course]; }));
        inputProgress.completed.forEach(function checkBlock(block, index) {
          const path = "progress.completed[" + index + "]";
          if (!isPlainObject(block)) {
            errors.push(path + " must be an object");
            return;
          }
          if (!Number.isInteger(block.day) || block.day < 0 || block.day > 21) {
            errors.push(path + ".day must be an integer in the range 0..21");
            return;
          }
          if (!Number.isInteger(block.startMin) || block.startMin < 0 || block.startMin >= DAY_MINUTES) {
            errors.push(path + ".startMin must be an integer minute in the range 0..1439");
            return;
          }
          if (!Number.isInteger(block.minutes) || block.minutes < 15 || block.minutes > 240 || block.startMin + block.minutes > DAY_MINUTES) {
            errors.push(path + ".minutes must be an integer in the range 15..240 that ends by midnight");
            return;
          }
          const course = courseById.get(block.courseId);
          const topic = course ? course.topics.find(function findTopic(item) { return item.id === block.topicId; }) : null;
          if (!course || !topic) {
            errors.push(path + " must name an existing courseId and topicId");
            return;
          }
          const endTimeDays = (block.day * DAY_MINUTES + block.startMin + block.minutes) / DAY_MINUTES;
          if (finiteNumber(course.examHour) && endTimeDays > courseExamTime(course) + EPSILON) {
            errors.push(path + " ends after the " + course.name + " exam; clear progress or move the exam");
            return;
          }
          completed.push({
            day: block.day,
            startMin: block.startMin,
            minutes: block.minutes,
            courseId: block.courseId,
            topicId: block.topicId
          });
        });
        completed.sort(function byTime(a, b) {
          return a.day - b.day || a.startMin - b.startMin || a.courseId.localeCompare(b.courseId) || a.topicId.localeCompare(b.topicId);
        });
        for (let index = 1; index < completed.length; index += 1) {
          const previous = completed[index - 1];
          const current = completed[index];
          if (current.day === previous.day && current.startMin < previous.startMin + previous.minutes) {
            errors.push("progress.completed has overlapping blocks on day " + current.day);
            break;
          }
        }
      }
    }
    completed.forEach(function checkDayOff(entry) {
      if (skippedDays.includes(entry.day)) {
        errors.push("progress.completed has a finished block on day off " + entry.day);
      }
    });
    skippedDays.sort(function byDay(a, b) { return a - b; });
    return { completed, replanFromDay, skippedDays };
  }

  // Where a finished block disagrees with the day it sits on. Returns reason codes in a fixed
  // order: "no-availability", "sleep", "exam", "blocked", "window".
  function finishedBlockConflicts(workspace, entry) {
    const startMin = entry.startMin;
    const endMin = entry.startMin + entry.minutes;
    function overlaps(busy) {
      return startMin < busy.endMin && busy.startMin < endMin;
    }
    const reasons = [];
    const open = openMinuteWindowsByDay(workspace).get(entry.day);
    if (!open) {
      reasons.push("no-availability");
    }
    if (startMin < minutesFromHour(workspace.settings.morningHour) || endMin > minutesFromHour(sleepCutoffHour(workspace.settings))) {
      reasons.push("sleep");
    }
    if ((examMinutesByDay(workspace).get(entry.day) || []).some(overlaps)) {
      reasons.push("exam");
    }
    if ((commitmentMinutesByDay(workspace).get(entry.day) || []).some(overlaps)) {
      reasons.push("blocked");
    }
    if (open && !reasons.length && !open.some(function contains(window) { return startMin >= window.startMin && endMin <= window.endMin; })) {
      reasons.push("window");
    }
    return reasons;
  }

  // Import-only checks: a finished block in a shared or hand-edited file must be one this
  // workspace could really have scheduled.
  function progressScheduleErrors(workspace) {
    const errors = [];
    const completed = workspace.progress ? workspace.progress.completed : [];
    const reasonText = {
      "no-availability": "is on a day with no availability entry",
      sleep: "falls inside protected sleep time",
      exam: "overlaps an exam",
      blocked: "overlaps a blocked commitment",
      window: "is outside that day's free time"
    };
    const minutesByDay = new Map();
    completed.forEach(function checkEntry(entry, index) {
      const path = "progress.completed[" + index + "] (day " + entry.day + " at " + hourLabel(entry.startMin) + ")";
      finishedBlockConflicts(workspace, entry).forEach(function addReason(reason) {
        errors.push(path + " " + reasonText[reason]);
      });
      if (entry.minutes !== workspace.settings.blockMinutes) {
        errors.push(path + " lasts " + entry.minutes + " minutes but settings.blockMinutes is " + workspace.settings.blockMinutes);
      }
      minutesByDay.set(entry.day, (minutesByDay.get(entry.day) || 0) + entry.minutes);
    });
    const availability = availabilityByDay(workspace);
    minutesByDay.forEach(function checkCap(minutes, day) {
      const entry = availability.get(day);
      const cap = entry ? Math.min(workspace.settings.maxDailyStudyMinutes, entry.maxMinutes) : 0;
      if (entry && minutes > cap) {
        errors.push("progress.completed has " + minutes + " finished minutes on day " + day + ", above that day's cap of " + cap);
      }
    });
    return errors;
  }

  // Shared strict study-pod rules for workspaces and #pod= invite links.
  function validatePodSection(inputPod, errors) {
    const pod = { students: [] };
    if (inputPod != null) {
      if (!isPlainObject(inputPod) || !Array.isArray(inputPod.students)) {
        errors.push("pod.students must be an array when pod is present");
      } else {
        if (inputPod.students.length !== 0 && (inputPod.students.length < 2 || inputPod.students.length > 6)) {
          errors.push("pod.students must contain 0 or 2..6 students");
        }
        const studentIds = new Set();
        inputPod.students.forEach(function validateStudent(student, index) {
          const path = "pod.students[" + index + "]";
          if (!isPlainObject(student)) {
            errors.push(path + " must be an object");
            return;
          }
          const id = asString(student.id) || "student_" + (index + 1);
          const name = asString(student.name);
          if (!/^[-A-Za-z0-9_ ]{1,48}$/.test(id)) {
            errors.push(path + ".id must use only letters, numbers, spaces, hyphens, or underscores");
          }
          if (studentIds.has(id)) {
            errors.push(path + ".id must be unique");
          }
          studentIds.add(id);
          if (!name || name.length > 60 || hasControlCharacters(name)) {
            errors.push(path + ".name must be a printable non-empty string of at most 60 characters");
          }
          const freeWindows = [];
          if (!Array.isArray(student.freeWindows) || student.freeWindows.length === 0) {
            errors.push(path + ".freeWindows must be a non-empty array");
          } else {
            if (student.freeWindows.length > 40) {
              errors.push(path + ".freeWindows may contain at most 40 entries");
            }
            student.freeWindows.forEach(function validateFreeWindow(window, windowIndex) {
              const windowPath = path + ".freeWindows[" + windowIndex + "]";
              if (!isPlainObject(window) || !Number.isInteger(window.day) || window.day < 0 || window.day > 6) {
                errors.push(windowPath + ".day must be an integer in the range 0..6");
                return;
              }
              if (!finiteNumber(window.start) || !finiteNumber(window.end) || window.start < 0 || window.end > 24 || window.end <= window.start) {
                errors.push(windowPath + " must satisfy 0 <= start < end <= 24");
                return;
              }
              freeWindows.push({ day: window.day, start: window.start, end: window.end });
            });
          }
          const confidence = {};
          if (!isPlainObject(student.confidence) || Object.keys(student.confidence).length === 0) {
            errors.push(path + ".confidence must be a non-empty object");
          } else {
            if (Object.keys(student.confidence).length > 40) {
              errors.push(path + ".confidence may contain at most 40 topics");
            }
            Object.keys(student.confidence).sort().forEach(function validateConfidence(topicName) {
              const value = student.confidence[topicName];
              if (!topicName || topicName.length > 80 || hasControlCharacters(topicName)) {
                errors.push(path + ".confidence contains an invalid printable topic name");
                return;
              }
              if (!finiteNumber(value) || value < 1 || value > 5) {
                errors.push(path + ".confidence." + topicName + " must be in the range 1..5");
                return;
              }
              confidence[topicName] = round(value, 3);
            });
          }
          pod.students.push({ id, name, freeWindows, confidence });
        });
      }
    }

    return pod;
  }

  // options.strictProgress also checks finished blocks against the schedule itself. Imports use
  // it; the student's own live or autosaved plan does not, because a block they really finished
  // must survive a later change to their sleep or free hours.
  function validateWorkspace(input, options) {
    const errors = [];
    scanHostileKeys(input, "workspace", errors);
    if (errors.length > 0) {
      return { valid: false, errors: errors.slice().sort(), workspace: null };
    }
    if (!isPlainObject(input)) {
      errors.push("workspace must be an object");
      return { valid: false, errors, workspace: null };
    }

    const sourceSettings = isPlainObject(input.settings) ? input.settings : {};
    const settings = {
      blockMinutes: sourceSettings.blockMinutes == null ? DEFAULTS.blockMinutes : sourceSettings.blockMinutes,
      maxDailyStudyMinutes: sourceSettings.maxDailyStudyMinutes == null ? DEFAULTS.maxDailyStudyMinutes : sourceSettings.maxDailyStudyMinutes,
      sleepGuardHours: sourceSettings.sleepGuardHours == null ? DEFAULTS.sleepGuardHours : sourceSettings.sleepGuardHours,
      morningHour: sourceSettings.morningHour == null ? DEFAULTS.morningHour : sourceSettings.morningHour,
      minSpacingMinutes: sourceSettings.minSpacingMinutes == null ? DEFAULTS.minSpacingMinutes : sourceSettings.minSpacingMinutes,
      cramWindowHours: sourceSettings.cramWindowHours == null ? DEFAULTS.cramWindowHours : sourceSettings.cramWindowHours,
      examHour: sourceSettings.examHour == null ? DEFAULTS.examHour : sourceSettings.examHour
    };
    if (settings.blockMinutes !== 30 && settings.blockMinutes !== 45) {
      errors.push("settings.blockMinutes must be 30 or 45");
    }
    if (!finiteNumber(settings.maxDailyStudyMinutes) || settings.maxDailyStudyMinutes < 30 || settings.maxDailyStudyMinutes > 720) {
      errors.push("settings.maxDailyStudyMinutes must be in the range 30..720");
    }
    if (!finiteNumber(settings.sleepGuardHours) || settings.sleepGuardHours < 4 || settings.sleepGuardHours > 10) {
      errors.push("settings.sleepGuardHours must be in the range 4..10");
    }
    if (!finiteNumber(settings.morningHour) || settings.morningHour < 0 || settings.morningHour > 12) {
      errors.push("settings.morningHour must be in the range 0..12");
    }
    if (!finiteNumber(settings.minSpacingMinutes) || settings.minSpacingMinutes < 0 || settings.minSpacingMinutes > 720) {
      errors.push("settings.minSpacingMinutes must be in the range 0..720");
    }
    if (!finiteNumber(settings.cramWindowHours) || settings.cramWindowHours < 4 || settings.cramWindowHours > 72) {
      errors.push("settings.cramWindowHours must be in the range 4..72");
    }
    if (!finiteNumber(settings.examHour) || settings.examHour < 0 || settings.examHour > 23.75) {
      errors.push("settings.examHour must be in the range 0..23.75");
    }

    const meta = {};
    if (input.meta != null) {
      if (!isPlainObject(input.meta)) {
        errors.push("meta must be an object");
      } else {
        Object.keys(input.meta).sort().forEach(function copyMeta(key) {
          const value = input.meta[key];
          if ((typeof value === "string" && value.length <= 240 && !hasControlCharacters(value)) || finiteNumber(value) || typeof value === "boolean") {
            meta[key] = value;
          } else {
            errors.push("meta." + key + " must be a printable string, finite number, or boolean");
          }
        });
      }
    }
    meta.startDate = typeof meta.startDate === "string" && validDateString(meta.startDate) ? meta.startDate : DEFAULTS.startDate;
    if (input.meta && input.meta.startDate != null && !validDateString(input.meta.startDate)) {
      errors.push("meta.startDate must be a valid YYYY-MM-DD date");
    } else if (meta.startDate > "9999-12-09") {
      errors.push("meta.startDate must leave room for a 21-day plan before the year 10000");
    }
    if (meta.utcOffsetMinutes != null && (!Number.isInteger(meta.utcOffsetMinutes) || meta.utcOffsetMinutes < -840 || meta.utcOffsetMinutes > 840)) {
      errors.push("meta.utcOffsetMinutes must be an integer in the range -840..840");
    }

    const courses = [];
    const courseIds = new Set();
    if (!Array.isArray(input.courses) || input.courses.length === 0) {
      errors.push("courses must be a non-empty array");
    } else {
      if (input.courses.length > 12) {
        errors.push("courses may contain at most 12 entries");
      }
      input.courses.forEach(function validateCourse(course, courseIndex) {
        const path = "courses[" + courseIndex + "]";
        if (!isPlainObject(course)) {
          errors.push(path + " must be an object");
          return;
        }
        const id = asString(course.id) || "course_" + (courseIndex + 1);
        const name = asString(course.name);
        if (!/^[-A-Za-z0-9_ ]{1,48}$/.test(id)) {
          errors.push(path + ".id must use only letters, numbers, spaces, hyphens, or underscores");
        }
        if (courseIds.has(id)) {
          errors.push(path + ".id must be unique");
        }
        courseIds.add(id);
        if (!name || name.length > 80 || hasControlCharacters(name)) {
          errors.push(path + ".name must be a printable non-empty string of at most 80 characters");
        }
        if (!Number.isInteger(course.examDay) || course.examDay < 1 || course.examDay > 21) {
          errors.push(path + ".examDay must be an integer in the range 1..21");
        }
        const examHour = course.examHour == null ? settings.examHour : course.examHour;
        if (!finiteNumber(examHour) || examHour < 0 || examHour > 23.75) {
          errors.push(path + ".examHour must be in the range 0..23.75");
        }
        if (course.examDurationMinutes != null && (!Number.isInteger(course.examDurationMinutes) || course.examDurationMinutes < 15 || course.examDurationMinutes > 480)) {
          errors.push(path + ".examDurationMinutes must be an integer in the range 15..480");
        }
        if (!finiteNumber(course.weight) || course.weight <= 0 || course.weight > 100) {
          errors.push(path + ".weight must be greater than 0 and at most 100");
        }
        const targetRecall = course.targetRecall == null ? 0.82 : course.targetRecall;
        if (!finiteNumber(targetRecall) || targetRecall <= 0 || targetRecall > 1) {
          errors.push(path + ".targetRecall must be greater than 0 and at most 1");
        }
        const shortName = course.shortName == null ? null : asString(course.shortName);
        if (course.shortName != null && (!shortName || shortName.length > 12 || hasControlCharacters(shortName))) {
          errors.push(path + ".shortName must be a printable non-empty string of at most 12 characters");
        }
        const topics = [];
        const topicIds = new Set();
        if (!Array.isArray(course.topics) || course.topics.length === 0) {
          errors.push(path + ".topics must be a non-empty array");
        } else {
          if (course.topics.length > 12) {
            errors.push(path + ".topics may contain at most 12 entries");
          }
          course.topics.forEach(function validateTopic(topic, topicIndex) {
            const topicPath = path + ".topics[" + topicIndex + "]";
            if (!isPlainObject(topic)) {
              errors.push(topicPath + " must be an object");
              return;
            }
            const topicId = asString(topic.id) || "topic_" + (topicIndex + 1);
            const topicName = asString(topic.name);
            if (!/^[-A-Za-z0-9_ ]{1,48}$/.test(topicId)) {
              errors.push(topicPath + ".id must use only letters, numbers, spaces, hyphens, or underscores");
            }
            if (topicIds.has(topicId)) {
              errors.push(topicPath + ".id must be unique within its course");
            }
            topicIds.add(topicId);
            if (!topicName || topicName.length > 80 || hasControlCharacters(topicName)) {
              errors.push(topicPath + ".name must be a printable non-empty string of at most 80 characters");
            }
            if (!finiteNumber(topic.difficulty) || topic.difficulty < 1 || topic.difficulty > 10) {
              errors.push(topicPath + ".difficulty must be in the range 1..10");
            }
            if (!finiteNumber(topic.stability) || topic.stability < MIN_STABILITY_DAYS || topic.stability > 120) {
              errors.push(topicPath + ".stability must be in the range " + MIN_STABILITY_DAYS + "..120 days");
            }
            const lastReviewDay = topic.lastReviewDay == null ? 0 : topic.lastReviewDay;
            if (!finiteNumber(lastReviewDay) || lastReviewDay > 0 || lastReviewDay < -30) {
              errors.push(topicPath + ".lastReviewDay must be in the range -30..0");
            }
            const topicWeight = topic.weight == null ? 1 : topic.weight;
            if (!finiteNumber(topicWeight) || topicWeight <= 0 || topicWeight > 20) {
              errors.push(topicPath + ".weight must be greater than 0 and at most 20");
            }
            const topicTargetRecall = topic.targetRecall == null ? null : topic.targetRecall;
            if (topicTargetRecall != null && (!finiteNumber(topicTargetRecall) || topicTargetRecall <= 0 || topicTargetRecall > 1)) {
              errors.push(topicPath + ".targetRecall must be greater than 0 and at most 1");
            }
            const normalizedTopic = {
              id: topicId,
              name: topicName,
              difficulty: round(topic.difficulty, 4),
              stability: round(topic.stability, 6),
              lastReviewDay,
              weight: topicWeight
            };
            if (topicTargetRecall != null) {
              normalizedTopic.targetRecall = topicTargetRecall;
            }
            topics.push(normalizedTopic);
          });
        }
        const normalizedCourse = {
          id,
          name,
          examDay: course.examDay,
          examHour,
          weight: course.weight,
          targetRecall,
          topics
        };
        if (shortName) {
          normalizedCourse.shortName = shortName;
        }
        if (course.examDurationMinutes != null) {
          normalizedCourse.examDurationMinutes = course.examDurationMinutes;
        }
        courses.push(normalizedCourse);
      });
    }

    const availability = [];
    const availabilityDays = new Set();
    if (!Array.isArray(input.availability) || input.availability.length === 0) {
      errors.push("availability must be a non-empty array");
    } else {
      input.availability.forEach(function validateAvailability(entry, index) {
        const path = "availability[" + index + "]";
        if (!isPlainObject(entry)) {
          errors.push(path + " must be an object");
          return;
        }
        if (!Number.isInteger(entry.day) || entry.day < 0 || entry.day > 21) {
          errors.push(path + ".day must be an integer in the range 0..21");
        }
        if (availabilityDays.has(entry.day)) {
          errors.push(path + ".day must be unique");
        }
        availabilityDays.add(entry.day);
        const maxMinutes = entry.maxMinutes == null ? settings.maxDailyStudyMinutes : entry.maxMinutes;
        if (!finiteNumber(maxMinutes) || maxMinutes < 0 || maxMinutes > 720) {
          errors.push(path + ".maxMinutes must be in the range 0..720");
        }
        const windows = [];
        if (!Array.isArray(entry.windows)) {
          errors.push(path + ".windows must be an array");
        } else {
          if (entry.windows.length > 12) {
            errors.push(path + ".windows may contain at most 12 entries");
          }
          entry.windows.forEach(function validateWindow(window, windowIndex) {
            const windowPath = path + ".windows[" + windowIndex + "]";
            if (!isPlainObject(window) || !finiteNumber(window.start) || !finiteNumber(window.end)) {
              errors.push(windowPath + " must have finite start and end hours");
              return;
            }
            if (window.start < 0 || window.start > 24 || window.end < 0 || window.end > 24 || window.end <= window.start) {
              errors.push(windowPath + " must satisfy 0 <= start < end <= 24");
              return;
            }
            // Exact hours are kept (no 4-decimal rounding) so two windows separated by a real
            // sub-minute gap stay separate; minute conversion later rounds inward.
            windows.push({ start: window.start, end: window.end });
          });
        }
        availability.push({ day: entry.day, maxMinutes, windows });
      });
    }

    const blocked = [];
    if (input.blocked != null) {
      if (!Array.isArray(input.blocked)) {
        errors.push("blocked must be an array when present");
      } else {
        if (input.blocked.length > 240) {
          errors.push("blocked may contain at most 240 entries");
        }
        input.blocked.forEach(function validateBlocked(block, index) {
          const path = "blocked[" + index + "]";
          if (!isPlainObject(block) || !Number.isInteger(block.day) || block.day < 0 || block.day > 21) {
            errors.push(path + ".day must be an integer in the range 0..21");
            return;
          }
          if (!finiteNumber(block.start) || !finiteNumber(block.end) || block.start < 0 || block.end > 24 || block.end <= block.start) {
            errors.push(path + " must satisfy 0 <= start < end <= 24");
            return;
          }
          const label = asString(block.label) || "Blocked";
          if (label.length > 80 || hasControlCharacters(label)) {
            errors.push(path + ".label must be a printable string of at most 80 characters");
            return;
          }
          // Exact hours are kept so a sub-minute commitment such as 8.250001-8.250002 never
          // collapses to equal endpoints; blockedByDay rounds it outward to whole minutes.
          blocked.push({
            day: block.day,
            start: block.start,
            end: block.end,
            label
          });
        });
      }
    }

    const pod = validatePodSection(input.pod, errors);
    const progress = input.progress == null ? null : validateProgressSection(input.progress, courses, errors);

    if (errors.length > 0) {
      return { valid: false, errors: errors.slice().sort(), workspace: null };
    }

    const workspace = canonicalValue({
      meta,
      settings,
      courses: courses.map(function sortCourse(course) {
        const output = {
          id: course.id,
          name: course.name,
          examDay: course.examDay,
          examHour: course.examHour,
          weight: course.weight,
          targetRecall: course.targetRecall,
          topics: course.topics
        };
        if (course.shortName) {
          output.shortName = course.shortName;
        }
        if (course.examDurationMinutes != null) {
          output.examDurationMinutes = course.examDurationMinutes;
        }
        return output;
      }),
      availability: availability.slice().sort(function byDay(a, b) { return a.day - b.day; }),
      blocked: blocked.slice().sort(function byBlocked(a, b) {
        return a.day - b.day || a.start - b.start || a.end - b.end || a.label.localeCompare(b.label);
      }),
      pod
    });
    if (progress) {
      workspace.progress = canonicalValue(progress);
    }
    if (options && options.strictProgress) {
      const conflicts = progressScheduleErrors(workspace);
      if (conflicts.length) {
        return { valid: false, errors: conflicts.sort(), workspace: null };
      }
    }
    return { valid: true, errors: [], workspace };
  }

  function normalizeWorkspace(input) {
    const result = validateWorkspace(input);
    if (!result.valid) {
      throw new Error("Invalid ExamBridge workspace: " + result.errors.join("; "));
    }
    return result.workspace;
  }

  function exportWorkspaceJSON(workspace) {
    return canonicalJSONStringify(normalizeWorkspace(workspace), 2);
  }

  function importWorkspaceJSON(json) {
    if (typeof json !== "string") {
      return { valid: false, errors: ["JSON input must be a string"], workspace: null, json: "" };
    }
    let parsed;
    try {
      parsed = JSON.parse(json);
    } catch (error) {
      return { valid: false, errors: ["JSON parse error: " + error.message], workspace: null, json: "" };
    }
    const result = validateWorkspace(parsed, { strictProgress: true });
    if (!result.valid) {
      return { valid: false, errors: result.errors, workspace: null, json: "" };
    }
    return { valid: true, errors: [], workspace: result.workspace, json: canonicalJSONStringify(result.workspace, 2) };
  }

  function jsonRoundTrip(workspace) {
    const exported = exportWorkspaceJSON(workspace);
    const imported = importWorkspaceJSON(exported);
    return {
      json: exported,
      equal: imported.valid && exported === imported.json,
      workspace: imported.workspace
    };
  }

  function minutesFromHour(hour) {
    return Math.round(hour * 60);
  }

  function hourLabel(minutes) {
    if (!finiteNumber(minutes)) {
      return "--:--";
    }
    const total = Math.max(0, Math.round(minutes));
    const hour = Math.floor(total / 60) % 24;
    const minute = total % 60;
    return pad2(hour) + ":" + pad2(minute);
  }

  function endHourLabel(minutes) {
    return Math.round(minutes) === DAY_MINUTES ? "24:00" : hourLabel(minutes);
  }

  function sleepCutoffHour(settings) {
    return clamp(24 + settings.morningHour - settings.sleepGuardHours, settings.morningHour, 24);
  }

  function mergeMinuteWindows(windows) {
    const sorted = windows.slice().sort(function byStart(a, b) {
      return a.startMin - b.startMin || a.endMin - b.endMin;
    });
    const merged = [];
    sorted.forEach(function mergeOne(window) {
      const last = merged[merged.length - 1];
      if (!last || window.startMin > last.endMin) {
        merged.push({ startMin: window.startMin, endMin: window.endMin });
      } else if (window.endMin > last.endMin) {
        last.endMin = window.endMin;
      }
    });
    return merged;
  }

  function subtractMinuteWindows(windows, blocks) {
    let current = windows.slice();
    blocks.forEach(function subtractBlock(block) {
      const next = [];
      current.forEach(function subtractOne(window) {
        if (block.endMin <= window.startMin || block.startMin >= window.endMin) {
          next.push(window);
          return;
        }
        if (block.startMin > window.startMin) {
          next.push({ startMin: window.startMin, endMin: Math.min(block.startMin, window.endMin) });
        }
        if (block.endMin < window.endMin) {
          next.push({ startMin: Math.max(block.endMin, window.startMin), endMin: window.endMin });
        }
      });
      current = next.filter(function nonEmpty(window) { return window.endMin > window.startMin; });
    });
    return current;
  }

  function availabilityByDay(workspace) {
    const map = new Map();
    workspace.availability.forEach(function eachAvailability(entry) {
      map.set(entry.day, entry);
    });
    return map;
  }

  function addMinuteWindow(map, day, window) {
    if (!map.has(day)) {
      map.set(day, []);
    }
    map.get(day).push(window);
  }

  function commitmentMinutesByDay(workspace) {
    const map = new Map();
    workspace.blocked.forEach(function eachBlocked(block) {
      // Round blocked time strictly outward so even a commitment straddling a minute boundary
      // (such as 8.5 - 1e-9 to 8.5 + 1e-9 hours) never loses either side of the boundary.
      const startMin = Math.floor(block.start * 60);
      const endMin = Math.max(startMin + 1, Math.ceil(block.end * 60));
      addMinuteWindow(map, block.day, {
        startMin,
        endMin,
        label: block.label
      });
    });
    return map;
  }

  // Every exam occupies its whole sitting (90 minutes unless the course sets
  // examDurationMinutes), rounded outward to whole minutes. One that runs past midnight also
  // blocks the start of the next day.
  function examMinutesByDay(workspace) {
    const map = new Map();
    workspace.courses.forEach(function eachExam(course) {
      const duration = course.examDurationMinutes || DEFAULTS.examDurationMinutes;
      const startMin = Math.floor(course.examHour * 60 + EPSILON);
      const endMin = Math.ceil(course.examHour * 60 + duration - EPSILON);
      const label = "Exam: " + course.name;
      addMinuteWindow(map, course.examDay, { startMin, endMin: Math.min(DAY_MINUTES, endMin), label });
      if (endMin > DAY_MINUTES) {
        addMinuteWindow(map, course.examDay + 1, { startMin: 0, endMin: endMin - DAY_MINUTES, label });
      }
    });
    return map;
  }

  function blockedByDay(workspace) {
    const map = commitmentMinutesByDay(workspace);
    examMinutesByDay(workspace).forEach(function addExams(windows, day) {
      windows.forEach(function addExam(window) { addMinuteWindow(map, day, window); });
    });
    return map;
  }

  // Open time per day after sleep, commitments, and exams, before dropping short pieces.
  function openMinuteWindowsByDay(workspace) {
    const availability = availabilityByDay(workspace);
    const blocked = blockedByDay(workspace);
    const cutoffMinutes = minutesFromHour(sleepCutoffHour(workspace.settings));
    const morningMinutes = minutesFromHour(workspace.settings.morningHour);
    const byDay = new Map();
    availability.forEach(function freeForEntry(entry, day) {
      // Merge touching or overlapping availability windows in exact float minutes first so a
      // split at a fractional minute (such as 08:15:30) never creates a false gap; only then
      // round each merged window inward so real gaps (such as 8.249 h to 8.251 h) are never filled.
      const exactWindows = entry.windows.map(function exactWindow(window) {
        return {
          startMin: Math.max(window.start * 60, morningMinutes),
          endMin: Math.min(window.end * 60, cutoffMinutes)
        };
      }).filter(function nonEmpty(window) {
        return window.endMin > window.startMin + EPSILON;
      }).sort(function byStart(a, b) {
        return a.startMin - b.startMin || a.endMin - b.endMin;
      });
      const mergedExact = [];
      exactWindows.forEach(function mergeExact(window) {
        const last = mergedExact[mergedExact.length - 1];
        if (!last || window.startMin > last.endMin) {
          mergedExact.push({ startMin: window.startMin, endMin: window.endMin });
        } else if (window.endMin > last.endMin) {
          last.endMin = window.endMin;
        }
      });
      const trimmed = mergedExact.map(function roundInward(window) {
        return {
          startMin: Math.ceil(window.startMin - 1e-9),
          endMin: Math.floor(window.endMin + 1e-9)
        };
      }).filter(function nonEmpty(window) {
        return window.endMin > window.startMin;
      });
      byDay.set(day, subtractMinuteWindows(mergeMinuteWindows(trimmed), blocked.get(day) || []));
    });
    return byDay;
  }

  const freeMinuteWindowsCache = new WeakMap();

  function freeMinuteWindowsByDay(workspace) {
    const cached = freeMinuteWindowsCache.get(workspace);
    if (cached) {
      return cached;
    }
    const blockMinutes = workspace.settings.blockMinutes;
    const byDay = new Map();
    openMinuteWindowsByDay(workspace).forEach(function keepUsable(windows, day) {
      byDay.set(day, windows.filter(function fitsBlock(window) {
        return window.endMin - window.startMin >= blockMinutes;
      }));
    });
    freeMinuteWindowsCache.set(workspace, byDay);
    return byDay;
  }

  function slotFitsWorkspaceWindow(workspace, slot) {
    const freeWindows = freeMinuteWindowsByDay(workspace).get(slot.day) || [];
    return freeWindows.some(function containsSlot(window) {
      return slot.startMin >= window.startMin - EPSILON && slot.endMin <= window.endMin + EPSILON;
    });
  }

  function maxExamDay(workspace) {
    return workspace.courses.reduce(function maxDay(maximum, course) {
      return Math.max(maximum, course.examDay);
    }, 1);
  }

  const dailyCapCache = new WeakMap();

  function dailyCapMinutes(workspace, day) {
    let caps = dailyCapCache.get(workspace);
    if (!caps) {
      caps = new Map();
      workspace.availability.forEach(function capForEntry(entry) {
        caps.set(entry.day, Math.max(0, Math.min(workspace.settings.maxDailyStudyMinutes, entry.maxMinutes)));
      });
      dailyCapCache.set(workspace, caps);
    }
    return Math.max(caps.get(day) || 0, pinnedInfo(workspace).minutesByDay.get(day) || 0);
  }

  function gcdInt(a, b) {
    let x = Math.abs(Math.round(a));
    let y = Math.abs(Math.round(b));
    while (y) {
      const next = x % y;
      x = y;
      y = next;
    }
    return x;
  }

  function candidateStepMinutes(settings) {
    const spacing = Math.round(settings.minSpacingMinutes);
    const step = spacing > 0 ? gcdInt(settings.blockMinutes, spacing) : settings.blockMinutes;
    return Math.max(15, step);
  }

  // Starts inside one free window: a coarse grid (at least 15 minutes) for breadth, plus every
  // start reachable by exact back-to-back spacing (winStart + k * max(block, spacing)) from both
  // window edges, so 30-minute blocks with 31-minute spacing in 08:00-09:32 can use 08:00,
  // 08:31 and 09:02. Capped so a pathological window cannot explode the slot count.
  const MAX_STARTS_PER_WINDOW = 192;

  function candidateStartsForWindow(window, blockMinutes, settings) {
    const lastStart = window.endMin - blockMinutes;
    if (lastStart < window.startMin) {
      return [];
    }
    const seen = new Set();
    const starts = [];
    function add(start) {
      if (start >= window.startMin && start <= lastStart && !seen.has(start) && starts.length < MAX_STARTS_PER_WINDOW) {
        seen.add(start);
        starts.push(start);
      }
    }
    add(window.startMin);
    add(lastStart);
    const pitch = Math.max(blockMinutes, Math.ceil((settings.minSpacingMinutes || 0) - 1e-9), 1);
    for (let start = window.startMin; start <= lastStart; start += pitch) {
      add(start);
    }
    for (let start = lastStart; start >= window.startMin; start -= pitch) {
      add(start);
    }
    const step = candidateStepMinutes(settings);
    for (let start = window.startMin; start <= lastStart; start += step) {
      add(start);
    }
    return starts.sort(function byStart(a, b) { return a - b; });
  }

  function generateCandidateSlots(inputWorkspace) {
    const workspace = normalizeWorkspace(inputWorkspace);
    const freeByDay = freeMinuteWindowsByDay(workspace);
    const availability = availabilityByDay(workspace);
    const blockMinutes = workspace.settings.blockMinutes;
    const horizon = maxExamDay(workspace);
    const progress = workspace.progress || null;
    const firstOpenDay = progress ? progress.replanFromDay : 0;
    const skippedDays = new Set(progress ? progress.skippedDays : []);
    const slots = [];
    for (let day = firstOpenDay; day <= horizon; day += 1) {
      const entry = availability.get(day);
      if (skippedDays.has(day) || !entry || Math.min(workspace.settings.maxDailyStudyMinutes, entry.maxMinutes) < blockMinutes) {
        continue;
      }
      (freeByDay.get(day) || []).forEach(function eachFree(window) {
        const starts = candidateStartsForWindow(window, blockMinutes, workspace.settings);
        starts.forEach(function eachStart(start) {
          const end = start + blockMinutes;
          slots.push({
            id: "d" + day + "_" + start,
            day,
            startMin: start,
            endMin: end,
            minutes: blockMinutes,
            startHour: round(start / 60, 4),
            endHour: round(end / 60, 4),
            startTimeDays: (day * DAY_MINUTES + start) / DAY_MINUTES,
            endTimeDays: (day * DAY_MINUTES + end) / DAY_MINUTES
          });
        });
      });
    }
    const pinned = pinnedInfo(workspace);
    let output = slots;
    if (pinned.count) {
      const pinnedSlots = Array.from(pinned.bySlot.values()).map(function pick(item) { return item.slot; });
      output = slots.filter(function noOverlap(slot) {
        return !pinnedSlots.some(function overlaps(pinnedSlot) {
          return pinnedSlot.day === slot.day && slot.startMin < pinnedSlot.endMin && pinnedSlot.startMin < slot.endMin;
        });
      }).concat(pinnedSlots.map(function publicPinned(pinnedSlot) {
        return {
          id: pinnedSlot.id,
          day: pinnedSlot.day,
          startMin: pinnedSlot.startMin,
          endMin: pinnedSlot.endMin,
          minutes: pinnedSlot.minutes,
          startHour: round(pinnedSlot.startMin / 60, 4),
          endHour: round(pinnedSlot.endMin / 60, 4),
          startTimeDays: pinnedSlot.startTimeDays,
          endTimeDays: pinnedSlot.endTimeDays
        };
      }));
    }
    output.sort(function byTime(a, b) {
      return a.startTimeDays - b.startTimeDays || a.id.localeCompare(b.id);
    });
    return output;
  }

  function normalizeCandidateSlots(slots) {
    if (!Array.isArray(slots)) {
      throw new TypeError("slots must be an array");
    }
    const seenIds = new Set();
    return slots.map(function enrichSlot(slot, index) {
      if (!slot || !finiteNumber(slot.day) || !finiteNumber(slot.startMin) || !finiteNumber(slot.endMin) || !finiteNumber(slot.minutes)) {
        throw new TypeError("each candidate slot must include finite day, startMin, endMin, and minutes");
      }
      const copy = Object.assign({}, slot);
      // Timestamps are always derived from day and minutes; caller-supplied values are never
      // trusted, so a forged endTimeDays cannot slip a block past an exam deadline.
      copy.startTimeDays = (slot.day * DAY_MINUTES + slot.startMin) / DAY_MINUTES;
      copy.endTimeDays = (slot.day * DAY_MINUTES + slot.endMin) / DAY_MINUTES;
      let id = typeof slot.id === "string" && slot.id ? slot.id : "d" + slot.day + "_" + slot.startMin;
      if (seenIds.has(id)) {
        id = id + "_" + index;
      }
      seenIds.add(id);
      copy.id = id;
      return copy;
    });
  }

  function courseExamTime(course) {
    return course.examDay + course.examHour / 24;
  }

  function topicKey(courseId, topicId) {
    return courseId + "::" + topicId;
  }

  function topicCatalog(workspace) {
    const topics = [];
    workspace.courses.forEach(function eachCourse(course) {
      course.topics.forEach(function eachTopic(topic) {
        topics.push({
          key: topicKey(course.id, topic.id),
          courseId: course.id,
          courseName: course.name,
          courseWeight: course.weight,
          targetRecall: topic.targetRecall == null ? course.targetRecall : topic.targetRecall,
          examDay: course.examDay,
          examHour: course.examHour,
          examTime: courseExamTime(course),
          topicId: topic.id,
          topicName: topic.name,
          difficulty: topic.difficulty,
          initialStability: topic.stability,
          lastReviewDay: topic.lastReviewDay,
          topicWeight: topic.weight
        });
      });
    });
    topics.sort(function byKey(a, b) { return a.key.localeCompare(b.key); });
    const historyByKey = new Map();
    progressHistory(workspace).forEach(function groupHistory(entry) {
      const key = topicKey(entry.courseId, entry.topicId);
      if (!historyByKey.has(key)) {
        historyByKey.set(key, []);
      }
      historyByKey.get(key).push(entry);
    });
    topics.forEach(function seedTopic(topic) {
      const state = {
        key: topic.key,
        stability: topic.initialStability,
        lastReviewTime: topic.lastReviewDay,
        reviewCount: 0,
        reviewLog: []
      };
      (historyByKey.get(topic.key) || []).forEach(function applyHistory(entry) {
        applyReviewToState(topic, state, historySlot(entry));
      });
      topic.seed = state;
    });
    return topics;
  }

  // Completed blocks before replanFromDay already happened, so they seed each topic's memory
  // state instead of being re-optimized. They always precede every open slot in time.
  function progressHistory(workspace) {
    const progress = workspace.progress;
    if (!progress || !progress.completed.length) {
      return [];
    }
    return progress.completed.filter(function beforeReplan(entry) {
      return entry.day < progress.replanFromDay;
    });
  }

  // Completed blocks on days still open (on or after replanFromDay) are pinned: they keep their
  // exact slot in every strategy, count toward that day's cap, block overlapping slots, and are
  // never moved by local search, so a later edit can never make a finished block disappear.
  const pinnedCache = new WeakMap();

  function pinnedInfo(workspace) {
    let info = pinnedCache.get(workspace);
    if (info) {
      return info;
    }
    const bySlot = new Map();
    const byKey = new Map();
    const minutesByDay = new Map();
    const progress = workspace.progress;
    if (progress) {
      progress.completed.forEach(function pinEntry(entry) {
        if (entry.day < progress.replanFromDay) {
          return;
        }
        const key = topicKey(entry.courseId, entry.topicId);
        const slot = historySlot(entry);
        bySlot.set(entry.day + "|" + entry.startMin + "|" + entry.minutes, { key, entry, slot });
        if (!byKey.has(key)) {
          byKey.set(key, []);
        }
        byKey.get(key).push(slot);
        minutesByDay.set(entry.day, (minutesByDay.get(entry.day) || 0) + entry.minutes);
      });
    }
    // Slot objects are memoized by identity; slot fields are never mutated after creation.
    info = { bySlot, byKey, minutesByDay, count: bySlot.size, slotMemo: new WeakMap() };
    pinnedCache.set(workspace, info);
    return info;
  }

  function pinnedKeyForSlot(workspace, slot) {
    const info = pinnedInfo(workspace);
    if (!info.count) {
      return null;
    }
    if (info.slotMemo.has(slot)) {
      return info.slotMemo.get(slot);
    }
    const pinned = info.bySlot.get(slot.day + "|" + slot.startMin + "|" + slot.minutes);
    const key = pinned ? pinned.key : null;
    info.slotMemo.set(slot, key);
    return key;
  }

  // Daily minutes start pre-loaded with pinned blocks, so a flexible block placed earlier in the
  // day can never squeeze out a finished block later that day.
  function initialUsedMinutes(workspace) {
    return new Map(pinnedInfo(workspace).minutesByDay);
  }

  // A flexible review must keep minimum spacing from every pinned review of the same topic,
  // before or after it.
  function respectsPinnedSpacing(workspace, slot, key) {
    const pinnedSlots = pinnedInfo(workspace).byKey.get(key);
    if (!pinnedSlots) {
      return true;
    }
    const spacingDays = workspace.settings.minSpacingMinutes / DAY_MINUTES;
    return pinnedSlots.every(function farEnough(pinned) {
      return Math.abs(pinned.endTimeDays - slot.endTimeDays) + EPSILON / DAY_MINUTES >= spacingDays;
    });
  }

  function historySlot(entry) {
    const endMin = entry.startMin + entry.minutes;
    return {
      id: "done_d" + entry.day + "_" + entry.startMin + "_" + entry.courseId + "_" + entry.topicId,
      day: entry.day,
      startMin: entry.startMin,
      endMin,
      minutes: entry.minutes,
      startTimeDays: (entry.day * DAY_MINUTES + entry.startMin) / DAY_MINUTES,
      endTimeDays: (entry.day * DAY_MINUTES + endMin) / DAY_MINUTES
    };
  }

  function completedBlockId(entry) {
    return entry.day + "|" + entry.startMin + "|" + entry.minutes + "|" + entry.courseId + "|" + entry.topicId;
  }

  function seedStateFor(topic) {
    const seed = topic.seed;
    return {
      key: topic.key,
      stability: seed.stability,
      lastReviewTime: seed.lastReviewTime,
      reviewCount: seed.reviewCount,
      reviewLog: seed.reviewLog.map(function copyLog(entry) { return Object.assign({}, entry); })
    };
  }

  function initialTopicStates(workspace) {
    const states = new Map();
    topicCatalog(workspace).forEach(function eachTopic(topic) {
      states.set(topic.key, seedStateFor(topic));
    });
    return states;
  }

  function topicLookup(workspace) {
    const lookup = new Map();
    topicCatalog(workspace).forEach(function eachTopic(topic) {
      lookup.set(topic.key, topic);
    });
    return lookup;
  }

  function assignmentValidForSlot(workspace, lookup, states, slot, key, usedMinutes) {
    const topic = lookup.get(key);
    if (!topic) {
      return false;
    }
    if (!Number.isInteger(slot.day) || !Number.isInteger(slot.startMin) || !Number.isInteger(slot.endMin) || !Number.isInteger(slot.minutes) || slot.endMin <= slot.startMin || slot.endMin - slot.startMin !== slot.minutes) {
      return false;
    }
    const pinnedKey = pinnedKeyForSlot(workspace, slot);
    if (pinnedKey) {
      // A finished block already happened: it is valid exactly for its own topic.
      return pinnedKey === key;
    }
    if (!slotFitsWorkspaceWindow(workspace, slot)) {
      return false;
    }
    if (!respectsPinnedSpacing(workspace, slot, key)) {
      return false;
    }
    if (slot.endTimeDays > topic.examTime + EPSILON) {
      return false;
    }
    const used = usedMinutes.get(slot.day) || 0;
    if (used + slot.minutes > dailyCapMinutes(workspace, slot.day) + EPSILON) {
      return false;
    }
    const state = states.get(key);
    if (state.reviewCount > 0) {
      const elapsedMinutes = (slot.endTimeDays - state.lastReviewTime) * DAY_MINUTES;
      if (elapsedMinutes + EPSILON < workspace.settings.minSpacingMinutes) {
        return false;
      }
    }
    return true;
  }

  function applyReviewToState(topic, state, slot) {
    const elapsedDays = Math.max(0, slot.endTimeDays - state.lastReviewTime);
    const beforeRecall = retrievability(elapsedDays, state.stability);
    const explained = explainStabilityUpdate({
      stability: state.stability,
      minutes: slot.minutes,
      difficulty: topic.difficulty,
      retrievability: beforeRecall,
      reviewCount: state.reviewCount,
      elapsedDays
    });
    const beforeStability = state.stability;
    state.stability = explained.stability;
    state.lastReviewTime = slot.endTimeDays;
    state.reviewCount += 1;
    state.reviewLog.push({
      slotId: slot.id,
      day: slot.day,
      startMin: slot.startMin,
      endMin: slot.endMin,
      minutes: slot.minutes,
      elapsedDays: round(elapsedDays, 8),
      retrievabilityBefore: beforeRecall,
      stabilityBefore: beforeStability,
      stabilityAfter: state.stability,
      stabilityGain: explained.gain
    });
    return explained;
  }

  function cloneStates(states) {
    const copy = new Map();
    states.forEach(function copyState(state, key) {
      copy.set(key, {
        key,
        stability: state.stability,
        lastReviewTime: state.lastReviewTime,
        reviewCount: state.reviewCount,
        reviewLog: state.reviewLog.map(function copyLog(entry) { return Object.assign({}, entry); })
      });
    });
    return copy;
  }

  function simulateAssignments(inputWorkspace, slots, assignments, normalizedWorkspace) {
    const workspace = normalizedWorkspace || normalizeWorkspace(inputWorkspace);
    slots = normalizeCandidateSlots(slots);
    const lookup = topicLookup(workspace);
    const states = initialTopicStates(workspace);
    const orderedSlots = slots.slice().sort(function byTime(a, b) { return a.startTimeDays - b.startTimeDays || a.id.localeCompare(b.id); });
    const indexById = new Map(slots.map(function mapSlot(slot, index) { return [slot.id, index]; }));
    const usedMinutes = initialUsedMinutes(workspace);
    let latestAssignedEnd = -Infinity;
    const blocks = [];
    progressHistory(workspace).forEach(function emitHistory(entry) {
      const key = topicKey(entry.courseId, entry.topicId);
      const topic = lookup.get(key);
      const log = states.get(key).reviewLog.find(function findLog(item) {
        return item.day === entry.day && item.startMin === entry.startMin && item.minutes === entry.minutes;
      });
      blocks.push({
        slotId: log.slotId,
        day: entry.day,
        startMin: entry.startMin,
        endMin: entry.startMin + entry.minutes,
        start: hourLabel(entry.startMin),
        end: endHourLabel(entry.startMin + entry.minutes),
        minutes: entry.minutes,
        courseId: topic.courseId,
        courseName: topic.courseName,
        topicId: topic.topicId,
        topicName: topic.topicName,
        key,
        difficulty: topic.difficulty,
        retrievabilityBefore: log.retrievabilityBefore,
        stabilityBefore: log.stabilityBefore,
        stabilityAfter: log.stabilityAfter,
        done: true,
        history: true
      });
    });
    const doneMarkers = new Set();
    if (workspace.progress) {
      workspace.progress.completed.forEach(function markDone(entry) {
        if (entry.day >= workspace.progress.replanFromDay) {
          doneMarkers.add(completedBlockId(entry));
        }
      });
    }
    orderedSlots.forEach(function eachSlot(slot) {
      const originalIndex = indexById.get(slot.id);
      const key = assignments[originalIndex];
      if (!key) {
        return;
      }
      const topic = lookup.get(key);
      if (!topic || slot.startTimeDays < latestAssignedEnd - EPSILON || !assignmentValidForSlot(workspace, lookup, states, slot, key, usedMinutes)) {
        return;
      }
      const state = states.get(key);
      applyReviewToState(topic, state, slot);
      latestAssignedEnd = Math.max(latestAssignedEnd, slot.endTimeDays);
      if (!pinnedKeyForSlot(workspace, slot)) {
        usedMinutes.set(slot.day, (usedMinutes.get(slot.day) || 0) + slot.minutes);
      }
      blocks.push({
        slotId: slot.id,
        day: slot.day,
        startMin: slot.startMin,
        endMin: slot.endMin,
        start: hourLabel(slot.startMin),
        end: endHourLabel(slot.endMin),
        minutes: slot.minutes,
        courseId: topic.courseId,
        courseName: topic.courseName,
        topicId: topic.topicId,
        topicName: topic.topicName,
        key,
        difficulty: topic.difficulty,
        retrievabilityBefore: state.reviewLog[state.reviewLog.length - 1].retrievabilityBefore,
        stabilityBefore: state.reviewLog[state.reviewLog.length - 1].stabilityBefore,
        stabilityAfter: state.stability,
        done: doneMarkers.has(completedBlockId({ day: slot.day, startMin: slot.startMin, minutes: slot.minutes, courseId: topic.courseId, topicId: topic.topicId })),
        history: false
      });
    });

    const courseOutcomes = workspace.courses.map(function eachCourse(course) {
      const examTime = courseExamTime(course);
      const topicOutcomes = course.topics.map(function eachTopic(topic) {
        const key = topicKey(course.id, topic.id);
        const state = states.get(key);
        const elapsed = Math.max(0, examTime - state.lastReviewTime);
        const rawRecall = retrievability(elapsed, state.stability);
        const recall = examRecallProbability(elapsed, state.stability, topic.difficulty);
        const targetRecall = topic.targetRecall == null ? course.targetRecall : topic.targetRecall;
        return {
          key,
          id: topic.id,
          name: topic.name,
          difficulty: topic.difficulty,
          weight: topic.weight,
          targetRecall,
          initialStability: topic.stability,
          finalStability: state.stability,
          reviewCount: state.reviewCount,
          lastReviewTime: state.lastReviewTime,
          daysSinceReview: elapsed,
          rawRetrievability: rawRecall,
          examRecall: recall,
          targetGap: Math.max(0, targetRecall - recall),
          reviewLog: state.reviewLog.map(function copyLog(entry) { return Object.assign({}, entry); })
        };
      });
      const weightTotal = topicOutcomes.reduce(function sumWeight(sum, topic) { return sum + topic.weight; }, 0);
      const recall = topicOutcomes.reduce(function sumRecall(sum, topic) {
        return sum + topic.examRecall * topic.weight;
      }, 0) / weightTotal;
      const hasTopicTargets = course.topics.some(function hasTarget(topic) { return topic.targetRecall != null; });
      const aggregateTarget = hasTopicTargets ? topicOutcomes.reduce(function sumTarget(sum, topic) {
        return sum + topic.targetRecall * topic.weight;
      }, 0) / weightTotal : course.targetRecall;
      return {
        id: course.id,
        name: course.name,
        examDay: course.examDay,
        examHour: course.examHour,
        examTime,
        weight: course.weight,
        targetRecall: aggregateTarget,
        recall,
        recallPercent: recall * 100,
        worstTopicRecall: Math.min.apply(null, topicOutcomes.map(function pickRecall(topic) { return topic.examRecall; })),
        topics: topicOutcomes
      };
    });
    const courseWeightTotal = courseOutcomes.reduce(function sumWeight(sum, course) { return sum + course.weight; }, 0);
    const readiness = courseOutcomes.reduce(function sumReadiness(sum, course) {
      return sum + course.recall * course.weight;
    }, 0) / courseWeightTotal * 100;
    const allTopics = courseOutcomes.reduce(function flatten(list, course) {
      course.topics.forEach(function addTopic(topic) {
        list.push(topic);
      });
      return list;
    }, []);
    return {
      courseOutcomes,
      topicOutcomes: allTopics,
      overallReadiness: readiness,
      worstTopicRecall: Math.min.apply(null, allTopics.map(function pickRecall(topic) { return topic.examRecall; })),
      blocks,
      states
    };
  }

  function assignmentIsValid(inputWorkspace, slots, assignments, normalizedWorkspace) {
    const workspace = normalizedWorkspace || normalizeWorkspace(inputWorkspace);
    slots = normalizeCandidateSlots(slots);
    const lookup = topicLookup(workspace);
    const states = initialTopicStates(workspace);
    const usedMinutes = initialUsedMinutes(workspace);
    let latestAssignedEnd = -Infinity;
    const ordered = slots.map(function mapOrder(slot, index) {
      return { slot, index };
    }).sort(function byTime(a, b) {
      return a.slot.startTimeDays - b.slot.startTimeDays || a.slot.id.localeCompare(b.slot.id);
    });
    for (let position = 0; position < ordered.length; position += 1) {
      const item = ordered[position];
      const key = assignments[item.index];
      if (!key) {
        continue;
      }
      if (item.slot.startTimeDays < latestAssignedEnd - EPSILON || !assignmentValidForSlot(workspace, lookup, states, item.slot, key, usedMinutes)) {
        return false;
      }
      applyReviewToState(lookup.get(key), states.get(key), item.slot);
      latestAssignedEnd = Math.max(latestAssignedEnd, item.slot.endTimeDays);
      if (!pinnedKeyForSlot(workspace, item.slot)) {
        usedMinutes.set(item.slot.day, (usedMinutes.get(item.slot.day) || 0) + item.slot.minutes);
      }
    }
    return true;
  }

  function exactOptimize(inputWorkspace, slots) {
    const workspace = normalizeWorkspace(inputWorkspace);
    slots = normalizeCandidateSlots(slots);
    const topics = topicCatalog(workspace);
    const keys = topics.map(function pickKey(topic) { return topic.key; });
    const ordered = slots.map(function mapOrder(slot, index) {
      return { slot, index };
    }).sort(function byTime(a, b) {
      return a.slot.startTimeDays - b.slot.startTimeDays || a.slot.id.localeCompare(b.slot.id);
    });
    const best = { score: -1, assignments: slots.map(function empty() { return null; }) };
    const current = slots.map(function empty() { return null; });

    function evaluateAtLeaf() {
      if (!assignmentIsValid(workspace, slots, current, workspace)) {
        return;
      }
      const simulated = simulateAssignments(workspace, slots, current, workspace);
      const score = simulated.overallReadiness;
      if (score > best.score + EPSILON) {
        best.score = score;
        best.assignments = current.slice();
      }
    }

    function walk(position) {
      if (position >= ordered.length) {
        evaluateAtLeaf();
        return;
      }
      const item = ordered[position];
      const pinnedKey = pinnedKeyForSlot(workspace, item.slot);
      if (pinnedKey) {
        current[item.index] = pinnedKey;
        walk(position + 1);
        current[item.index] = null;
        return;
      }
      current[item.index] = null;
      walk(position + 1);
      keys.forEach(function eachKey(key) {
        current[item.index] = key;
        walk(position + 1);
      });
      current[item.index] = null;
    }
    walk(0);
    return { assignments: best.assignments, score: best.score, method: "exact_branch_enumeration" };
  }

  function oracleSchedule(inputWorkspace, slots) {
    const workspace = normalizeWorkspace(inputWorkspace);
    slots = normalizeCandidateSlots(slots);
    const keys = topicCatalog(workspace).map(function pickKey(topic) { return topic.key; });
    let bestScore = -1;
    let bestAssignments = slots.map(function empty() { return null; });
    const current = slots.map(function empty() { return null; });
    function visit(index) {
      if (index === slots.length) {
        if (!assignmentIsValid(workspace, slots, current, workspace)) {
          return;
        }
        const score = simulateAssignments(workspace, slots, current, workspace).overallReadiness;
        if (score > bestScore + EPSILON) {
          bestScore = score;
          bestAssignments = current.slice();
        }
        return;
      }
      current[index] = null;
      visit(index + 1);
      for (let keyIndex = 0; keyIndex < keys.length; keyIndex += 1) {
        current[index] = keys[keyIndex];
        visit(index + 1);
      }
      current[index] = null;
    }
    visit(0);
    return { assignments: bestAssignments, score: bestScore, method: "brute_force_oracle" };
  }

  function hypotheticalMarginalGain(workspace, topic, state, slot) {
    const examTime = topic.examTime;
    const elapsed = Math.max(0, slot.endTimeDays - state.lastReviewTime);
    const beforeRecallAtReview = retrievability(elapsed, state.stability);
    const beforeExamRecall = examRecallProbability(Math.max(0, examTime - state.lastReviewTime), state.stability, topic.difficulty);
    const explained = explainStabilityUpdate({
      stability: state.stability,
      minutes: slot.minutes,
      difficulty: topic.difficulty,
      retrievability: beforeRecallAtReview,
      reviewCount: state.reviewCount,
      elapsedDays: elapsed
    });
    const afterExamRecall = examRecallProbability(Math.max(0, examTime - slot.endTimeDays), explained.stability, topic.difficulty);
    const course = workspace.courses.find(function findCourse(item) { return item.id === topic.courseId; });
    const topicWeightTotal = course.topics.reduce(function sumWeight(sum, item) { return sum + item.weight; }, 0);
    const contribution = (afterExamRecall - beforeExamRecall) * (topic.topicWeight / topicWeightTotal) * course.weight;
    const targetBoost = beforeExamRecall < topic.targetRecall ? 1.12 : 0.82;
    const daysUntilExam = Math.max(0, topic.examTime - slot.endTimeDays);
    const urgency = 1 + 0.42 / (1 + daysUntilExam);
    return contribution * 100 * targetBoost * urgency;
  }

  function greedyOptimize(inputWorkspace, inputSlots) {
    const workspace = normalizeWorkspace(inputWorkspace);
    const slots = normalizeCandidateSlots(inputSlots);
    const lookup = topicLookup(workspace);
    const states = initialTopicStates(workspace);
    const usedMinutes = initialUsedMinutes(workspace);
    const assignments = slots.map(function empty() { return null; });
    let latestAssignedEnd = -Infinity;
    const ordered = slots.map(function mapOrder(slot, index) {
      return { slot, index };
    }).sort(function byTime(a, b) {
      return a.slot.startTimeDays - b.slot.startTimeDays || a.slot.id.localeCompare(b.slot.id);
    });
    ordered.forEach(function eachOrdered(item) {
      const pinnedKey = pinnedKeyForSlot(workspace, item.slot);
      if (pinnedKey) {
        assignments[item.index] = pinnedKey;
        applyReviewToState(lookup.get(pinnedKey), states.get(pinnedKey), item.slot);
        latestAssignedEnd = Math.max(latestAssignedEnd, item.slot.endTimeDays);
        return;
      }
      if (item.slot.startTimeDays < latestAssignedEnd - EPSILON) {
        return;
      }
      let bestKey = null;
      let bestScore = 0.0001;
      const keys = Array.from(lookup.keys()).sort();
      keys.forEach(function eachKey(key) {
        if (!assignmentValidForSlot(workspace, lookup, states, item.slot, key, usedMinutes)) {
          return;
        }
        const topic = lookup.get(key);
        const state = states.get(key);
        const score = hypotheticalMarginalGain(workspace, topic, state, item.slot);
        const tieBreaker = score - state.reviewCount * 0.0001 - topic.difficulty * 0.00001;
        if (tieBreaker > bestScore + EPSILON) {
          bestScore = tieBreaker;
          bestKey = key;
        }
      });
      if (bestKey) {
        assignments[item.index] = bestKey;
        applyReviewToState(lookup.get(bestKey), states.get(bestKey), item.slot);
        usedMinutes.set(item.slot.day, (usedMinutes.get(item.slot.day) || 0) + item.slot.minutes);
        latestAssignedEnd = item.slot.endTimeDays;
      }
    });
    const score = simulateAssignments(workspace, slots, assignments).overallReadiness;
    return { assignments, score, method: "deterministic_marginal_greedy" };
  }

  function createEvaluationContext(workspace, slots) {
    const topics = topicCatalog(workspace);
    const lookup = new Map();
    topics.forEach(function mapTopic(topic) {
      lookup.set(topic.key, topic);
    });
    const caps = new Map();
    workspace.availability.forEach(function eachAvailability(entry) {
      caps.set(entry.day, Math.max(0, Math.min(workspace.settings.maxDailyStudyMinutes, entry.maxMinutes)));
    });
    pinnedInfo(workspace).minutesByDay.forEach(function atLeastPinned(minutes, day) {
      caps.set(day, Math.max(caps.get(day) || 0, minutes));
    });
    const orderedSlots = slots.map(function mapOrder(slot, index) {
      return { slot, index };
    }).sort(function byTime(a, b) {
      return a.slot.startTimeDays - b.slot.startTimeDays || a.slot.id.localeCompare(b.slot.id);
    });
    const courses = workspace.courses.map(function courseEvalData(course) {
      return {
        examTime: courseExamTime(course),
        weight: course.weight,
        topics: course.topics.map(function topicEvalData(topic) {
          return {
            key: topicKey(course.id, topic.id),
            difficulty: topic.difficulty,
            weight: topic.weight
          };
        })
      };
    });
    const orderPositions = new Array(slots.length);
    orderedSlots.forEach(function markPosition(item, position) {
      orderPositions[item.index] = position;
    });
    const topicWeightTotals = new Map();
    topics.forEach(function sumTopicWeight(topic) {
      topicWeightTotals.set(topic.courseId, (topicWeightTotals.get(topic.courseId) || 0) + topic.topicWeight);
    });
    const courseWeightTotal = workspace.courses.reduce(function sumCourseWeight(sum, course) {
      return sum + course.weight;
    }, 0);
    topics.forEach(function assignCoefficient(topic) {
      topic.coefficient = (topic.topicWeight / topicWeightTotals.get(topic.courseId)) * (topic.courseWeight / courseWeightTotal) * 100;
    });
    const pinnedSlotIndexes = new Set();
    slots.forEach(function markPinned(slot, index) {
      if (pinnedKeyForSlot(workspace, slot)) {
        pinnedSlotIndexes.add(index);
      }
    });
    return { topics, lookup, caps, orderedSlots, orderPositions, courses, pinnedSlotIndexes };
  }

  function fastOverallReadiness(workspace, slots, assignments, evaluationContext) {
    const context = evaluationContext || createEvaluationContext(workspace, slots);
    const states = new Map();
    context.topics.forEach(function initialState(topic) {
      states.set(topic.key, seedStateFor(topic));
    });
    const usedMinutes = initialUsedMinutes(workspace);
    let latestAssignedEnd = -Infinity;
    for (let position = 0; position < context.orderedSlots.length; position += 1) {
      const item = context.orderedSlots[position];
      const key = assignments[item.index];
      if (!key) {
        continue;
      }
      const topic = context.lookup.get(key);
      if (!topic || item.slot.endTimeDays > topic.examTime + EPSILON || item.slot.startTimeDays < latestAssignedEnd - EPSILON) {
        return -1;
      }
      if (context.pinnedSlotIndexes.has(item.index)) {
        if (pinnedKeyForSlot(workspace, item.slot) !== key) {
          return -1;
        }
        applyReviewToState(topic, states.get(key), item.slot);
        latestAssignedEnd = Math.max(latestAssignedEnd, item.slot.endTimeDays);
        continue;
      }
      if (!respectsPinnedSpacing(workspace, item.slot, key)) {
        return -1;
      }
      const cap = context.caps.get(item.slot.day) || 0;
      const used = usedMinutes.get(item.slot.day) || 0;
      if (used + item.slot.minutes > cap + EPSILON) {
        return -1;
      }
      const state = states.get(key);
      if (state.reviewCount > 0) {
        const elapsedMinutes = (item.slot.endTimeDays - state.lastReviewTime) * DAY_MINUTES;
        if (elapsedMinutes + EPSILON < workspace.settings.minSpacingMinutes) {
          return -1;
        }
      }
      applyReviewToState(topic, state, item.slot);
      latestAssignedEnd = Math.max(latestAssignedEnd, item.slot.endTimeDays);
      usedMinutes.set(item.slot.day, used + item.slot.minutes);
    }
    let weighted = 0;
    let weightTotal = 0;
    context.courses.forEach(function eachCourse(course) {
      let courseRecall = 0;
      let topicWeightTotal = 0;
      course.topics.forEach(function eachTopic(topic) {
        const state = states.get(topic.key);
        const recall = examRecallProbability(Math.max(0, course.examTime - state.lastReviewTime), state.stability, topic.difficulty);
        courseRecall += recall * topic.weight;
        topicWeightTotal += topic.weight;
      });
      weighted += (courseRecall / topicWeightTotal) * course.weight;
      weightTotal += course.weight;
    });
    return weighted / weightTotal * 100;
  }

  function evaluateTopicTimeline(workspace, slots, topic, eventIndexes, orderPositions) {
    const state = seedStateFor(topic);
    const orderedEvents = eventIndexes.slice().sort(function byPosition(a, b) {
      return orderPositions[a] - orderPositions[b];
    });
    let valid = true;
    let previousPinned = false;
    for (let eventIndex = 0; eventIndex < orderedEvents.length; eventIndex += 1) {
      const slot = slots[orderedEvents[eventIndex]];
      const pinned = pinnedKeyForSlot(workspace, slot) != null;
      if (slot.endTimeDays > topic.examTime + EPSILON) {
        valid = false;
        break;
      }
      if (pinned && pinnedKeyForSlot(workspace, slot) !== topic.key) {
        valid = false;
        break;
      }
      const bothPinned = pinned && previousPinned;
      previousPinned = pinned;
      if (state.reviewCount > 0 && !bothPinned) {
        const elapsedMinutes = (slot.endTimeDays - state.lastReviewTime) * DAY_MINUTES;
        if (elapsedMinutes + EPSILON < workspace.settings.minSpacingMinutes) {
          valid = false;
          break;
        }
      }
      applyReviewToState(topic, state, slot);
    }
    const recall = examRecallProbability(Math.max(0, topic.examTime - state.lastReviewTime), state.stability, topic.difficulty);
    return { valid, recall, state, events: orderedEvents };
  }

  function analyzeIncrementalAssignments(workspace, slots, assignments, context) {
    const eventsByKey = new Map();
    context.topics.forEach(function initializeEvents(topic) {
      eventsByKey.set(topic.key, []);
    });
    const dailyLoads = new Map();
    let valid = true;
    let latestAssignedEnd = -Infinity;
    context.orderedSlots.forEach(function scanSlot(item) {
      const key = assignments[item.index];
      if (!key) {
        return;
      }
      if (!context.lookup.has(key)) {
        valid = false;
        return;
      }
      if (item.slot.startTimeDays < latestAssignedEnd - EPSILON) {
        valid = false;
      }
      latestAssignedEnd = Math.max(latestAssignedEnd, item.slot.endTimeDays);
      const nextLoad = (dailyLoads.get(item.slot.day) || 0) + item.slot.minutes;
      dailyLoads.set(item.slot.day, nextLoad);
      if (nextLoad > (context.caps.get(item.slot.day) || 0) + EPSILON) {
        valid = false;
      }
      eventsByKey.get(key).push(item.index);
    });
    const topicEvals = new Map();
    context.topics.forEach(function evaluateTopic(topic) {
      const evaluation = evaluateTopicTimeline(workspace, slots, topic, eventsByKey.get(topic.key), context.orderPositions);
      if (!evaluation.valid) {
        valid = false;
      }
      topicEvals.set(topic.key, evaluation);
    });
    return { valid, eventsByKey, topicEvals, dailyLoads };
  }

  function eventsAfterMove(events, removeIndex, addIndex, orderPositions) {
    const next = [];
    events.forEach(function copyEvent(index) {
      if (index !== removeIndex) {
        next.push(index);
      }
    });
    if (addIndex != null) {
      next.push(addIndex);
    }
    next.sort(function byPosition(a, b) {
      return orderPositions[a] - orderPositions[b];
    });
    return next;
  }

  function slotsOverlap(a, b) {
    return a.startTimeDays < b.endTimeDays - EPSILON && b.startTimeDays < a.endTimeDays - EPSILON;
  }

  function localSearchImprove(workspace, slots, initialAssignments) {
    const evaluationContext = createEvaluationContext(workspace, slots);
    const keys = evaluationContext.topics.map(function pickKey(topic) { return topic.key; });
    const current = initialAssignments.slice();
    let currentScore = fastOverallReadiness(workspace, slots, current, evaluationContext);
    const analysis = analyzeIncrementalAssignments(workspace, slots, current, evaluationContext);
    if (!analysis.valid || currentScore < 0) {
      return { assignments: current, score: currentScore, method: "hybrid_local_search", moves: 0 };
    }
    const eventsByKey = analysis.eventsByKey;
    const topicEvals = analysis.topicEvals;
    const dailyLoads = analysis.dailyLoads;
    const choices = [null].concat(keys);
    const maxPasses = Math.min(42, Math.max(18, slots.length));
    const maxSlotDurationDays = slots.reduce(function maxDuration(maximum, slot) {
      return Math.max(maximum, slot.endTimeDays - slot.startTimeDays);
    }, 0);
    let moves = 0;

    function hasOccupiedOverlap(slotIndex, slot) {
      const position = evaluationContext.orderPositions[slotIndex];
      const earliestRelevantStart = slot.startTimeDays - maxSlotDurationDays;
      for (let scan = position - 1; scan >= 0; scan -= 1) {
        const item = evaluationContext.orderedSlots[scan];
        if (item.slot.startTimeDays < earliestRelevantStart - EPSILON) {
          break;
        }
        if (item.index !== slotIndex && current[item.index] && slotsOverlap(slot, item.slot)) {
          return true;
        }
      }
      for (let scan = position + 1; scan < evaluationContext.orderedSlots.length; scan += 1) {
        const item = evaluationContext.orderedSlots[scan];
        if (item.slot.startTimeDays >= slot.endTimeDays - EPSILON) {
          break;
        }
        if (item.index !== slotIndex && current[item.index] && slotsOverlap(slot, item.slot)) {
          return true;
        }
      }
      return false;
    }

    function evaluateMove(slotIndex, choice) {
      const original = current[slotIndex];
      const slot = slots[slotIndex];
      let feasible = true;
      const nextLoad = (dailyLoads.get(slot.day) || 0) - (original ? slot.minutes : 0) + (choice ? slot.minutes : 0);
      if (nextLoad > (evaluationContext.caps.get(slot.day) || 0) + EPSILON) {
        feasible = false;
      }
      if (feasible && choice && hasOccupiedOverlap(slotIndex, slot)) {
        feasible = false;
      }
      let previousEval = null;
      let choiceEval = null;
      if (feasible && original) {
        const events = eventsAfterMove(eventsByKey.get(original), slotIndex, null, evaluationContext.orderPositions);
        previousEval = evaluateTopicTimeline(workspace, slots, evaluationContext.lookup.get(original), events, evaluationContext.orderPositions);
        if (!previousEval.valid) {
          feasible = false;
        }
      }
      if (feasible && choice) {
        const events = eventsAfterMove(eventsByKey.get(choice), null, slotIndex, evaluationContext.orderPositions);
        choiceEval = evaluateTopicTimeline(workspace, slots, evaluationContext.lookup.get(choice), events, evaluationContext.orderPositions);
        if (!choiceEval.valid) {
          feasible = false;
        }
      }
      if (!feasible) {
        return -1;
      }
      let delta = 0;
      if (original) {
        delta += (previousEval.recall - topicEvals.get(original).recall) * evaluationContext.lookup.get(original).coefficient;
      }
      if (choice) {
        delta += (choiceEval.recall - topicEvals.get(choice).recall) * evaluationContext.lookup.get(choice).coefficient;
      }
      return currentScore + delta;
    }

    for (let pass = 0; pass < maxPasses; pass += 1) {
      let bestMove = null;
      let bestMoveScore = currentScore;
      for (let slotIndex = 0; slotIndex < slots.length; slotIndex += 1) {
        if (evaluationContext.pinnedSlotIndexes.has(slotIndex)) {
          continue;
        }
        const original = current[slotIndex];
        for (let choiceIndex = 0; choiceIndex < choices.length; choiceIndex += 1) {
          const choice = choices[choiceIndex];
          if (choice === original) {
            continue;
          }
          const score = evaluateMove(slotIndex, choice);
          if (score > bestMoveScore + 0.000001) {
            bestMoveScore = score;
            bestMove = { slotIndex, key: choice, previous: original };
          }
        }
      }
      if (!bestMove) {
        break;
      }
      const slot = slots[bestMove.slotIndex];
      dailyLoads.set(slot.day, (dailyLoads.get(slot.day) || 0) - (bestMove.previous ? slot.minutes : 0) + (bestMove.key ? slot.minutes : 0));
      if (bestMove.previous) {
        const events = eventsAfterMove(eventsByKey.get(bestMove.previous), bestMove.slotIndex, null, evaluationContext.orderPositions);
        eventsByKey.set(bestMove.previous, events);
        topicEvals.set(bestMove.previous, evaluateTopicTimeline(workspace, slots, evaluationContext.lookup.get(bestMove.previous), events, evaluationContext.orderPositions));
      }
      if (bestMove.key) {
        const events = eventsAfterMove(eventsByKey.get(bestMove.key), null, bestMove.slotIndex, evaluationContext.orderPositions);
        eventsByKey.set(bestMove.key, events);
        topicEvals.set(bestMove.key, evaluateTopicTimeline(workspace, slots, evaluationContext.lookup.get(bestMove.key), events, evaluationContext.orderPositions));
      }
      current[bestMove.slotIndex] = bestMove.key;
      currentScore = bestMoveScore;
      moves += 1;
    }
    return { assignments: current, score: currentScore, method: "hybrid_local_search", moves };
  }

  function equalTimeAssignments(inputWorkspace, slots) {
    const workspace = normalizeWorkspace(inputWorkspace);
    const lookup = topicLookup(workspace);
    const states = initialTopicStates(workspace);
    const usedMinutes = initialUsedMinutes(workspace);
    const assignedMinutes = new Map();
    const assignments = slots.map(function empty() { return null; });
    const keys = Array.from(lookup.keys()).sort();
    let latestAssignedEnd = -Infinity;
    keys.forEach(function initialize(key) { assignedMinutes.set(key, 0); });
    const ordered = slots.map(function mapOrder(slot, index) {
      return { slot, index };
    }).sort(function byTime(a, b) {
      return a.slot.startTimeDays - b.slot.startTimeDays || a.slot.id.localeCompare(b.slot.id);
    });
    ordered.forEach(function eachSlot(item) {
      const pinnedKey = pinnedKeyForSlot(workspace, item.slot);
      if (pinnedKey) {
        assignments[item.index] = pinnedKey;
        applyReviewToState(lookup.get(pinnedKey), states.get(pinnedKey), item.slot);
        assignedMinutes.set(pinnedKey, assignedMinutes.get(pinnedKey) + item.slot.minutes);
        latestAssignedEnd = Math.max(latestAssignedEnd, item.slot.endTimeDays);
        return;
      }
      if (item.slot.startTimeDays < latestAssignedEnd - EPSILON) {
        return;
      }
      const eligible = keys.filter(function filterKey(key) {
        return assignmentValidForSlot(workspace, lookup, states, item.slot, key, usedMinutes);
      });
      if (eligible.length === 0) {
        return;
      }
      eligible.sort(function compareKeys(a, b) {
        const minuteDelta = assignedMinutes.get(a) - assignedMinutes.get(b);
        if (minuteDelta !== 0) {
          return minuteDelta;
        }
        const topicA = lookup.get(a);
        const topicB = lookup.get(b);
        return topicA.examTime - topicB.examTime || topicB.difficulty - topicA.difficulty || a.localeCompare(b);
      });
      const chosen = eligible[0];
      assignments[item.index] = chosen;
      applyReviewToState(lookup.get(chosen), states.get(chosen), item.slot);
      usedMinutes.set(item.slot.day, (usedMinutes.get(item.slot.day) || 0) + item.slot.minutes);
      assignedMinutes.set(chosen, assignedMinutes.get(chosen) + item.slot.minutes);
      latestAssignedEnd = item.slot.endTimeDays;
    });
    return assignments;
  }

  function cramAssignments(inputWorkspace, slots) {
    const workspace = normalizeWorkspace(inputWorkspace);
    const lookup = topicLookup(workspace);
    const states = initialTopicStates(workspace);
    const usedMinutes = initialUsedMinutes(workspace);
    const assignedMinutes = new Map();
    const assignments = slots.map(function empty() { return null; });
    const keys = Array.from(lookup.keys()).sort();
    let latestAssignedEnd = -Infinity;
    keys.forEach(function initialize(key) { assignedMinutes.set(key, 0); });
    const ordered = slots.map(function mapOrder(slot, index) {
      return { slot, index };
    }).sort(function byTime(a, b) {
      return a.slot.startTimeDays - b.slot.startTimeDays || a.slot.id.localeCompare(b.slot.id);
    });
    ordered.forEach(function eachSlot(item) {
      const pinnedKey = pinnedKeyForSlot(workspace, item.slot);
      if (pinnedKey) {
        assignments[item.index] = pinnedKey;
        applyReviewToState(lookup.get(pinnedKey), states.get(pinnedKey), item.slot);
        assignedMinutes.set(pinnedKey, assignedMinutes.get(pinnedKey) + item.slot.minutes);
        latestAssignedEnd = Math.max(latestAssignedEnd, item.slot.endTimeDays);
        return;
      }
      if (item.slot.startTimeDays < latestAssignedEnd - EPSILON) {
        return;
      }
      const eligible = keys.filter(function filterKey(key) {
        const topic = lookup.get(key);
        const earliest = topic.examTime - workspace.settings.cramWindowHours / 24;
        return item.slot.endTimeDays >= earliest - EPSILON && assignmentValidForSlot(workspace, lookup, states, item.slot, key, usedMinutes);
      });
      if (!eligible.length) {
        return;
      }
      eligible.sort(function compareKeys(a, b) {
        const topicA = lookup.get(a);
        const topicB = lookup.get(b);
        return topicA.examTime - topicB.examTime ||
          assignedMinutes.get(a) - assignedMinutes.get(b) ||
          topicB.difficulty - topicA.difficulty ||
          topicA.initialStability - topicB.initialStability ||
          a.localeCompare(b);
      });
      const chosen = eligible[0];
      assignments[item.index] = chosen;
      applyReviewToState(lookup.get(chosen), states.get(chosen), item.slot);
      usedMinutes.set(item.slot.day, (usedMinutes.get(item.slot.day) || 0) + item.slot.minutes);
      assignedMinutes.set(chosen, assignedMinutes.get(chosen) + item.slot.minutes);
      latestAssignedEnd = item.slot.endTimeDays;
    });
    return assignments;
  }

  function jainFairness(values) {
    if (!values.length) {
      return 1;
    }
    const sum = values.reduce(function add(total, value) { return total + value; }, 0);
    const squareSum = values.reduce(function addSquare(total, value) { return total + value * value; }, 0);
    if (sum <= EPSILON || squareSum <= EPSILON) {
      return 1;
    }
    return (sum * sum) / (values.length * squareSum);
  }

  function computeMetrics(inputWorkspace, slots, assignments, simulation) {
    const workspace = normalizeWorkspace(inputWorkspace);
    const horizon = maxExamDay(workspace);
    const dailyLoads = [];
    const dailyMap = new Map();
    simulation.blocks.forEach(function eachBlock(block) {
      dailyMap.set(block.day, (dailyMap.get(block.day) || 0) + block.minutes);
    });
    for (let day = 0; day <= horizon; day += 1) {
      dailyLoads.push(dailyMap.get(day) || 0);
    }
    const cutoffMinutes = minutesFromHour(sleepCutoffHour(workspace.settings));
    const morningMinutes = minutesFromHour(workspace.settings.morningHour);
    let compliantBlocks = 0;
    simulation.blocks.forEach(function checkSleep(block) {
      if (block.endMin <= cutoffMinutes + EPSILON && block.startMin >= morningMinutes - EPSILON) {
        compliantBlocks += 1;
      }
    });
    const totalMinutes = simulation.blocks.reduce(function sumMinutes(sum, block) { return sum + block.minutes; }, 0);
    const latestBlockEndMin = simulation.blocks.length ? Math.max.apply(null, simulation.blocks.map(function pickEnd(block) { return block.endMin; })) : null;
    return {
      examRecallPercent: round(simulation.overallReadiness, 4),
      worstTopicRecallPercent: round(simulation.worstTopicRecall * 100, 4),
      jainFairness: round(jainFairness(dailyLoads), 6),
      sleepCompliancePercent: simulation.blocks.length ? round(compliantBlocks / simulation.blocks.length * 100, 4) : 100,
      sleepGuardHours: workspace.settings.sleepGuardHours,
      sleepCutoffMin: cutoffMinutes,
      latestBlockEndMin,
      latestBlockEnd: latestBlockEndMin == null ? null : endHourLabel(latestBlockEndMin),
      peakDailyMinutes: dailyLoads.length ? Math.max.apply(null, dailyLoads) : 0,
      totalMinutes,
      totalBlocks: simulation.blocks.length,
      dailyLoads,
      averageDailyMinutes: dailyLoads.length ? round(dailyLoads.reduce(function add(sum, value) { return sum + value; }, 0) / dailyLoads.length, 4) : 0
    };
  }

  function scheduleWorkspace(inputWorkspace, strategy) {
    const workspace = normalizeWorkspace(inputWorkspace);
    const chosenStrategy = strategy || "spaced_optimal";
    if (!["spaced_optimal", "cram_last_minute", "equal_time"].includes(chosenStrategy)) {
      throw new RangeError("strategy must be spaced_optimal, cram_last_minute, or equal_time");
    }
    const slots = generateCandidateSlots(workspace);
    let optimized = keepPlanWhenPinsAgree(workspace, slots, chosenStrategy);
    if (optimized) {
      // The plan without pins already contains every finished block, so it is reused as is:
      // ticking a block done never reshuffles the rest of the week.
    } else if (chosenStrategy === "spaced_optimal") {
      const totalTopics = topicCatalog(workspace).length;
      if (totalTopics <= 4 && slots.length <= 6) {
        optimized = exactOptimize(workspace, slots);
      } else {
        const greedy = greedyOptimize(workspace, slots);
        const equalAssignments = equalTimeAssignments(workspace, slots);
        const equalScore = fastOverallReadiness(workspace, slots, equalAssignments);
        const seed = greedy.score >= equalScore ? greedy.assignments : equalAssignments;
        optimized = localSearchImprove(workspace, slots, seed);
      }
    } else if (chosenStrategy === "cram_last_minute") {
      const assignments = cramAssignments(workspace, slots);
      optimized = { assignments, score: simulateAssignments(workspace, slots, assignments).overallReadiness, method: "cram_window" };
    } else {
      const assignments = equalTimeAssignments(workspace, slots);
      optimized = { assignments, score: simulateAssignments(workspace, slots, assignments).overallReadiness, method: "equal_time_round_robin" };
    }
    const simulation = simulateAssignments(workspace, slots, optimized.assignments);
    const metrics = computeMetrics(workspace, slots, optimized.assignments, simulation);
    return {
      version: VERSION,
      strategy: chosenStrategy,
      optimizerMethod: optimized.method,
      workspace,
      slots: slots.map(function publicSlot(slot) {
        return {
          id: slot.id,
          day: slot.day,
          startMin: slot.startMin,
          endMin: slot.endMin,
          start: hourLabel(slot.startMin),
          end: endHourLabel(slot.endMin),
          minutes: slot.minutes,
          startTimeDays: slot.startTimeDays,
          endTimeDays: slot.endTimeDays
        };
      }),
      assignments: optimized.assignments.slice(),
      blocks: simulation.blocks,
      courseOutcomes: simulation.courseOutcomes,
      topicOutcomes: simulation.topicOutcomes.map(function stripState(topic) {
        const copy = Object.assign({}, topic);
        return copy;
      }),
      metrics,
      progress: summarizeProgress(workspace, simulation.blocks),
      objectiveScore: round(optimized.score, 8)
    };
  }

  function summarizeProgress(workspace, blocks) {
    const progress = workspace.progress || { completed: [], replanFromDay: 0, skippedDays: [] };
    const doneBlocks = blocks.filter(function isDone(block) { return block.done; });
    const doneMinutes = doneBlocks.reduce(function sum(total, block) { return total + block.minutes; }, 0);
    const totalMinutes = blocks.reduce(function sum(total, block) { return total + block.minutes; }, 0);
    return {
      replanFromDay: progress.replanFromDay,
      skippedDays: progress.skippedDays.slice(),
      historyBlocks: blocks.filter(function isHistory(block) { return block.history; }).length,
      doneBlocks: doneBlocks.length,
      totalBlocks: blocks.length,
      doneMinutes,
      totalMinutes,
      donePercent: blocks.length ? round(doneBlocks.length / blocks.length * 100, 4) : 0,
      unmatchedCompleted: progress.completed.length - doneBlocks.length
    };
  }

  // Zero-server study-pod invite links. The roster plus a small exam summary travel inside the
  // URL fragment as base64url JSON, so nothing is ever sent to a server. UTF-8 and base64url are
  // hand-written here so the codec behaves the same in every browser, Node, and bare VM sandbox.
  const POD_INVITE_VERSION = 1;
  const MAX_POD_INVITE_LENGTH = 6000;
  const BASE64URL_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

  function utf8Encode(text) {
    const bytes = [];
    for (let index = 0; index < text.length; index += 1) {
      let code = text.charCodeAt(index);
      if (code >= 0xD800 && code <= 0xDBFF && index + 1 < text.length) {
        const low = text.charCodeAt(index + 1);
        if (low >= 0xDC00 && low <= 0xDFFF) {
          code = 0x10000 + ((code - 0xD800) << 10) + (low - 0xDC00);
          index += 1;
        }
      }
      if (code >= 0xD800 && code <= 0xDFFF) {
        code = 0xFFFD;
      }
      if (code < 0x80) {
        bytes.push(code);
      } else if (code < 0x800) {
        bytes.push(0xC0 | (code >> 6), 0x80 | (code & 0x3F));
      } else if (code < 0x10000) {
        bytes.push(0xE0 | (code >> 12), 0x80 | ((code >> 6) & 0x3F), 0x80 | (code & 0x3F));
      } else {
        bytes.push(0xF0 | (code >> 18), 0x80 | ((code >> 12) & 0x3F), 0x80 | ((code >> 6) & 0x3F), 0x80 | (code & 0x3F));
      }
    }
    return bytes;
  }

  // Strict decoder: overlong forms, surrogates, truncated sequences, and code points above
  // U+10FFFF all return null instead of being repaired.
  function utf8Decode(bytes) {
    let output = "";
    let index = 0;
    while (index < bytes.length) {
      const first = bytes[index];
      let code;
      let extra;
      let minimum;
      if (first < 0x80) {
        code = first;
        extra = 0;
        minimum = 0;
      } else if (first >= 0xC2 && first <= 0xDF) {
        code = first & 0x1F;
        extra = 1;
        minimum = 0x80;
      } else if (first >= 0xE0 && first <= 0xEF) {
        code = first & 0x0F;
        extra = 2;
        minimum = 0x800;
      } else if (first >= 0xF0 && first <= 0xF4) {
        code = first & 0x07;
        extra = 3;
        minimum = 0x10000;
      } else {
        return null;
      }
      // A truncated sequence reads undefined past the end and is rejected below.
      for (let step = 1; step <= extra; step += 1) {
        const next = bytes[index + step];
        if (next == null || (next & 0xC0) !== 0x80) {
          return null;
        }
        code = (code << 6) | (next & 0x3F);
      }
      if (code < minimum || code > 0x10FFFF || (code >= 0xD800 && code <= 0xDFFF)) {
        return null;
      }
      output += String.fromCodePoint(code);
      index += extra + 1;
    }
    return output;
  }

  function base64UrlEncodeBytes(bytes) {
    let output = "";
    for (let index = 0; index < bytes.length; index += 3) {
      const a = bytes[index];
      const b = index + 1 < bytes.length ? bytes[index + 1] : 0;
      const c = index + 2 < bytes.length ? bytes[index + 2] : 0;
      const triple = (a << 16) | (b << 8) | c;
      output += BASE64URL_ALPHABET[(triple >> 18) & 63] + BASE64URL_ALPHABET[(triple >> 12) & 63];
      if (index + 1 < bytes.length) {
        output += BASE64URL_ALPHABET[(triple >> 6) & 63];
      }
      if (index + 2 < bytes.length) {
        output += BASE64URL_ALPHABET[triple & 63];
      }
    }
    return output;
  }

  function base64UrlDecodeBytes(text) {
    if (typeof text !== "string" || !/^[A-Za-z0-9_-]*$/.test(text) || text.length % 4 === 1) {
      return null;
    }
    const bytes = [];
    for (let index = 0; index < text.length; index += 4) {
      const chunk = text.slice(index, index + 4);
      const values = chunk.split("").map(function valueOf(character) { return BASE64URL_ALPHABET.indexOf(character); });
      const triple = (values[0] << 18) | (values[1] << 12) | ((values[2] || 0) << 6) | (values[3] || 0);
      bytes.push((triple >> 16) & 255);
      if (chunk.length > 2) {
        bytes.push((triple >> 8) & 255);
      }
      if (chunk.length > 3) {
        bytes.push(triple & 255);
      }
      // Canonical form only: unused low bits in a short final chunk must be zero.
      if (chunk.length === 2 && (values[1] & 15) !== 0) {
        return null;
      }
      if (chunk.length === 3 && (values[2] & 3) !== 0) {
        return null;
      }
    }
    return bytes;
  }

  function encodePodInvite(inputWorkspace) {
    const workspace = normalizeWorkspace(inputWorkspace);
    if (workspace.pod.students.length < 2) {
      throw new RangeError("a study-pod invite needs at least two students");
    }
    const payload = {
      v: POD_INVITE_VERSION,
      d: workspace.meta.startDate,
      c: workspace.courses.map(function courseSummary(course) {
        return [course.name, course.examDay, course.examHour];
      }),
      s: workspace.pod.students.map(function studentRow(student) {
        return [
          student.id,
          student.name,
          student.freeWindows.map(function windowRow(window) { return [window.day, window.start, window.end]; }),
          Object.keys(student.confidence).sort().map(function confidenceRow(topic) { return [topic, student.confidence[topic]]; })
        ];
      })
    };
    const token = base64UrlEncodeBytes(utf8Encode(JSON.stringify(payload)));
    if (token.length > MAX_POD_INVITE_LENGTH) {
      throw new RangeError("this study pod is too large to fit in one invite link");
    }
    return token;
  }

  function podInviteHash(inputWorkspace) {
    return "#pod=" + encodePodInvite(inputWorkspace);
  }

  function rejectInvite(errors) {
    return { valid: false, errors: errors.slice().sort(), pod: null, summary: null };
  }

  function decodePodInvite(token) {
    if (typeof token !== "string" || token.length === 0) {
      return rejectInvite(["invite link is empty"]);
    }
    if (token.length > MAX_POD_INVITE_LENGTH) {
      return rejectInvite(["invite link is too long"]);
    }
    const bytes = base64UrlDecodeBytes(token);
    if (!bytes) {
      return rejectInvite(["invite link is not valid base64url text"]);
    }
    const text = utf8Decode(bytes);
    if (text == null) {
      return rejectInvite(["invite link is not valid UTF-8 text"]);
    }
    let payload;
    try {
      payload = JSON.parse(text);
    } catch (error) {
      return rejectInvite(["invite link does not hold valid JSON"]);
    }
    const errors = [];
    scanHostileKeys(payload, "invite", errors);
    if (errors.length) {
      return rejectInvite(errors);
    }
    if (!isPlainObject(payload)) {
      return rejectInvite(["invite must be an object"]);
    }
    Object.keys(payload).forEach(function checkKey(key) {
      if (!["v", "d", "c", "s"].includes(key)) {
        errors.push("invite." + key + " is not a known invite field");
      }
    });
    if (payload.v !== POD_INVITE_VERSION) {
      errors.push("invite.v must be " + POD_INVITE_VERSION);
    }
    if (typeof payload.d !== "string" || !validDateString(payload.d)) {
      errors.push("invite.d must be a valid YYYY-MM-DD start date");
    }
    const courses = [];
    if (!Array.isArray(payload.c) || payload.c.length > 12) {
      errors.push("invite.c must be an array of at most 12 exams");
    } else {
      payload.c.forEach(function checkCourse(row, index) {
        const path = "invite.c[" + index + "]";
        if (!Array.isArray(row) || row.length !== 3) {
          errors.push(path + " must be [name, examDay, examHour]");
          return;
        }
        const name = row[0];
        if (typeof name !== "string" || !name.trim() || name.length > 80 || hasControlCharacters(name)) {
          errors.push(path + " name must be printable text of at most 80 characters");
          return;
        }
        if (!Number.isInteger(row[1]) || row[1] < 1 || row[1] > 21) {
          errors.push(path + " examDay must be an integer in the range 1..21");
          return;
        }
        if (!finiteNumber(row[2]) || row[2] < 0 || row[2] > 23.75) {
          errors.push(path + " examHour must be in the range 0..23.75");
          return;
        }
        courses.push({ name: name.trim(), examDay: row[1], examHour: row[2] });
      });
    }
    const students = [];
    if (!Array.isArray(payload.s) || payload.s.length < 2 || payload.s.length > 6) {
      errors.push("invite.s must list 2..6 students");
    } else {
      payload.s.forEach(function checkStudent(row, index) {
        const path = "invite.s[" + index + "]";
        if (!Array.isArray(row) || row.length !== 4 || !Array.isArray(row[2]) || !Array.isArray(row[3])) {
          errors.push(path + " must be [id, name, windows, confidence]");
          return;
        }
        const freeWindows = [];
        row[2].forEach(function windowRow(item, windowIndex) {
          if (!Array.isArray(item) || item.length !== 3) {
            errors.push(path + " window " + windowIndex + " must be [day, start, end]");
            return;
          }
          freeWindows.push({ day: item[0], start: item[1], end: item[2] });
        });
        const confidence = {};
        row[3].forEach(function confidenceRow(item, confidenceIndex) {
          if (!Array.isArray(item) || item.length !== 2 || typeof item[0] !== "string") {
            errors.push(path + " confidence " + confidenceIndex + " must be [topic, level]");
            return;
          }
          if (Object.prototype.hasOwnProperty.call(confidence, item[0])) {
            errors.push(path + " repeats confidence topic " + item[0].slice(0, 40));
            return;
          }
          confidence[item[0]] = item[1];
        });
        students.push({ id: row[0], name: row[1], freeWindows, confidence });
      });
    }
    if (errors.length) {
      return rejectInvite(errors);
    }
    const podErrors = [];
    const pod = validatePodSection({ students }, podErrors);
    if (podErrors.length) {
      return rejectInvite(podErrors.map(function prefix(error) { return "invite " + error; }));
    }
    return {
      valid: true,
      errors: [],
      pod: canonicalValue(pod),
      summary: { startDate: payload.d, courses }
    };
  }

  // Reads a location hash such as "#pod=..." and returns null when it is not a pod invite.
  function podInviteFromHash(hash) {
    const text = String(hash == null ? "" : hash);
    const match = /^#?pod=(.*)$/.exec(text);
    if (!match) {
      return null;
    }
    return decodePodInvite(match[1]);
  }

  function emptyProgress() {
    return { completed: [], replanFromDay: 0, skippedDays: [] };
  }

  function withProgress(inputWorkspace, mutate) {
    const workspace = JSON.parse(JSON.stringify(normalizeWorkspace(inputWorkspace)));
    const progress = workspace.progress || emptyProgress();
    mutate(progress, workspace);
    if (!progress.completed.length && !progress.skippedDays.length && progress.replanFromDay === 0) {
      delete workspace.progress;
    } else {
      workspace.progress = progress;
    }
    return normalizeWorkspace(workspace);
  }

  function blockIdentity(block) {
    if (!block || !Number.isInteger(block.day) || !Number.isInteger(block.startMin) || !Number.isInteger(block.minutes) ||
      typeof block.courseId !== "string" || typeof block.topicId !== "string") {
      throw new TypeError("block must include integer day, startMin, minutes and string courseId, topicId");
    }
    return { day: block.day, startMin: block.startMin, minutes: block.minutes, courseId: block.courseId, topicId: block.topicId };
  }

  // Marks one scheduled block as finished (or not). Marking only records progress; the plan
  // itself changes only when the student asks for a re-plan.
  function setBlockDone(inputWorkspace, block, done) {
    const identity = blockIdentity(block);
    const id = completedBlockId(identity);
    return withProgress(inputWorkspace, function toggle(progress) {
      progress.completed = progress.completed.filter(function keep(entry) { return completedBlockId(entry) !== id; });
      if (done) {
        progress.completed.push(identity);
      }
    });
  }

  // "I missed this day": every unfinished block on or before the day is treated as not done,
  // finished blocks on those days become fixed history, finished blocks on later days stay
  // pinned, and every later day is re-optimized from that state.
  function replanAfterMissedDay(inputWorkspace, day) {
    if (!Number.isInteger(day) || day < 0 || day > 21) {
      throw new RangeError("day must be an integer in the range 0..21");
    }
    return withProgress(inputWorkspace, function replan(progress) {
      progress.replanFromDay = Math.max(progress.replanFromDay, day + 1);
      // Days that become past cannot stay days off; finished blocks are always kept.
      progress.skippedDays = progress.skippedDays.filter(function ahead(item) { return item >= progress.replanFromDay; });
    });
  }

  // A future day off: no new study lands there. Days that already hold finished blocks or
  // that are already in the past cannot be skipped.
  function toggleSkippedDay(inputWorkspace, day) {
    if (!Number.isInteger(day) || day < 0 || day > 21) {
      throw new RangeError("day must be an integer in the range 0..21");
    }
    return withProgress(inputWorkspace, function toggle(progress) {
      if (progress.skippedDays.includes(day)) {
        progress.skippedDays = progress.skippedDays.filter(function keep(item) { return item !== day; });
        return;
      }
      if (day < progress.replanFromDay) {
        throw new RangeError("day " + day + " is already in the past for this plan");
      }
      if (progress.completed.some(function onDay(entry) { return entry.day === day; })) {
        throw new RangeError("day " + day + " already has finished blocks");
      }
      progress.skippedDays.push(day);
    });
  }

  function undoReplan(inputWorkspace) {
    return withProgress(inputWorkspace, function undo(progress) {
      progress.replanFromDay = 0;
    });
  }

  function clearProgress(inputWorkspace) {
    return withProgress(inputWorkspace, function clear(progress) {
      progress.completed = [];
      progress.skippedDays = [];
      progress.replanFromDay = 0;
    });
  }

  // When every pinned (finished, open-day) block already appears in the plan computed without
  // pins, that plan is valid under the pins and scores identically, so it is kept unchanged.
  function keepPlanWhenPinsAgree(workspace, slots, strategy) {
    const pinned = pinnedInfo(workspace);
    if (!pinned.count) {
      return null;
    }
    const unpinnedInput = JSON.parse(JSON.stringify(workspace));
    unpinnedInput.progress.completed = unpinnedInput.progress.completed.filter(function historyOnly(entry) {
      return entry.day < unpinnedInput.progress.replanFromDay;
    });
    const unpinned = scheduleWorkspace(normalizeWorkspace(unpinnedInput), strategy);
    const keyBySlot = new Map();
    unpinned.blocks.forEach(function indexBlock(block) {
      if (!block.history) {
        keyBySlot.set(block.day + "|" + block.startMin + "|" + block.minutes, block.key);
      }
    });
    const containsAllPins = Array.from(pinned.bySlot.entries()).every(function hasPin(pair) {
      return keyBySlot.get(pair[0]) === pair[1].key;
    });
    if (!containsAllPins) {
      return null;
    }
    const assignments = slots.map(function assignmentFor(slot) {
      return keyBySlot.get(slot.day + "|" + slot.startMin + "|" + slot.minutes) || null;
    });
    if (assignments.filter(Boolean).length !== keyBySlot.size || !assignmentIsValid(workspace, slots, assignments, workspace)) {
      return null;
    }
    return {
      assignments,
      score: simulateAssignments(workspace, slots, assignments, workspace).overallReadiness,
      method: unpinned.optimizerMethod
    };
  }

  function compareStrategies(inputWorkspace) {
    const workspace = normalizeWorkspace(inputWorkspace);
    const spaced = scheduleWorkspace(workspace, "spaced_optimal");
    const cram = scheduleWorkspace(workspace, "cram_last_minute");
    const equal = scheduleWorkspace(workspace, "equal_time");
    const rows = [spaced, cram, equal].map(function rowFor(result) {
      return {
        strategy: result.strategy,
        examRecallPercent: result.metrics.examRecallPercent,
        worstTopicRecallPercent: result.metrics.worstTopicRecallPercent,
        jainFairness: result.metrics.jainFairness,
        sleepCompliancePercent: result.metrics.sleepCompliancePercent,
        totalMinutes: result.metrics.totalMinutes,
        totalBlocks: result.metrics.totalBlocks
      };
    });
    return {
      spaced,
      cram,
      equal,
      rows,
      advantageVsCram: round(spaced.metrics.examRecallPercent - cram.metrics.examRecallPercent, 4),
      advantageVsEqual: round(spaced.metrics.examRecallPercent - equal.metrics.examRecallPercent, 4)
    };
  }

  function cramBaselineLabel(settings) {
    const hours = settings && finiteNumber(settings.cramWindowHours) ? settings.cramWindowHours : DEFAULTS.cramWindowHours;
    if (hours % 24 === 0) {
      const days = hours / 24;
      return "Cram (last " + days + (days === 1 ? " day)" : " days)");
    }
    return "Cram (last " + round(hours, 2) + "h)";
  }

  function strategyLabel(strategy, settings) {
    if (strategy === "cram_last_minute") {
      return cramBaselineLabel(settings);
    }
    if (strategy === "equal_time") {
      return "Equal split";
    }
    if (strategy === "spaced_optimal") {
      return "Spaced plan";
    }
    return String(strategy);
  }

  function buildRecallForecast(inputWorkspace, scheduleResult) {
    const workspace = normalizeWorkspace(inputWorkspace);
    const examTimes = workspace.courses.map(courseExamTime);
    // Sample through the latest real exam timestamp (for example day 10 at 09:00 is 10.375),
    // not just the exam day's midnight, so same-day reviews and the exam point are included.
    const endTime = Math.max(1, Math.max.apply(null, examTimes));
    const gridCount = Math.max(2, Math.ceil(endTime * 8) + 1);
    const rawSamples = [];
    for (let index = 0; index < gridCount; index += 1) {
      rawSamples.push(index * endTime / (gridCount - 1));
    }
    examTimes.forEach(function addExamTime(time) { rawSamples.push(time); });
    rawSamples.sort(function byTime(a, b) { return a - b; });
    const samples = rawSamples.filter(function unique(time, index) {
      return index === 0 || time - rawSamples[index - 1] > 1e-9;
    });
    const reviewEvents = scheduleResult.blocks.map(function eachBlock(block) {
      return {
        key: block.key,
        endTimeDays: (block.day * DAY_MINUTES + block.endMin) / DAY_MINUTES,
        stabilityAfter: block.stabilityAfter
      };
    });

    function topicStateAt(topic, events, time) {
      let stability = topic.stability;
      let lastReviewTime = topic.lastReviewDay;
      events.forEach(function applyEvent(event) {
        if (event.endTimeDays <= time + EPSILON) {
          stability = event.stabilityAfter;
          lastReviewTime = event.endTimeDays;
        }
      });
      return { stability, lastReviewTime };
    }

    const courses = workspace.courses.map(function forecastCourse(course) {
      const examTime = courseExamTime(course);
      const topicSeries = course.topics.map(function forecastTopic(topic) {
        const key = topicKey(course.id, topic.id);
        const events = reviewEvents.filter(function matchEvent(event) { return event.key === key; })
          .sort(function byTime(a, b) { return a.endTimeDays - b.endTimeDays; });
        function pointAt(time) {
          const visibleTime = Math.min(time, examTime);
          const topicState = topicStateAt(topic, events, visibleTime);
          const elapsed = Math.max(0, visibleTime - topicState.lastReviewTime);
          return {
            time,
            // Same pressure-adjusted exam recall the headline metric reports.
            recall: examRecallProbability(elapsed, topicState.stability, topic.difficulty),
            rawRecall: retrievability(elapsed, topicState.stability)
          };
        }
        return { key, id: topic.id, name: topic.name, weight: topic.weight, points: samples.map(pointAt), examPoint: pointAt(examTime) };
      });
      const weightTotal = topicSeries.reduce(function sumWeight(sum, topic) { return sum + topic.weight; }, 0);
      function averageOf(pick) {
        return topicSeries.reduce(function sumRecall(sum, topic) {
          return sum + pick(topic) * topic.weight;
        }, 0) / weightTotal;
      }
      const points = samples.map(function averagePoint(time, index) {
        return {
          time,
          recall: averageOf(function pick(topic) { return topic.points[index].recall; }),
          rawRecall: averageOf(function pick(topic) { return topic.points[index].rawRecall; })
        };
      });
      const examRecall = averageOf(function pick(topic) { return topic.examPoint.recall; });
      return {
        id: course.id,
        name: course.name,
        examDay: course.examDay,
        examTime,
        weight: course.weight,
        examRecall,
        points,
        topics: topicSeries
      };
    });
    const courseWeightTotal = courses.reduce(function sumWeight(sum, course) { return sum + course.weight; }, 0);
    const examReadinessPercent = courses.reduce(function sumReadiness(sum, course) {
      return sum + course.examRecall * course.weight;
    }, 0) / courseWeightTotal * 100;
    return { times: samples, endTime, recallKind: "pressure_adjusted_exam_recall", examReadinessPercent, courses };
  }

  function weeklyMinuteInterval(window) {
    return {
      day: window.day,
      startAbs: window.day * DAY_MINUTES + Math.ceil(window.start * 60 - 1e-7),
      endAbs: window.day * DAY_MINUTES + Math.floor(window.end * 60 + 1e-7)
    };
  }

  function mergeAbsoluteIntervals(intervals) {
    const sorted = intervals.slice().sort(function byStart(a, b) {
      return a.startAbs - b.startAbs || a.endAbs - b.endAbs;
    });
    const merged = [];
    sorted.forEach(function mergeOne(interval) {
      const last = merged[merged.length - 1];
      const crossesDayBoundary = last && Math.floor((last.endAbs - 1) / DAY_MINUTES) !== Math.floor(interval.startAbs / DAY_MINUTES);
      if (!last || interval.startAbs > last.endAbs || crossesDayBoundary) {
        merged.push({ startAbs: interval.startAbs, endAbs: interval.endAbs });
      } else if (interval.endAbs > last.endAbs) {
        last.endAbs = interval.endAbs;
      }
    });
    return merged;
  }

  function intervalSetFromStudent(student) {
    return mergeAbsoluteIntervals(student.freeWindows.map(weeklyMinuteInterval));
  }

  function intersectAbsoluteIntervals(a, b) {
    const output = [];
    let i = 0;
    let j = 0;
    while (i < a.length && j < b.length) {
      const start = Math.max(a[i].startAbs, b[j].startAbs);
      const end = Math.min(a[i].endAbs, b[j].endAbs);
      if (end > start) {
        output.push({ startAbs: start, endAbs: end, minutes: end - start });
      }
      if (a[i].endAbs < b[j].endAbs) {
        i += 1;
      } else {
        j += 1;
      }
    }
    return output;
  }

  function totalIntervalMinutes(intervals) {
    return intervals.reduce(function sumMinutes(sum, interval) { return sum + interval.minutes; }, 0);
  }

  function absoluteToWeekly(interval) {
    return {
      day: Math.floor(interval.startAbs / DAY_MINUTES),
      startMin: interval.startAbs % DAY_MINUTES,
      endMin: interval.endAbs % DAY_MINUTES === 0 && interval.endAbs > interval.startAbs ? DAY_MINUTES : interval.endAbs % DAY_MINUTES,
      startAbs: interval.startAbs,
      endAbs: interval.endAbs,
      minutes: interval.minutes,
      start: hourLabel(interval.startAbs % DAY_MINUTES),
      end: interval.endAbs % DAY_MINUTES === 0 && interval.endAbs > interval.startAbs ? "24:00" : hourLabel(interval.endAbs % DAY_MINUTES)
    };
  }

  function pairwisePodIntersections(students) {
    const sets = students.map(function mapStudent(student) { return intervalSetFromStudent(student); });
    const pairs = [];
    for (let i = 0; i < students.length; i += 1) {
      for (let j = i + 1; j < students.length; j += 1) {
        const overlap = intersectAbsoluteIntervals(sets[i], sets[j]);
        pairs.push({
          a: students[i].id,
          b: students[j].id,
          aName: students[i].name,
          bName: students[j].name,
          totalMinutes: totalIntervalMinutes(overlap),
          intervals: overlap.map(absoluteToWeekly)
        });
      }
    }
    return pairs;
  }

  function fullPodIntersection(students) {
    if (!students.length) {
      return { totalMinutes: 0, intervals: [] };
    }
    let current = intervalSetFromStudent(students[0]).map(function addMinutes(interval) {
      return { startAbs: interval.startAbs, endAbs: interval.endAbs, minutes: interval.endAbs - interval.startAbs };
    });
    for (let index = 1; index < students.length; index += 1) {
      current = intersectAbsoluteIntervals(current, intervalSetFromStudent(students[index]));
    }
    return { totalMinutes: totalIntervalMinutes(current), intervals: current.map(absoluteToWeekly) };
  }

  function overlapsMinutes(aStart, aEnd, bStart, bEnd) {
    return Math.max(0, Math.min(aEnd, bEnd) - Math.max(aStart, bStart));
  }

  function isBusyOverlap(busy, startAbs, endAbs) {
    return busy.some(function testBusy(interval) {
      return overlapsMinutes(interval.startAbs, interval.endAbs, startAbs, endAbs) > 0;
    });
  }

  // Minutes usable by whole sessions: fragments shorter than one session contribute nothing.
  function contiguousSessionMinutes(intervals, sessionMinutes) {
    return intervals.reduce(function sumUsable(sum, interval) {
      const minutes = interval.endAbs - interval.startAbs;
      return sum + Math.floor(minutes / sessionMinutes) * sessionMinutes;
    }, 0);
  }

  function createPlacementSearch(students, pairMap, sessionMinutes) {
    // Any feasible placement can be shifted left until each session starts at a pair-overlap
    // start or at the end of another session, so starts of the form anchor + k * session
    // (same day) are a complete candidate set. This makes the backtracking search exact.
    const anchors = [];
    pairMap.forEach(function collectAnchors(pair) {
      pair.intervals.forEach(function addAnchor(interval) {
        anchors.push(interval.startAbs);
      });
    });
    const uniqueAnchors = Array.from(new Set(anchors)).sort(function byValue(a, b) { return a - b; });
    const startCache = new Map();

    function startsForPair(pair) {
      const cacheKey = pair.a + "|" + pair.b;
      if (startCache.has(cacheKey)) {
        return startCache.get(cacheKey);
      }
      const starts = new Set();
      pair.intervals.forEach(function eachInterval(interval) {
        if (interval.endAbs - interval.startAbs < sessionMinutes) {
          return;
        }
        const dayStart = Math.floor(interval.startAbs / DAY_MINUTES) * DAY_MINUTES;
        uniqueAnchors.forEach(function eachAnchor(anchor) {
          if (anchor < dayStart || anchor + sessionMinutes > interval.endAbs) {
            return;
          }
          const skip = anchor < interval.startAbs ? Math.ceil((interval.startAbs - anchor) / sessionMinutes) : 0;
          for (let start = anchor + skip * sessionMinutes; start + sessionMinutes <= interval.endAbs; start += sessionMinutes) {
            starts.add(start);
          }
        });
      });
      const sorted = Array.from(starts).sort(function byValue(a, b) { return a - b; });
      startCache.set(cacheKey, sorted);
      return sorted;
    }

    function place(selection, budget) {
      const items = selection.map(function itemFor(candidate, index) {
        return { candidate, index, starts: startsForPair(pairMap.get(candidate.teacher.id + "|" + candidate.learner.id)) };
      }).sort(function mostConstrained(a, b) {
        return a.starts.length - b.starts.length ||
          b.candidate.lift - a.candidate.lift ||
          a.candidate.topic.localeCompare(b.candidate.topic) ||
          a.candidate.teacher.id.localeCompare(b.candidate.teacher.id) ||
          a.candidate.learner.id.localeCompare(b.candidate.learner.id);
      });
      const busy = new Map(students.map(function mapBusy(student) { return [student.id, []]; }));
      const placements = new Array(selection.length);

      function search(position) {
        if (position >= items.length) {
          return true;
        }
        const item = items[position];
        const teacherBusy = busy.get(item.candidate.teacher.id);
        const learnerBusy = busy.get(item.candidate.learner.id);
        for (let index = 0; index < item.starts.length; index += 1) {
          budget.nodes += 1;
          if (budget.nodes > budget.limit) {
            budget.exhausted = true;
            return false;
          }
          const start = item.starts[index];
          const end = start + sessionMinutes;
          if (isBusyOverlap(teacherBusy, start, end) || isBusyOverlap(learnerBusy, start, end)) {
            continue;
          }
          const allocation = { startAbs: start, endAbs: end };
          teacherBusy.push(allocation);
          learnerBusy.push(allocation);
          if (search(position + 1)) {
            placements[item.index] = allocation;
            return true;
          }
          learnerBusy.pop();
          teacherBusy.pop();
          if (budget.exhausted) {
            return false;
          }
        }
        return false;
      }

      return search(0) ? placements : null;
    }

    return { place, startsForPair };
  }

  function selectExactPeerTeaching(students, topics, pairMap, sessionMinutes, placementSearch) {
    const items = [];
    students.forEach(function eachLearner(learner) {
      topics.forEach(function eachTopic(topic) {
        // P1-6: never invent a rating. A learner who never rated this subject is not
        // scheduled for tutoring in it, and a teacher who never rated it cannot teach it.
        // Object.prototype.hasOwnProperty.call also keeps inherited names such as toString
        // from being mistaken for a real rating.
        if (!Object.prototype.hasOwnProperty.call(learner.confidence, topic)) {
          return;
        }
        const learnerConfidence = learner.confidence[topic];
        if (learnerConfidence > 2) {
          return;
        }
        const candidates = [];
        students.forEach(function eachTeacher(teacher) {
          if (teacher.id === learner.id) {
            return;
          }
          if (!Object.prototype.hasOwnProperty.call(teacher.confidence, topic)) {
            return;
          }
          const teacherConfidence = teacher.confidence[topic];
          if (teacherConfidence < 4) {
            return;
          }
          const pair = pairMap.get(teacher.id + "|" + learner.id);
          const pairCapacity = pair ? contiguousSessionMinutes(pair.intervals, sessionMinutes) : 0;
          if (pairCapacity < sessionMinutes) {
            return;
          }
          candidates.push({
            teacher,
            learner,
            topic,
            teacherConfidence,
            learnerConfidence,
            pairKey: [teacher.id, learner.id].sort().join("|"),
            pairCapacity,
            lift: (teacherConfidence - learnerConfidence) * sessionMinutes
          });
        });
        if (candidates.length) {
          candidates.sort(function byCandidate(a, b) {
            return b.lift - a.lift || a.teacher.id.localeCompare(b.teacher.id) || a.learner.id.localeCompare(b.learner.id) || a.topic.localeCompare(b.topic);
          });
          items.push({
            key: learner.id + "|" + topic,
            topic,
            learner,
            candidates,
            maxLift: candidates[0].lift
          });
        }
      });
    });
    items.sort(function byItem(a, b) {
      return b.maxLift - a.maxLift || a.key.localeCompare(b.key);
    });
    if (!items.length || items.length > 12) {
      return { selection: [], exact: false, reason: "outside_exact_search_size" };
    }
    const suffixLift = new Array(items.length + 1).fill(0);
    for (let index = items.length - 1; index >= 0; index -= 1) {
      suffixLift[index] = suffixLift[index + 1] + items[index].maxLift;
    }
    const freeMinutes = new Map(students.map(function mapFree(student) {
      return [student.id, contiguousSessionMinutes(intervalSetFromStudent(student), sessionMinutes)];
    }));
    const pairUsed = new Map();
    const studentUsed = new Map();
    const teachingLoad = new Map(students.map(function mapLoad(student) { return [student.id, 0]; }));
    let bestLift = -1;
    let bestSpread = Infinity;
    let bestSelection = null;
    let bestPlacements = null;
    let nodes = 0;
    const nodeLimit = 60000;
    const placementBudget = { nodes: 0, limit: 400000, exhausted: false };

    function currentSpread() {
      const values = students.map(function pickLoad(student) { return teachingLoad.get(student.id) || 0; });
      return Math.max.apply(null, values) - Math.min.apply(null, values);
    }

    function search(index, lift, selection) {
      nodes += 1;
      if (nodes > nodeLimit) {
        return;
      }
      if (lift + suffixLift[index] < bestLift - EPSILON) {
        return;
      }
      if (index === items.length) {
        const spread = currentSpread();
        if (lift > bestLift + EPSILON || (Math.abs(lift - bestLift) <= EPSILON && spread < bestSpread)) {
          // Summed capacity is only a relaxation: confirm real, non-overlapping session times.
          const placements = selection.length ? placementSearch.place(selection, placementBudget) : [];
          if (!placements) {
            return;
          }
          bestLift = lift;
          bestSpread = spread;
          bestSelection = selection.slice();
          bestPlacements = placements;
        }
        return;
      }
      const item = items[index];
      item.candidates.forEach(function tryCandidate(candidate) {
        const pairKey = candidate.pairKey;
        const teacherUsed = studentUsed.get(candidate.teacher.id) || 0;
        const learnerUsed = studentUsed.get(candidate.learner.id) || 0;
        const pairAlreadyUsed = pairUsed.get(pairKey) || 0;
        if (pairAlreadyUsed + sessionMinutes > candidate.pairCapacity + EPSILON) {
          return;
        }
        if (teacherUsed + sessionMinutes > (freeMinutes.get(candidate.teacher.id) || 0) + EPSILON) {
          return;
        }
        if (learnerUsed + sessionMinutes > (freeMinutes.get(candidate.learner.id) || 0) + EPSILON) {
          return;
        }
        pairUsed.set(pairKey, pairAlreadyUsed + sessionMinutes);
        studentUsed.set(candidate.teacher.id, teacherUsed + sessionMinutes);
        studentUsed.set(candidate.learner.id, learnerUsed + sessionMinutes);
        teachingLoad.set(candidate.teacher.id, (teachingLoad.get(candidate.teacher.id) || 0) + sessionMinutes);
        selection.push(candidate);
        search(index + 1, lift + candidate.lift, selection);
        selection.pop();
        teachingLoad.set(candidate.teacher.id, (teachingLoad.get(candidate.teacher.id) || 0) - sessionMinutes);
        studentUsed.set(candidate.learner.id, learnerUsed);
        studentUsed.set(candidate.teacher.id, teacherUsed);
        pairUsed.set(pairKey, pairAlreadyUsed);
      });
      search(index + 1, lift, selection);
    }

    search(0, 0, []);
    return {
      selection: bestSelection || [],
      placements: bestPlacements || [],
      exact: nodes <= nodeLimit && !placementBudget.exhausted && bestSelection !== null,
      nodes,
      placementNodes: placementBudget.nodes,
      objectiveLift: bestLift,
      tieBreakSpread: bestSpread
    };
  }

  function matchStudyPod(podInput, options) {
    const students = podInput && Array.isArray(podInput.students) ? podInput.students : [];
    if (students.length < 2 || students.length > 6) {
      throw new RangeError("study pod requires 2..6 students");
    }
    const sessionMinutes = options && options.sessionMinutes != null ? options.sessionMinutes : 30;
    if (!Number.isInteger(sessionMinutes) || sessionMinutes <= 0) {
      throw new RangeError("sessionMinutes must be a positive integer number of minutes");
    }
    const pairIntersections = pairwisePodIntersections(students);
    const fullIntersection = fullPodIntersection(students);
    const pairMap = new Map();
    pairIntersections.forEach(function mapPair(pair) {
      pairMap.set(pair.a + "|" + pair.b, pair);
      pairMap.set(pair.b + "|" + pair.a, pair);
    });
    const topics = Array.from(students.reduce(function collect(set, student) {
      Object.keys(student.confidence).forEach(function addTopic(topic) { set.add(topic); });
      return set;
    }, new Set())).sort();
    const busy = new Map(students.map(function mapBusy(student) { return [student.id, []]; }));
    const taught = new Set();
    const teachingMinutes = new Map(students.map(function mapMinutes(student) { return [student.id, 0]; }));
    const learningMinutes = new Map(students.map(function mapMinutes(student) { return [student.id, 0]; }));
    const matches = [];
    let matchingMethod = "balanced_greedy";

    function candidateList() {
      const list = [];
      students.forEach(function eachLearner(learner) {
        topics.forEach(function eachTopic(topic) {
          // P1-6: never invent a rating for a subject a learner never rated. Both the
          // learner and the teacher must have an explicit confidence entry for the topic.
          if (!Object.prototype.hasOwnProperty.call(learner.confidence, topic)) {
            return;
          }
          const learnerConfidence = learner.confidence[topic];
          const taughtKey = learner.id + "|" + topic;
          if (learnerConfidence > 2 || taught.has(taughtKey)) {
            return;
          }
          students.forEach(function eachTeacher(teacher) {
            if (teacher.id === learner.id) {
              return;
            }
            if (!Object.prototype.hasOwnProperty.call(teacher.confidence, topic)) {
              return;
            }
            const teacherConfidence = teacher.confidence[topic];
            if (teacherConfidence < 4) {
              return;
            }
            const pair = pairMap.get(teacher.id + "|" + learner.id);
            if (!pair || contiguousSessionMinutes(pair.intervals, sessionMinutes) < sessionMinutes) {
              return;
            }
            const lift = (teacherConfidence - learnerConfidence) * sessionMinutes;
            const loadPenalty = 1 + (teachingMinutes.get(teacher.id) || 0) / 90;
            const balanceBonus = 1 + Math.max(0, 60 - (learningMinutes.get(learner.id) || 0)) / 240;
            list.push({
              teacher,
              learner,
              topic,
              teacherConfidence,
              learnerConfidence,
              lift,
              score: lift / loadPenalty * balanceBonus
            });
          });
        });
      });
      return list.sort(function byScore(a, b) {
        return b.score - a.score || b.lift - a.lift || a.topic.localeCompare(b.topic) || a.teacher.id.localeCompare(b.teacher.id) || a.learner.id.localeCompare(b.learner.id);
      });
    }

    function allocateCandidate(candidate) {
      const pair = pairMap.get(candidate.teacher.id + "|" + candidate.learner.id);
      for (let index = 0; index < pair.intervals.length; index += 1) {
        const interval = pair.intervals[index];
        if (interval.minutes < sessionMinutes) {
          continue;
        }
        const teacherBusy = busy.get(candidate.teacher.id);
        const learnerBusy = busy.get(candidate.learner.id);
        for (let start = interval.startAbs; start + sessionMinutes <= interval.endAbs + EPSILON; start += 1) {
          const end = start + sessionMinutes;
          if (!isBusyOverlap(teacherBusy, start, end) && !isBusyOverlap(learnerBusy, start, end)) {
            return { startAbs: start, endAbs: end };
          }
        }
      }
      return null;
    }

    function commitCandidate(candidate, allocation) {
      busy.get(candidate.teacher.id).push({ startAbs: allocation.startAbs, endAbs: allocation.endAbs });
      busy.get(candidate.learner.id).push({ startAbs: allocation.startAbs, endAbs: allocation.endAbs });
      taught.add(candidate.learner.id + "|" + candidate.topic);
      teachingMinutes.set(candidate.teacher.id, teachingMinutes.get(candidate.teacher.id) + sessionMinutes);
      learningMinutes.set(candidate.learner.id, learningMinutes.get(candidate.learner.id) + sessionMinutes);
      const weekly = absoluteToWeekly({
        startAbs: allocation.startAbs,
        endAbs: allocation.endAbs,
        minutes: sessionMinutes
      });
      matches.push({
        teacherId: candidate.teacher.id,
        teacherName: candidate.teacher.name,
        learnerId: candidate.learner.id,
        learnerName: candidate.learner.name,
        topic: candidate.topic,
        teacherConfidence: candidate.teacherConfidence,
        learnerConfidence: candidate.learnerConfidence,
        minutes: sessionMinutes,
        // Named for what it actually computes: the confidence rating gap between teacher and
        // learner multiplied by scheduled minutes. It is not a measured learning gain.
        ratingGapMinutes: candidate.lift,
        day: weekly.day,
        startMin: weekly.startMin,
        endMin: weekly.endMin,
        start: weekly.start,
        end: weekly.end
      });
      return true;
    }

    function placeCandidate(candidate) {
      const allocation = allocateCandidate(candidate);
      if (!allocation) {
        return false;
      }
      return commitCandidate(candidate, allocation);
    }

    function clearPlacementState() {
      busy.forEach(function clearBusy(intervals) { intervals.length = 0; });
      taught.clear();
      teachingMinutes.forEach(function resetTeaching(value, key) { teachingMinutes.set(key, 0); });
      learningMinutes.forEach(function resetLearning(value, key) { learningMinutes.set(key, 0); });
      matches.length = 0;
    }

    let exactPlacementComplete = false;
    const placementSearch = createPlacementSearch(students, pairMap, sessionMinutes);
    const exactSelection = selectExactPeerTeaching(students, topics, pairMap, sessionMinutes, placementSearch);
    if (exactSelection.exact && exactSelection.selection.length) {
      const orderedSelection = exactSelection.selection.slice().sort(function byLift(a, b) {
        return b.lift - a.lift || a.topic.localeCompare(b.topic) || a.teacher.id.localeCompare(b.teacher.id) || a.learner.id.localeCompare(b.learner.id);
      });
      let placedCount = 0;
      orderedSelection.forEach(function placeExact(candidate) {
        if (placeCandidate(candidate)) {
          placedCount += 1;
        }
      });
      if (placedCount === orderedSelection.length) {
        exactPlacementComplete = true;
        matchingMethod = "exact_lift_branch_and_bound";
      } else {
        // Earliest-first placement blocked a later session; use the exact placement that the
        // selection search already proved feasible.
        clearPlacementState();
        exactSelection.selection.map(function pairPlacement(candidate, index) {
          return { candidate, allocation: exactSelection.placements[index] };
        }).sort(function byPlacementTime(a, b) {
          return a.allocation.startAbs - b.allocation.startAbs ||
            a.candidate.topic.localeCompare(b.candidate.topic) ||
            a.candidate.teacher.id.localeCompare(b.candidate.teacher.id) ||
            a.candidate.learner.id.localeCompare(b.candidate.learner.id);
        }).forEach(function commitPlacement(item) {
          commitCandidate(item.candidate, item.allocation);
        });
        exactPlacementComplete = true;
        matchingMethod = "exact_lift_branch_and_bound";
      }
    }

    for (let guard = 0; guard < 80 && !exactPlacementComplete; guard += 1) {
      const candidates = candidateList();
      let placed = false;
      for (let index = 0; index < candidates.length; index += 1) {
        if (!placeCandidate(candidates[index])) {
          continue;
        }
        placed = true;
        break;
      }
      if (!placed) {
        break;
      }
    }

    const loads = students.map(function loadFor(student) {
      return {
        studentId: student.id,
        name: student.name,
        teachingMinutes: teachingMinutes.get(student.id) || 0,
        learningMinutes: learningMinutes.get(student.id) || 0
      };
    });
    const teachValues = loads.map(function pickMinutes(load) { return load.teachingMinutes; });
    const maxTeach = Math.max.apply(null, teachValues);
    const minTeach = Math.min.apply(null, teachValues);
    return {
      sessionMinutes,
      matchingMethod,
      pairIntersections,
      fullIntersection,
      matches,
      teachingLoads: loads,
      totalRatingGapMinutes: round(matches.reduce(function sumLift(sum, match) { return sum + match.ratingGapMinutes; }, 0), 4),
      teachingLoadSpreadMinutes: maxTeach - minTeach,
      teachingBalanceIndex: round(jainFairness(teachValues), 6)
    };
  }

  function csvEscape(value) {
    if (typeof value === "number") {
      if (!Number.isFinite(value)) {
        return "";
      }
      return String(round(value, 6));
    }
    let text = value == null ? "" : String(value);
    const validNumericText = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(text);
    // Includes full-width = + - @ (U+FF1D, U+FF0B, U+FF0D, U+FF20), which some spreadsheets
    // normalize to their ASCII formula prefixes.
    if (!validNumericText && /^\s*[=+\-@\t\r\n\uFF1D\uFF0B\uFF0D\uFF20]/.test(text)) {
      text = "'" + text;
    }
    if (/[",\r\n]/.test(text)) {
      text = '"' + text.replace(/"/g, '""') + '"';
    }
    return text;
  }

  function exportScheduleCSV(scheduleResult) {
    const rows = [[
      "day",
      "date",
      "start",
      "end",
      "course",
      "topic",
      "minutes",
      "difficulty",
      "recall_before",
      "stability_before",
      "stability_after"
    ]];
    scheduleResult.blocks.forEach(function eachBlock(block) {
      rows.push([
        block.day,
        dateForPlanDay(scheduleResult.workspace.meta.startDate, block.day),
        block.start,
        block.end,
        block.courseName,
        block.topicName,
        block.minutes,
        block.difficulty,
        round(block.retrievabilityBefore, 6),
        round(block.stabilityBefore, 6),
        round(block.stabilityAfter, 6)
      ]);
    });
    return rows.map(function rowToCSV(row) {
      return row.map(csvEscape).join(",");
    }).join("\r\n") + "\r\n";
  }

  function parseISODate(dateString) {
    const year = Number(dateString.slice(0, 4));
    const month = Number(dateString.slice(5, 7));
    const day = Number(dateString.slice(8, 10));
    return utcMillis(year, month - 1, day);
  }

  function dateForPlanDay(startDate, dayOffset) {
    const date = new Date(parseISODate(startDate) + dayOffset * DAY_MINUTES * 60000);
    return pad4(date.getUTCFullYear()) + "-" + pad2(date.getUTCMonth() + 1) + "-" + pad2(date.getUTCDate());
  }

  function formatLocalDateTime(date, minutes) {
    // Round to whole milliseconds so a fractional minute such as 09:00:31 never lands at :30.999.
    const shifted = new Date(Math.round(date.getTime() + minutes * 60000));
    return pad4(shifted.getUTCFullYear()) + pad2(shifted.getUTCMonth() + 1) + pad2(shifted.getUTCDate()) +
      "T" + pad2(shifted.getUTCHours()) + pad2(shifted.getUTCMinutes()) + pad2(shifted.getUTCSeconds());
  }

  // Fast deterministic 64-bit string hash (two mixed 32-bit lanes), rendered as 16 hex digits.
  function stableHash(text) {
    let h1 = 0xDEADBEEF;
    let h2 = 0x41C6CE57;
    const source = String(text);
    for (let index = 0; index < source.length; index += 1) {
      const code = source.charCodeAt(index);
      h1 = Math.imul(h1 ^ code, 2654435761);
      h2 = Math.imul(h2 ^ code, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (h2 >>> 0).toString(16).padStart(8, "0") + (h1 >>> 0).toString(16).padStart(8, "0");
  }

  function escapeICSText(value) {
    return String(value)
      .replace(/\\/g, "\\\\")
      .replace(/;/g, "\\;")
      .replace(/,/g, "\\,")
      .replace(/\r\n|\r|\n/g, "\\n");
  }

  function utf8ByteLengthText(text) {
    let total = 0;
    for (const char of String(text)) {
      const codePoint = char.codePointAt(0);
      if (codePoint <= 0x7F) {
        total += 1;
      } else if (codePoint <= 0x7FF) {
        total += 2;
      } else if (codePoint <= 0xFFFF) {
        total += 3;
      } else {
        total += 4;
      }
    }
    return total;
  }

  function foldICSLine(line) {
    const encoded = String(line);
    if (utf8ByteLengthText(encoded) <= 75) {
      return encoded;
    }
    const chunks = [];
    let current = "";
    let currentBytes = 0;
    let limit = 75;
    for (const char of encoded) {
      const charBytes = utf8ByteLengthText(char);
      if (currentBytes > 0 && currentBytes + charBytes > limit) {
        chunks.push(current);
        current = "";
        currentBytes = 0;
        limit = 74;
      }
      current += char;
      currentBytes += charBytes;
    }
    if (current) {
      chunks.push(current);
    }
    return chunks.map(function prefixContinuation(chunk, index) {
      return (index === 0 ? "" : " ") + chunk;
    }).join("\r\n");
  }

  function exportScheduleICS(scheduleResult, options) {
    const workspace = scheduleResult.workspace;
    const safeStartDate = validDateString(workspace.meta.startDate) ? workspace.meta.startDate : "1970-01-01";
    const startMillis = parseISODate(safeStartDate);
    const useUTC = Boolean(options && options.utc);
    const utcOffsetForDate = options && typeof options.utcOffsetForDate === "function" ? options.utcOffsetForDate : null;
    // No METHOD property: METHOD:PUBLISH is an iTIP (RFC 5546) method that requires ORGANIZER.
    const lines = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//ExamBridge//Study Planner//EN",
      "CALSCALE:GREGORIAN"
    ];
    const stampBase = new Date(startMillis);
    const stamp = formatLocalDateTime(stampBase, 0) + "Z";
    const localOffsetMinutes = finiteNumber(workspace.meta.utcOffsetMinutes) ? workspace.meta.utcOffsetMinutes : 0;
    const planHash = stableHash(canonicalJSONStringify(workspace) + "|" + String(scheduleResult.strategy || ""));

    function offsetForTimestamp(day, minute) {
      if (!useUTC) {
        return 0;
      }
      if (utcOffsetForDate) {
        // Resolve the offset against the event's own local wall-clock date so plans that
        // span a DST transition shift each event by the offset in force on that date.
        const wallClock = new Date(startMillis + day * DAY_MINUTES * 60000 + minute * 60000);
        const resolved = utcOffsetForDate(
          wallClock.getUTCFullYear(),
          wallClock.getUTCMonth() + 1,
          wallClock.getUTCDate(),
          wallClock.getUTCHours(),
          wallClock.getUTCMinutes()
        );
        return finiteNumber(resolved) ? resolved : localOffsetMinutes;
      }
      return localOffsetMinutes;
    }

    function timestamp(day, minute) {
      const base = new Date(startMillis + day * DAY_MINUTES * 60000);
      const value = formatLocalDateTime(base, minute - offsetForTimestamp(day, minute));
      return useUTC ? value + "Z" : value;
    }

    function uid(parts) {
      return "UID:exambridge-" + planHash + "-" + stableHash(planHash + "|" + parts.join("|")) + "@exambridge.local";
    }

    scheduleResult.blocks.forEach(function eachBlock(block) {
      lines.push("BEGIN:VEVENT");
      lines.push(uid(["block", block.courseId, block.topicId, block.day, block.startMin, block.endMin]));
      lines.push("DTSTAMP:" + stamp);
      lines.push("DTSTART:" + timestamp(block.day, block.startMin));
      lines.push("DTEND:" + timestamp(block.day, block.endMin));
      lines.push(foldICSLine("SUMMARY:ExamBridge " + escapeICSText(block.courseName) + ": " + escapeICSText(block.topicName)));
      lines.push(foldICSLine("DESCRIPTION:" + escapeICSText("Focused review block. Difficulty " + block.difficulty + ". Stability " + round(block.stabilityAfter, 2) + " days.")));
      if (options && options.studyReminders === true && !block.done) {
        const prompt = block.courseName + " in 10 min. Explain " + block.topicName +
          " from memory, then check your notes. " + block.minutes + " min review.";
        lines.push("BEGIN:VALARM", "ACTION:DISPLAY", "TRIGGER:-PT10M");
        lines.push(foldICSLine("DESCRIPTION:" + escapeICSText(prompt)));
        lines.push("END:VALARM");
      }
      lines.push("END:VEVENT");
    });
    if (!scheduleResult.blocks.length) {
      // A calendar needs at least one component, so a plan with no study blocks still exports
      // each exam start as a marker event.
      workspace.courses.forEach(function eachExam(course) {
        // Exact seconds, so an exam at 09:00:31 exports as 090031 rather than 090100.
        const examSecond = Math.round(course.examHour * 3600);
        const examMinute = examSecond / 60;
        lines.push("BEGIN:VEVENT");
        lines.push(uid(["exam", course.id, course.examDay, examSecond]));
        lines.push("DTSTAMP:" + stamp);
        lines.push("DTSTART:" + timestamp(course.examDay, examMinute));
        lines.push("DTEND:" + timestamp(course.examDay, examMinute + 1));
        lines.push(foldICSLine("SUMMARY:Exam: " + escapeICSText(course.name)));
        lines.push(foldICSLine("DESCRIPTION:" + escapeICSText("Exam start. ExamBridge found no study blocks that fit before this exam; add availability or raise the daily cap.")));
        lines.push("END:VEVENT");
      });
    }
    lines.push("END:VCALENDAR");
    return lines.join("\r\n") + "\r\n";
  }

  function markdownEscape(value) {
    return String(value)
      .replace(/\\/g, "\\\\")
      .replace(/`/g, "\\`")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/\|/g, "\\|")
      .replace(/\[/g, "\\[")
      .replace(/\]/g, "\\]")
      .replace(/\r\n|\r|\n/g, " ");
  }

  function exportMarkdownBrief(scheduleResult, podResult) {
    const workspace = scheduleResult.workspace;
    const lines = [];
    lines.push("# ExamBridge Study Brief");
    lines.push("");
    lines.push("Plan: " + markdownEscape(workspace.meta.name || "Finals week") + "  ");
    const strategyLabelText = strategyLabel(scheduleResult.strategy, workspace.settings);
    lines.push("Strategy: " + strategyLabelText + "  ");
    lines.push("Start date: " + workspace.meta.startDate);
    lines.push("");
    lines.push("## Readiness summary");
    lines.push("");
    lines.push("| Metric | Value |");
    lines.push("| --- | ---: |");
    lines.push("| Predicted exam-day recall | " + round(scheduleResult.metrics.examRecallPercent, 1) + "% |");
    lines.push("| Weakest topic recall | " + round(scheduleResult.metrics.worstTopicRecallPercent, 1) + "% |");
    lines.push("| Daily balance | " + round(scheduleResult.metrics.jainFairness * 100, 0) + "%, peak " + scheduleResult.metrics.peakDailyMinutes + " min |");
    lines.push("| Sleep protected | " + round(scheduleResult.metrics.sleepGuardHours, 2) + " h" + (scheduleResult.metrics.latestBlockEnd ? ", study ends by " + scheduleResult.metrics.latestBlockEnd : "") + " |");
    lines.push("| Total focused study | " + scheduleResult.metrics.totalMinutes + " min |");
    lines.push("");
    lines.push("## Course forecast");
    lines.push("");
    lines.push("| Course | Exam day | Recall | Target |");
    lines.push("| --- | ---: | ---: | ---: |");
    scheduleResult.courseOutcomes.forEach(function eachCourse(course) {
      lines.push("| " + markdownEscape(course.name) + " | Day " + course.examDay + " | " + round(course.recallPercent, 1) + "% | " + round(course.targetRecall * 100, 0) + "% |");
    });
    lines.push("");
    lines.push("## Scheduled blocks");
    lines.push("");
    lines.push("| Date | Day | Time | Course | Topic |");
    lines.push("| --- | ---: | --- | --- | --- |");
    scheduleResult.blocks.forEach(function eachBlock(block) {
      lines.push("| " + dateForPlanDay(workspace.meta.startDate, block.day) + " | " + block.day + " | " + block.start + "-" + block.end + " | " + markdownEscape(block.courseName) + " | " + markdownEscape(block.topicName) + " |");
    });
    if (podResult && podResult.matches && podResult.matches.length) {
      lines.push("");
      lines.push("## Peer teaching plan");
      lines.push("");
      lines.push("These pairings are independent peer-study suggestions, not reserved blocks in the solo schedule. Confirm times with your partner before relying on them.");
      lines.push("");
      lines.push("| Day | Time | Teacher | Learner | Topic |");
      lines.push("| --- | --- | --- | --- | --- |");
      podResult.matches.forEach(function eachMatch(match) {
        lines.push("| " + match.day + " | " + match.start + "-" + match.end + " | " + markdownEscape(match.teacherName) + " | " + markdownEscape(match.learnerName) + " | " + markdownEscape(match.topic) + " |");
      });
    }
    lines.push("");
    lines.push("Generated offline by ExamBridge.");
    return lines.join("\n") + "\n";
  }

  function parseClockText(value) {
    const match = /^(\d{1,2}):(\d{2})$/.exec(value);
    if (!match) {
      return NaN;
    }
    const hours = Number(match[1]);
    const minutes = Number(match[2]);
    if (minutes > 59 || hours > 24 || (hours === 24 && minutes !== 0)) {
      return NaN;
    }
    return hours + minutes / 60;
  }

  // Pod free-window days run Monday (0) to Sunday (6).
  const POD_DAY_NAMES = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];

  function podDayFromName(text) {
    const lower = String(text).toLowerCase();
    const index = POD_DAY_NAMES.findIndex(function matches(name) {
      return lower.length >= 3 && name.startsWith(lower);
    });
    return index < 0 ? null : index;
  }

  // Parses the study-pod free-window text ("1 16:15-18:00; 3 09:00-11:30"). Every malformed
  // segment is reported instead of silently dropped, so a half-typed edit can never be saved.
  function parsePodWindowsText(text) {
    const windows = [];
    const errors = [];
    const parts = String(text == null ? "" : text).split(";");
    parts.forEach(function parsePart(part, index) {
      const trimmed = part.trim();
      if (!trimmed) {
        if (parts.length > 1 && index === parts.length - 1) {
          return;
        }
        errors.push("Free window " + (index + 1) + " is empty");
        return;
      }
      const match = /^(\d|[A-Za-z]{3,9})\s+(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})$/.exec(trimmed);
      if (!match) {
        errors.push("Free window \"" + trimmed.slice(0, 40) + "\" must look like Tue 16:15-18:00");
        return;
      }
      const day = /^\d$/.test(match[1]) ? Number(match[1]) : podDayFromName(match[1]);
      if (day == null) {
        errors.push("Free window \"" + trimmed.slice(0, 40) + "\" needs a day such as Mon or a number from 0 to 6");
        return;
      }
      const start = parseClockText(match[2]);
      const end = parseClockText(match[3]);
      if (day > 6) {
        errors.push("Free window \"" + trimmed + "\" needs a day from 0 to 6");
        return;
      }
      if (!finiteNumber(start) || !finiteNumber(end) || end <= start) {
        errors.push("Free window \"" + trimmed + "\" needs valid times with start before end");
        return;
      }
      windows.push({ day, start, end });
    });
    if (!windows.length && !errors.length) {
      errors.push("Add at least one free window");
    }
    return { windows, errors, valid: errors.length === 0 };
  }

  // Decides what to load at boot from a raw localStorage string. A stored workspace that fails
  // current validation (for example a legacy stability of 0.01) is never erased at boot: the
  // caller runs the default preset in memory, shows the warning, and keeps the key untouched
  // until a deliberate valid edit or an explicit Reset.
  function resolveStoredState(raw) {
    if (raw == null) {
      return { status: "empty", stored: null, workspace: null, preserveStorage: false, warning: "" };
    }
    let stored;
    try {
      stored = JSON.parse(raw);
    } catch (error) {
      stored = null;
    }
    if (!isPlainObject(stored)) {
      return {
        status: "corrupt",
        stored: null,
        workspace: null,
        preserveStorage: true,
        warning: "Your saved plan could not be read, so a sample plan is shown. Your saved data is kept until you edit or reset."
      };
    }
    const validation = validateWorkspace(stored.workspace);
    if (!validation.valid) {
      return {
        status: "invalid",
        stored,
        workspace: null,
        errors: validation.errors,
        preserveStorage: true,
        warning: "Your saved plan does not pass this version's checks (" + validation.errors[0] + "), so a sample plan is shown. Your saved data is kept until you edit or reset."
      };
    }
    return { status: "valid", stored, workspace: validation.workspace, preserveStorage: false, warning: "" };
  }

  // What-If Exam Shock simulator (v13). Each shock is a pure, deterministic transform of a
  // normalized workspace, and the simulator re-runs the real optimizer on the shocked copy so
  // every before vs after delta comes from the same math the planner itself uses. A shock that
  // cannot apply (no open day left, no exam that can move earlier, cap already at its floor,
  // sleep already at its ceiling) reports ok: false with a reason instead of throwing, so the
  // interface can explain it and the saved workspace is never put at risk.
  const SHOCK_DEFS = Object.freeze([
    { id: "sick_day", label: "Sick day (lose next open study day)" },
    { id: "exam_earlier", label: "Exam moved 1 day earlier (hardest upcoming course)" },
    { id: "cut_cap", label: "Cut daily study cap by 60 min" },
    { id: "protect_sleep", label: "Protect more sleep (raise sleep guard 1h, up to 10h)" }
  ]);

  // Absolute-minute interval for one exam sitting on a given plan day. Overnight sittings
  // extend past midnight, so the end can exceed (day + 1) * DAY_MINUTES; both exam-move paths
  // share this exact computation so a late sitting is never split across two days differently.
  function examSittingInterval(course, day) {
    const duration = course.examDurationMinutes || DEFAULTS.examDurationMinutes;
    const start = day * DAY_MINUTES + Math.floor(course.examHour * 60 + EPSILON);
    const end = day * DAY_MINUTES + Math.ceil(course.examHour * 60 + duration - EPSILON);
    return { start, end };
  }

  // Absolute-minute interval for one finished (completed) study block.
  function completedBlockInterval(entry) {
    const start = entry.day * DAY_MINUTES + entry.startMin;
    return { start, end: start + entry.minutes };
  }

  function intervalsOverlap(a, b) {
    return a.start < b.end - EPSILON && b.start < a.end - EPSILON;
  }

  // Shared strict interval-collision guard for BOTH exam-move paths (What-If Exam Shock
  // "exam_earlier" and Stress-Test "quiz_compression"). Returns a list of plain-language
  // conflict descriptions; an empty list means the move is feasible. The guard covers:
  //   1. every completed block in ANY course whose interval overlaps the moved sitting
  //      (finished work is never discarded or overlapped to make a scenario fit),
  //   2. every completed block in the moving course that would end after the moved exam
  //      (stranded finished work fails strict re-import),
  //   3. every other exam sitting, including overnight sittings that spill past midnight.
  // Candidates are filtered by this guard BEFORE ranking, so a conflicting move is rejected
  // and the next feasible exam is tried instead.
  function examMoveConflicts(workspace, course, newDay) {
    const conflicts = [];
    const moved = examSittingInterval(course, newDay);
    const movedExamTimeDays = newDay + course.examHour / 24;
    const progress = workspace.progress || emptyProgress();
    progress.completed.forEach(function checkCompleted(entry) {
      if (intervalsOverlap(moved, completedBlockInterval(entry))) {
        conflicts.push("overlaps a finished block on day " + entry.day + " at " + hourLabel(entry.startMin));
        return;
      }
      if (entry.courseId === course.id) {
        const blockEndDays = (entry.day * DAY_MINUTES + entry.startMin + entry.minutes) / DAY_MINUTES;
        if (blockEndDays > movedExamTimeDays + EPSILON) {
          conflicts.push("strands a finished " + course.name + " block on day " + entry.day + " after the moved exam");
        }
      }
    });
    workspace.courses.forEach(function checkOtherExam(other) {
      if (other.id === course.id) {
        return;
      }
      if (intervalsOverlap(moved, examSittingInterval(other, other.examDay))) {
        conflicts.push("overlaps the " + other.name + " exam on day " + other.examDay);
      }
    });
    return conflicts;
  }

  // Every transform ends here: mutate a deep copy, then re-validate. A transform that would
  // produce an invalid workspace reports ok: false with the validation error instead of throwing.
  // Like the student's own live plan, this validation is not strict about finished blocks: a
  // block the student really finished must survive a what-if, exactly as it survives a later
  // edit to sleep or free hours.
  function finishShock(workspace, mutate) {
    const next = JSON.parse(JSON.stringify(workspace));
    mutate(next);
    const validation = validateWorkspace(next);
    if (!validation.valid) {
      return { ok: false, error: validation.errors[0] || "this shock would make the workspace invalid" };
    }
    return { ok: true, workspace: validation.workspace };
  }

  // A day only counts as a schedulable study day when at least one free window holds a
  // block-sized piece that ends at or before the latest exam start. A window that opens only
  // after the final exam has passed can never hold useful review, so it must not be treated
  // as an open day that a sick day or crunch can "lose". All math is in absolute minutes so
  // within-day window offsets and cross-day exam timestamps compare correctly.
  function hasLegalPreExamSlot(workspace, day, freeWindows) {
    const blockMinutes = workspace.settings.blockMinutes;
    const latestExamStartAbs = workspace.courses.reduce(function latest(maximum, course) {
      return Math.max(maximum, course.examDay * DAY_MINUTES + Math.floor(course.examHour * 60 + EPSILON));
    }, 0);
    const dayStartAbs = day * DAY_MINUTES;
    const windows = freeWindows.get(day) || [];
    return windows.some(function fitsPreExam(window) {
      const windowStartAbs = dayStartAbs + window.startMin;
      const windowEndAbs = dayStartAbs + window.endMin;
      const latestUsefulStartAbs = Math.min(windowEndAbs - blockMinutes, latestExamStartAbs - blockMinutes);
      return latestUsefulStartAbs >= windowStartAbs;
    });
  }

  function shockSickDay(workspace) {
    const progress = workspace.progress || emptyProgress();
    const skipped = new Set(progress.skippedDays);
    const finishedDays = new Set(progress.completed.map(function dayOf(entry) { return entry.day; }));
    const availability = availabilityByDay(workspace);
    const blockMinutes = workspace.settings.blockMinutes;
    // Only days with at least one genuinely free window (after blocked commitments, exams,
    // and the sleep guard) that can fit a whole block BEFORE the latest exam are feasible
    // sick-day targets. A day whose only availability is fully blocked by a commitment, or
    // whose only free time sits after the final exam, has zero impact and is skipped.
    const freeWindows = freeMinuteWindowsByDay(workspace);
    let target = -1;
    for (let day = progress.replanFromDay; day <= 21; day += 1) {
      const entry = availability.get(day);
      if (!entry || skipped.has(day) || finishedDays.has(day)) {
        continue;
      }
      if (Math.min(workspace.settings.maxDailyStudyMinutes, entry.maxMinutes) < blockMinutes) {
        continue;
      }
      if (!hasLegalPreExamSlot(workspace, day, freeWindows)) {
        continue;
      }
      target = day;
      break;
    }
    if (target < 0) {
      return { ok: false, error: "no open study day is left to lose" };
    }
    const result = finishShock(workspace, function skipDay(next) {
      const nextProgress = next.progress || emptyProgress();
      nextProgress.skippedDays.push(target);
      nextProgress.skippedDays.sort(function byDay(a, b) { return a - b; });
      next.progress = nextProgress;
    });
    if (result.ok) {
      result.day = target;
    }
    return result;
  }

  function shockExamEarlier(workspace) {
    const replanFromDay = workspace.progress ? workspace.progress.replanFromDay : 0;
    // Filter by the shared strict interval guard BEFORE ranking: an exam on the first plan
    // day or already in the past cannot move earlier, and a move that would overlap any
    // finished block (in any course) or any other exam sitting is rejected so the next
    // feasible exam is tried instead.
    const candidates = workspace.courses.filter(function upcoming(course) {
      if (course.examDay <= Math.max(1, replanFromDay)) {
        return false;
      }
      return examMoveConflicts(workspace, course, course.examDay - 1).length === 0;
    });
    if (!candidates.length) {
      return { ok: false, error: "no upcoming exam can move one day earlier without overlapping finished work or another exam" };
    }
    function meanDifficulty(course) {
      const total = course.topics.reduce(function sumDifficulty(sum, topic) { return sum + topic.difficulty; }, 0);
      return total / course.topics.length;
    }
    // Hardest upcoming course: highest mean topic difficulty, then the soonest exam, then id.
    const hardest = candidates.slice().sort(function byHardship(a, b) {
      return meanDifficulty(b) - meanDifficulty(a) || a.examDay - b.examDay || a.id.localeCompare(b.id);
    })[0];
    const result = finishShock(workspace, function moveExam(next) {
      next.courses.forEach(function eachCourse(course) {
        if (course.id === hardest.id) {
          course.examDay -= 1;
        }
      });
    });
    if (result.ok) {
      // Guarantee the moved workspace remains strictly re-importable: every finished block
      // must still fit the schedule under the strict importer, never discarded to fit.
      const strict = validateWorkspace(result.workspace, { strictProgress: true });
      if (!strict.valid) {
        return { ok: false, error: "moving " + hardest.name + " one day earlier would strand finished work: " + strict.errors[0] };
      }
      result.courseId = hardest.id;
      result.courseName = hardest.name;
    }
    return result;
  }

  function shockCutCap(workspace) {
    const current = workspace.settings.maxDailyStudyMinutes;
    const reduced = Math.max(30, current - 60);
    if (reduced >= current) {
      return { ok: false, error: "the daily study cap is already at its 30 minute floor" };
    }
    return finishShock(workspace, function cutCap(next) {
      next.settings.maxDailyStudyMinutes = reduced;
    });
  }

  function shockProtectSleep(workspace) {
    const current = workspace.settings.sleepGuardHours;
    const protectedHours = Math.min(10, current + 1);
    if (protectedHours <= current) {
      return { ok: false, error: "the sleep guard is already at its 10 hour ceiling" };
    }
    const result = finishShock(workspace, function protectSleep(next) {
      next.settings.sleepGuardHours = protectedHours;
    });
    if (result.ok) {
      // Report the actual computed sleep hours so the UI can display the real value
      // instead of a static label that may not match the workspace's current guard.
      result.protectedHours = protectedHours;
      result.previousHours = current;
    }
    return result;
  }

  const SHOCK_TRANSFORMS = {
    sick_day: shockSickDay,
    exam_earlier: shockExamEarlier,
    cut_cap: shockCutCap,
    protect_sleep: shockProtectSleep
  };

  // Applies each requested shock in order, keeping the shocks that apply and reporting the ones
  // that do not. The returned workspace is always a valid normalized workspace.
  function applyShocks(inputWorkspace, shockIds) {
    let workspace = normalizeWorkspace(inputWorkspace);
    const ids = Array.isArray(shockIds) ? shockIds : [];
    const applied = [];
    ids.forEach(function eachShock(id) {
      const transform = SHOCK_TRANSFORMS[id];
      if (!transform) {
        applied.push({ id: String(id), ok: false, error: "unknown shock" });
        return;
      }
      const result = transform(workspace);
      if (!result.ok) {
        applied.push({ id, ok: false, error: result.error });
        return;
      }
      workspace = result.workspace;
      const entry = { id, ok: true };
      if (result.day != null) {
        entry.day = result.day;
      }
      if (result.courseId != null) {
        entry.courseId = result.courseId;
        entry.courseName = result.courseName;
      }
      if (result.protectedHours != null) {
        entry.protectedHours = result.protectedHours;
        entry.previousHours = result.previousHours;
      }
      applied.push(entry);
    });
    return { workspace, applied };
  }

  function shockPlanSummary(scheduleResult) {
    const belowTarget = scheduleResult.courseOutcomes.filter(function below(course) {
      return course.recall < course.targetRecall - EPSILON;
    }).map(function nameOf(course) { return course.name; });
    return {
      worstTopicRecallPercent: round(scheduleResult.metrics.worstTopicRecallPercent, 1),
      examRecallPercent: round(scheduleResult.metrics.examRecallPercent, 1),
      totalMinutes: scheduleResult.metrics.totalMinutes,
      totalBlocks: scheduleResult.metrics.totalBlocks,
      coursesBelowTarget: belowTarget
    };
  }

  // A block that no longer fits its original time may still be rescheduled.
  // Count those blocks against the new deadline, separately from net study minutes.
  function deadlinePreview(before, after, applied) {
    const move = applied.find(function moved(entry) { return entry.ok && entry.id === "exam_earlier"; });
    if (!move) {
      return null;
    }
    function sameCourse(course) { return course.id === move.courseId; }
    const original = before.courseOutcomes.find(sameCourse);
    const revised = after.courseOutcomes.find(sameCourse);
    function pending(block) { return block.courseId === move.courseId && !block.done; }
    const displaced = before.blocks.filter(function tooLate(block) {
      return pending(block) && block.day + block.endMin / DAY_MINUTES > revised.examTime + EPSILON;
    });
    return {
      courseName: revised.name,
      fromDay: original.examDay,
      toDay: revised.examDay,
      displacedBlocks: displaced.length,
      beforeRecall: original.recallPercent,
      afterRecall: revised.recallPercent,
      nextReview: after.blocks.find(pending) || null
    };
  }

  // Runs the real deterministic optimizer on the current workspace and on the shocked copy, so
  // every delta is exact optimizer output rather than an estimate. Recall percentages carry one
  // decimal, the same precision the metric cards show.
  function simulateShock(inputWorkspace, shockIds, strategy) {
    const workspace = normalizeWorkspace(inputWorkspace);
    const chosenStrategy = strategy || "spaced_optimal";
    if (!["spaced_optimal", "cram_last_minute", "equal_time"].includes(chosenStrategy)) {
      throw new RangeError("strategy must be spaced_optimal, cram_last_minute, or equal_time");
    }
    const before = scheduleWorkspace(workspace, chosenStrategy);
    const shocked = applyShocks(workspace, shockIds);
    const after = scheduleWorkspace(shocked.workspace, chosenStrategy);
    const beforeSummary = shockPlanSummary(before);
    const afterSummary = shockPlanSummary(after);
    const newlyBelow = afterSummary.coursesBelowTarget.filter(function isNew(name) {
      return !beforeSummary.coursesBelowTarget.includes(name);
    });
    return {
      strategy: chosenStrategy,
      applied: shocked.applied,
      workspace: shocked.workspace,
      deadline: deadlinePreview(before, after, shocked.applied),
      before: beforeSummary,
      after: afterSummary,
      deltas: {
        worstTopicRecallPercent: round(afterSummary.worstTopicRecallPercent - beforeSummary.worstTopicRecallPercent, 1),
        examRecallPercent: round(afterSummary.examRecallPercent - beforeSummary.examRecallPercent, 1),
        totalMinutes: afterSummary.totalMinutes - beforeSummary.totalMinutes,
        totalBlocks: afterSummary.totalBlocks - beforeSummary.totalBlocks,
        newlyBelowTarget: newlyBelow
      }
    };
  }

  // Stress-Test Comparator (v22). Three realistic disruptions run side by side against the
  // current plan. Like the shocks above, each one is a pure transform of a normalized
  // workspace followed by a full run of the real optimizer, so no number is estimated.
  const STRESS_SCENARIOS = Object.freeze([
    { id: "flu_outage", label: "2-Day Flu Outage" },
    { id: "club_crunch", label: "Busy Club / Lab Crunch" },
    { id: "quiz_compression", label: "Surprise Quiz Compression" }
  ]);
  const STRESS_CRUNCH_DAYS = 4;
  const STRESS_CRUNCH_CUT = 0.35;
  const STRESS_QUIZ_DAYS = 2;

  // Days that can still hold new study: not past, not a day off, no finished block yet, a cap
  // that fits a block, and at least one genuinely free block-sized window that ends before
  // the latest exam (a post-exam window is never a schedulable study day).
  function openStudyDays(workspace) {
    const progress = workspace.progress || emptyProgress();
    const finishedDays = new Set(progress.completed.map(function dayOf(entry) { return entry.day; }));
    const freeWindows = freeMinuteWindowsByDay(workspace);
    return workspace.availability.filter(function isOpen(entry) {
      return entry.day >= progress.replanFromDay && entry.day <= maxExamDay(workspace) &&
        !progress.skippedDays.includes(entry.day) && !finishedDays.has(entry.day) &&
        Math.min(workspace.settings.maxDailyStudyMinutes, entry.maxMinutes) >= workspace.settings.blockMinutes &&
        hasLegalPreExamSlot(workspace, entry.day, freeWindows);
    }).map(function dayOf(entry) { return entry.day; }).sort(function byDay(a, b) { return a - b; });
  }

  // 0 is Sunday, the same numbering Date uses, always read in UTC from the plan's own dates.
  function planWeekday(workspace, day) {
    return new Date(parseISODate(workspace.meta.startDate) + day * DAY_MINUTES * 60000).getUTCDay();
  }

  // Two open days in a row become zero-study days. Wednesday with Thursday is preferred, then
  // Tuesday with Wednesday, then a pair without an exam on it, then the earliest pair.
  function stressFluOutage(workspace) {
    const open = openStudyDays(workspace);
    const examDays = new Set(workspace.courses.map(function dayOf(course) { return course.examDay; }));
    const pairs = open.filter(function hasNext(day) { return open.includes(day + 1); }).map(function rank(day) {
      const weekday = planWeekday(workspace, day);
      return {
        day,
        midweek: weekday === 3 ? 0 : (weekday === 2 ? 1 : 2),
        exam: examDays.has(day) || examDays.has(day + 1) ? 1 : 0
      };
    }).sort(function byPreference(a, b) {
      return a.midweek - b.midweek || a.exam - b.exam || a.day - b.day;
    });
    if (!pairs.length) {
      return { ok: false, error: "no two open study days in a row are left" };
    }
    const days = [pairs[0].day, pairs[0].day + 1];
    const result = finishShock(workspace, function skipDays(next) {
      const progress = next.progress || emptyProgress();
      progress.skippedDays = progress.skippedDays.concat(days).sort(function byDay(a, b) { return a - b; });
      next.progress = progress;
    });
    return result.ok ? Object.assign(result, { days }) : result;
  }

  // Four calendar days, starting on the next open study day, each keep 65% of their own
  // effective daily cap. Whole blocks still have to fit, so scheduled time can fall further.
  function stressClubCrunch(workspace) {
    const open = openStudyDays(workspace);
    if (!open.length) {
      return { ok: false, error: "no open study day is left to squeeze" };
    }
    const days = open.filter(function inWindow(day) { return day < open[0] + STRESS_CRUNCH_DAYS; });
    const caps = [];
    const result = finishShock(workspace, function cutCaps(next) {
      next.availability.forEach(function cutEntry(entry) {
        if (days.includes(entry.day)) {
          const beforeMinutes = Math.min(next.settings.maxDailyStudyMinutes, entry.maxMinutes);
          entry.maxMinutes = Math.floor(beforeMinutes * (1 - STRESS_CRUNCH_CUT) + EPSILON);
          caps.push({ day: entry.day, beforeMinutes, afterMinutes: entry.maxMinutes });
        }
      });
    });
    return result.ok ? Object.assign(result, { days, caps }) : result;
  }

  // The soonest exam that can really move two days earlier does. It may not land in the past,
  // overlap any finished block in any course, strand finished work, or overlap another exam
  // sitting (including overnight sittings). The shared strict interval guard filters
  // candidates BEFORE ranking, so a conflicting move is rejected and the next feasible exam
  // is tried. A weekday landing beats a weekend one; ties break by soonest exam, then id,
  // which is the documented weekday-first then chronological ordering.
  function stressQuizCompression(workspace) {
    const progress = workspace.progress || emptyProgress();
    const candidates = workspace.courses.filter(function canMove(course) {
      const toDay = course.examDay - STRESS_QUIZ_DAYS;
      if (toDay < Math.max(1, progress.replanFromDay)) {
        return false;
      }
      return examMoveConflicts(workspace, course, toDay).length === 0;
    }).map(function rank(course) {
      const weekday = planWeekday(workspace, course.examDay - STRESS_QUIZ_DAYS);
      return { course, weekend: weekday === 0 || weekday === 6 ? 1 : 0 };
    }).sort(function byPreference(a, b) {
      return a.weekend - b.weekend || a.course.examDay - b.course.examDay || a.course.id.localeCompare(b.course.id);
    });
    if (!candidates.length) {
      return { ok: false, error: "no upcoming exam can move two days earlier without overlapping finished work or another exam" };
    }
    const target = candidates[0].course;
    const toDay = target.examDay - STRESS_QUIZ_DAYS;
    const result = finishShock(workspace, function moveExam(next) {
      next.courses.find(function match(course) { return course.id === target.id; }).examDay = toDay;
    });
    if (result.ok) {
      // Guarantee the moved workspace remains strictly re-importable after Apply.
      const strict = validateWorkspace(result.workspace, { strictProgress: true });
      if (!strict.valid) {
        return { ok: false, error: "moving " + target.name + " two days earlier would strand finished work: " + strict.errors[0] };
      }
    }
    return result.ok ? Object.assign(result, {
      days: [toDay],
      courseId: target.id,
      courseName: target.name,
      fromDay: target.examDay,
      toDay
    }) : result;
  }

  const STRESS_TRANSFORMS = {
    flu_outage: stressFluOutage,
    club_crunch: stressClubCrunch,
    quiz_compression: stressQuizCompression
  };

  // Returns the disrupted copy of the workspace, or ok: false with a plain reason. The input
  // is never mutated.
  function applyStressScenario(inputWorkspace, scenarioId) {
    if (!Object.prototype.hasOwnProperty.call(STRESS_TRANSFORMS, scenarioId)) {
      return { ok: false, error: "unknown stress scenario" };
    }
    return STRESS_TRANSFORMS[scenarioId](normalizeWorkspace(inputWorkspace));
  }

  function stressPlanSummary(scheduleResult) {
    const weakest = scheduleResult.topicOutcomes.reduce(function lower(low, topic) {
      return topic.examRecall < low.examRecall ? topic : low;
    });
    return Object.assign(shockPlanSummary(scheduleResult), {
      weakestTopicName: weakest.name,
      dailyMinutes: scheduleResult.metrics.dailyLoads.slice(),
      // Zero-capacity honesty: with no scheduled study the recall figures are raw decay
      // estimates, not plan metrics, and the balance index is a vacuous 100%.
      zeroCapacity: scheduleResult.metrics.totalMinutes === 0
    });
  }

  // Splits every baseline minute exactly once, topic by topic. Kept minutes sit in the same
  // slot in both plans, rescheduled minutes stay with their topic at a new time, and uncovered
  // minutes are the baseline review time a topic no longer gets. Review a topic gains beyond
  // its baseline is reported as added and never offsets another topic's uncovered time.
  function stressMinuteLedger(baselineBlocks, stressedBlocks) {
    function slotId(block) { return block.key + "|" + block.day + "|" + block.startMin + "|" + block.minutes; }
    const baselineSlots = new Set(baselineBlocks.map(slotId));
    const byTopic = new Map();
    function entryFor(key) {
      if (!byTopic.has(key)) {
        byTopic.set(key, { before: 0, after: 0, kept: 0 });
      }
      return byTopic.get(key);
    }
    baselineBlocks.forEach(function addBefore(block) { entryFor(block.key).before += block.minutes; });
    stressedBlocks.forEach(function addAfter(block) {
      const entry = entryFor(block.key);
      entry.after += block.minutes;
      entry.kept += baselineSlots.has(slotId(block)) ? block.minutes : 0;
    });
    const ledger = { keptMinutes: 0, rescheduledMinutes: 0, uncoveredMinutes: 0, addedMinutes: 0 };
    byTopic.forEach(function addTopic(entry) {
      ledger.keptMinutes += entry.kept;
      ledger.rescheduledMinutes += Math.min(entry.before, entry.after) - entry.kept;
      ledger.uncoveredMinutes += Math.max(0, entry.before - entry.after);
      ledger.addedMinutes += Math.max(0, entry.after - entry.before);
    });
    return ledger;
  }

  function compareStressScenarios(inputWorkspace, strategy) {
    const workspace = normalizeWorkspace(inputWorkspace);
    const baselineSchedule = scheduleWorkspace(workspace, strategy);
    const baseline = stressPlanSummary(baselineSchedule);
    return {
      strategy: baselineSchedule.strategy,
      baseline,
      scenarios: STRESS_SCENARIOS.map(function runScenario(def) {
        const stressed = applyStressScenario(workspace, def.id);
        if (!stressed.ok) {
          return { id: def.id, label: def.label, ok: false, error: stressed.error };
        }
        const schedule = scheduleWorkspace(stressed.workspace, baselineSchedule.strategy);
        const summary = stressPlanSummary(schedule);
        return Object.assign({}, stressed, { id: def.id, label: def.label }, summary, stressMinuteLedger(baselineSchedule.blocks, schedule.blocks), {
          deltas: {
            worstTopicRecallPercent: round(summary.worstTopicRecallPercent - baseline.worstTopicRecallPercent, 1),
            examRecallPercent: round(summary.examRecallPercent - baseline.examRecallPercent, 1),
            totalMinutes: summary.totalMinutes - baseline.totalMinutes
          }
        });
      })
    };
  }

  // Zero-backend shareable plan links (v13, strategy-carrying since v23). The whole validated
  // workspace travels inside the URL fragment as base64url JSON through the same hand-written
  // UTF-8 and base64url codec the pod invites use, so a study pod can share an exact plan with
  // nothing uploaded anywhere. Version 2 also carries the sender's active strategy ("s") so a
  // recipient loads the identical schedule instead of silently re-planning under their own
  // strategy. Version 1 links (workspace only) still decode: they carry no strategy, so the
  // recipient keeps their current strategy, which is the documented v1 default.
  const PLAN_SHARE_VERSION = 2;
  const PLAN_SHARE_V1 = 1;
  const MAX_PLAN_SHARE_LENGTH = 16000;
  const VALID_STRATEGIES = Object.freeze(["spaced_optimal", "cram_last_minute", "equal_time"]);

  function isValidStrategy(strategy) {
    return typeof strategy === "string" && VALID_STRATEGIES.includes(strategy);
  }

  function encodePlanShare(inputWorkspace, strategy) {
    const workspace = normalizeWorkspace(inputWorkspace);
    const payload = { v: PLAN_SHARE_VERSION, w: workspace };
    if (isValidStrategy(strategy)) {
      payload.s = strategy;
    }
    const token = base64UrlEncodeBytes(utf8Encode(JSON.stringify(payload)));
    if (token.length > MAX_PLAN_SHARE_LENGTH) {
      throw new RangeError("this workspace is too large to fit in one share link");
    }
    return token;
  }

  function planShareHash(inputWorkspace, strategy) {
    return "#plan=" + encodePlanShare(inputWorkspace, strategy);
  }

  function rejectPlanShare(errors) {
    return { valid: false, errors: errors.slice().sort(), workspace: null, strategy: null, version: null };
  }

  // Strict decoding: length cap, canonical base64url, strict UTF-8, JSON, a hostile-key scan, a
  // known version (1 or 2), and finally the strict workspace importer (finished blocks must fit
  // the schedule). Anything malformed comes back as sorted errors, never a throw. The returned
  // strategy is the sender's strategy for v2 links that carry one, or null for v1 links and v2
  // links without a strategy field, so the caller can apply a clear default.
  function decodePlanShare(token) {
    if (typeof token !== "string" || token.length === 0) {
      return rejectPlanShare(["share link is empty"]);
    }
    if (token.length > MAX_PLAN_SHARE_LENGTH) {
      return rejectPlanShare(["share link is too long"]);
    }
    const bytes = base64UrlDecodeBytes(token);
    if (!bytes) {
      return rejectPlanShare(["share link is not valid base64url text"]);
    }
    const text = utf8Decode(bytes);
    if (text == null) {
      return rejectPlanShare(["share link is not valid UTF-8 text"]);
    }
    let payload;
    try {
      payload = JSON.parse(text);
    } catch (error) {
      return rejectPlanShare(["share link does not hold valid JSON"]);
    }
    const errors = [];
    scanHostileKeys(payload, "share", errors);
    if (errors.length) {
      return rejectPlanShare(errors);
    }
    if (!isPlainObject(payload)) {
      return rejectPlanShare(["share link must hold an object"]);
    }
    Object.keys(payload).forEach(function checkKey(key) {
      if (key !== "v" && key !== "w" && key !== "s") {
        errors.push("share." + key + " is not a known share field");
      }
    });
    if (payload.v !== PLAN_SHARE_V1 && payload.v !== PLAN_SHARE_VERSION) {
      errors.push("share.v must be " + PLAN_SHARE_V1 + " or " + PLAN_SHARE_VERSION);
    }
    let strategy = null;
    if (payload.s != null) {
      if (!isValidStrategy(payload.s)) {
        errors.push("share.s must be one of " + VALID_STRATEGIES.join(", "));
      } else {
        strategy = payload.s;
      }
    }
    if (errors.length) {
      return rejectPlanShare(errors);
    }
    const imported = validateWorkspace(payload.w, { strictProgress: true });
    if (!imported.valid) {
      return rejectPlanShare(imported.errors.map(function prefix(error) { return "share " + error; }));
    }
    return { valid: true, errors: [], workspace: imported.workspace, strategy, version: payload.v };
  }

  // Reads a location hash such as "#plan=..." and returns null when it is not a plan share link.
  function planShareFromHash(hash) {
    const text = String(hash == null ? "" : hash);
    const match = /^#?plan=(.*)$/.exec(text);
    if (!match) {
      return null;
    }
    return decodePlanShare(match[1]);
  }

  // Versioned JSON plan-file payloads (v23). Like the share link, a plan file now carries the
  // sender's active strategy so importing it on another device reproduces the identical
  // schedule. Version 2 wraps the workspace as { v: 2, strategy, workspace }. A bare workspace
  // object (the v1 format produced by exportWorkspaceJSON) still imports cleanly: it carries no
  // strategy, so the caller keeps the current strategy, which is the documented v1 default.
  const PLAN_FILE_VERSION = 2;

  function exportPlanFileJSON(inputWorkspace, strategy) {
    const workspace = normalizeWorkspace(inputWorkspace);
    const payload = { v: PLAN_FILE_VERSION, workspace };
    if (isValidStrategy(strategy)) {
      payload.strategy = strategy;
    }
    return canonicalJSONStringify(payload, 2);
  }

  // Imports either a v2 plan-file envelope or a bare v1 workspace. Returns
  // { valid, errors, workspace, strategy, version } where strategy is null when the payload
  // carries none (v1 bare workspace or v2 without a strategy field).
  function importPlanFileJSON(json) {
    if (typeof json !== "string") {
      return { valid: false, errors: ["JSON input must be a string"], workspace: null, strategy: null, version: null };
    }
    let parsed;
    try {
      parsed = JSON.parse(json);
    } catch (error) {
      return { valid: false, errors: ["JSON parse error: " + error.message], workspace: null, strategy: null, version: null };
    }
    const errors = [];
    scanHostileKeys(parsed, "plan", errors);
    if (errors.length) {
      return { valid: false, errors: errors.slice().sort(), workspace: null, strategy: null, version: null };
    }
    // A v2 envelope wraps the workspace; anything else is treated as a bare v1 workspace.
    const isEnvelope = isPlainObject(parsed) && Object.prototype.hasOwnProperty.call(parsed, "v") &&
      Object.prototype.hasOwnProperty.call(parsed, "workspace");
    if (!isEnvelope) {
      const result = validateWorkspace(parsed, { strictProgress: true });
      if (!result.valid) {
        return { valid: false, errors: result.errors, workspace: null, strategy: null, version: PLAN_SHARE_V1 };
      }
      return { valid: true, errors: [], workspace: result.workspace, strategy: null, version: PLAN_SHARE_V1 };
    }
    Object.keys(parsed).forEach(function checkKey(key) {
      if (key !== "v" && key !== "workspace" && key !== "strategy") {
        errors.push("plan." + key + " is not a known plan-file field");
      }
    });
    if (parsed.v !== PLAN_FILE_VERSION) {
      errors.push("plan.v must be " + PLAN_FILE_VERSION);
    }
    let strategy = null;
    if (parsed.strategy != null) {
      if (!isValidStrategy(parsed.strategy)) {
        errors.push("plan.strategy must be one of " + VALID_STRATEGIES.join(", "));
      } else {
        strategy = parsed.strategy;
      }
    }
    if (errors.length) {
      return { valid: false, errors: errors.slice().sort(), workspace: null, strategy: null, version: null };
    }
    const result = validateWorkspace(parsed.workspace, { strictProgress: true });
    if (!result.valid) {
      return { valid: false, errors: result.errors.map(function prefix(error) { return "plan " + error; }), workspace: null, strategy: null, version: null };
    }
    return { valid: true, errors: [], workspace: result.workspace, strategy, version: parsed.v };
  }

  // Bottleneck & One-Click Recovery Advisor (v14). Every number below comes from the same
  // deterministic recall engine and optimizer the planner itself uses; nothing is estimated
  // or fabricated. The advisor runs the real schedule, finds the single highest-risk
  // bottleneck, then tries deterministic workspace tweaks and keeps only a tweak whose
  // re-optimized plan shows an exact positive recall delta.

  const BOTTLENECK_TYPES = Object.freeze([
    "under_reviewed_high_weight",
    "forgetting_cliff",
    "overloaded_day"
  ]);

  // Runs the real optimizer and scores every candidate bottleneck. Recall deficits dominate
  // overload warnings by construction: a course below target always outranks a heavy day.
  function analyzeBottleneck(inputWorkspace, strategy) {
    const workspace = normalizeWorkspace(inputWorkspace);
    const chosenStrategy = strategy || "spaced_optimal";
    if (!["spaced_optimal", "cram_last_minute", "equal_time"].includes(chosenStrategy)) {
      throw new RangeError("strategy must be spaced_optimal, cram_last_minute, or equal_time");
    }
    const schedule = scheduleWorkspace(workspace, chosenStrategy);
    if (schedule.metrics.totalMinutes === 0) {
      return {
        hasBottleneck: false,
        reason: "no_study_time",
        strategy: chosenStrategy,
        severity: 0,
        message: "No study time is scheduled, so there is no plan to diagnose. Add free windows or raise the daily cap first.",
        detail: "",
        courseId: null,
        courseName: null,
        topicId: null,
        topicName: null,
        examDay: null,
        day: null,
        recallPercent: null,
        targetPercent: null,
        candidates: [],
        schedule
      };
    }

    const courseById = new Map(workspace.courses.map(function pair(course) { return [course.id, course]; }));
    const candidates = [];

    // Candidate A: under-reviewed high-weight course, scored by weighted target gap.
    schedule.courseOutcomes.forEach(function eachCourse(course) {
      const gap = course.targetRecall - course.recall;
      if (gap > EPSILON) {
        candidates.push({
          type: "under_reviewed_high_weight",
          categoryPriority: 0,
          severity: gap * course.weight * 100,
          courseId: course.id,
          courseName: course.name,
          topicId: null,
          topicName: null,
          examDay: course.examDay,
          day: null,
          recallPercent: round(course.recall * 100, 1),
          targetPercent: round(course.targetRecall * 100, 1),
          detail: course.name + " exam on day " + course.examDay + " is predicted at " + round(course.recall * 100, 1) + "% recall against a " + round(course.targetRecall * 100, 0) + "% target, a " + round(gap * 100, 1) + " point gap on a course weighted " + course.weight + "."
        });
      }
    });

    // Candidate B: forgetting cliff, a topic whose recall decays hard between its last
    // review and the exam. Requires both real decay (elapsed beyond 1.5 stability) and a
    // real target deficit, so a well-reviewed topic never raises a false alarm.
    schedule.topicOutcomes.forEach(function eachTopic(topic) {
      const courseId = topic.key.split("::")[0];
      const course = courseById.get(courseId);
      const stability = Math.max(topic.finalStability, MIN_STABILITY_DAYS);
      const decayRatio = topic.daysSinceReview / stability;
      const deficit = topic.targetRecall - topic.examRecall;
      if (decayRatio > 1.5 && deficit > EPSILON) {
        candidates.push({
          type: "forgetting_cliff",
          categoryPriority: 0,
          severity: deficit * topic.weight * 100 * Math.min(decayRatio / 3, 2),
          courseId,
          courseName: course ? course.name : courseId,
          topicId: topic.id,
          topicName: topic.name,
          examDay: course ? course.examDay : null,
          day: null,
          recallPercent: round(topic.examRecall * 100, 1),
          targetPercent: round(topic.targetRecall * 100, 1),
          detail: topic.name + " (" + (course ? course.name : courseId) + ") was last reviewed " + round(topic.daysSinceReview, 1) + " days before the exam with stability " + round(stability, 1) + " days, so predicted recall decays to " + round(topic.examRecall * 100, 1) + "%."
        });
      }
    });

    // Candidate C: overloaded day at or above 85% of the effective daily cap. The effective
    // cap is min(global maxDailyStudyMinutes, that day's availability maxMinutes), matching
    // what the scheduler actually enforces. Recall-deficit categories always outrank
    // overload regardless of numeric severity; see the category-priority sort below.
    schedule.metrics.dailyLoads.forEach(function eachLoad(load, day) {
      const effectiveCap = dailyCapMinutes(workspace, day);
      if (load > 0 && effectiveCap > 0 && load >= effectiveCap * 0.85) {
        candidates.push({
          type: "overloaded_day",
          categoryPriority: 1,
          severity: Math.min((load / effectiveCap - 0.8) * 2, 0.5),
          courseId: null,
          courseName: null,
          topicId: null,
          topicName: null,
          examDay: null,
          day,
          recallPercent: null,
          targetPercent: null,
          detail: "Day " + day + " carries " + load + " of " + effectiveCap + " allowed minutes (" + Math.round(load / effectiveCap * 100) + "% of the effective daily cap), leaving no slack for a missed block."
        });
      }
    });

    if (!candidates.length) {
      return {
        hasBottleneck: false,
        reason: "no_significant_risk",
        strategy: chosenStrategy,
        severity: 0,
        message: "No significant bottleneck found. Every course meets its recall target and no study day is overloaded.",
        detail: "",
        courseId: null,
        courseName: null,
        topicId: null,
        topicName: null,
        examDay: null,
        day: null,
        recallPercent: null,
        targetPercent: null,
        candidates: [],
        schedule
      };
    }

    // Rank by risk category priority first: recall deficits (under-reviewed exam, forgetting
    // cliff) always outrank overload warnings, regardless of raw numeric severity. Within the
    // same category, higher severity wins. This keeps the pack's promise that a real recall
    // deficit is never masked by a heavy study day.
    candidates.sort(function byCategoryThenSeverity(a, b) {
      return (a.categoryPriority - b.categoryPriority) ||
        b.severity - a.severity ||
        a.type.localeCompare(b.type) ||
        String(a.courseId || "").localeCompare(String(b.courseId || "")) ||
        String(a.topicId || "").localeCompare(String(b.topicId || "")) ||
        (a.day || 0) - (b.day || 0);
    });
    const top = candidates[0];
    return {
      hasBottleneck: true,
      reason: top.type,
      strategy: chosenStrategy,
      severity: round(top.severity, 2),
      message: top.detail,
      detail: top.detail,
      courseId: top.courseId,
      courseName: top.courseName,
      topicId: top.topicId,
      topicName: top.topicName,
      examDay: top.examDay,
      day: top.day,
      recallPercent: top.recallPercent,
      targetPercent: top.targetPercent,
      candidates: candidates.map(function publicCandidate(candidate) {
        return {
          type: candidate.type,
          severity: round(candidate.severity, 2),
          detail: candidate.detail
        };
      }),
      schedule
    };
  }

  // Compact before/after metrics for the recovery proof, at the same one-decimal precision
  // the metric cards show.
  function recoveryMetrics(schedule, analysis) {
    const summary = {
      examRecallPercent: round(schedule.metrics.examRecallPercent, 1),
      worstTopicRecallPercent: round(schedule.metrics.worstTopicRecallPercent, 1),
      totalMinutes: schedule.metrics.totalMinutes,
      totalBlocks: schedule.metrics.totalBlocks,
      bottleneckCourseRecallPercent: null
    };
    if (analysis && analysis.courseId) {
      const course = schedule.courseOutcomes.find(function findCourse(item) { return item.id === analysis.courseId; });
      if (course) {
        summary.bottleneckCourseRecallPercent = round(course.recall * 100, 1);
      }
    }
    return summary;
  }

  // The exam day a recovery should target. Recall bottlenecks point at their own course
  // exam; an overloaded day points at the soonest exam still ahead of it.
  function recoveryTargetExamDay(workspace, analysis) {
    if (analysis.examDay != null) {
      return analysis.examDay;
    }
    if (analysis.day != null) {
      let soonest = null;
      workspace.courses.forEach(function eachCourse(course) {
        if (course.examDay > analysis.day && (soonest === null || course.examDay < soonest)) {
          soonest = course.examDay;
        }
      });
      return soonest;
    }
    return null;
  }

  // Tries deterministic workspace tweaks that could add review capacity before the
  // bottleneck exam, re-runs the real optimizer on each, and keeps only tweaks whose
  // exact recomputed recall delta is positive. Returns the best one, or an honest
  // not-ok result when no tweak helps.
  function suggestRecovery(inputWorkspace, strategy) {
    const workspace = normalizeWorkspace(inputWorkspace);
    const chosenStrategy = strategy || "spaced_optimal";
    const analysis = analyzeBottleneck(workspace, chosenStrategy);
    const base = {
      analysis,
      strategy: chosenStrategy,
      before: analysis.schedule ? recoveryMetrics(analysis.schedule, analysis) : null,
      after: null,
      deltas: null,
      recoveredWorkspace: null,
      changes: [],
      attempts: []
    };
    if (!analysis.hasBottleneck) {
      return Object.assign({}, base, { ok: false, reason: analysis.reason, message: analysis.message });
    }

    const before = analysis.schedule;
    const beforeMetrics = recoveryMetrics(before, analysis);
    const blockMinutes = workspace.settings.blockMinutes;
    const blockHours = blockMinutes / 60;
    const targetExamDay = recoveryTargetExamDay(workspace, analysis);
    const progress = workspace.progress || emptyProgress();
    const cutoffHour = sleepCutoffHour(workspace.settings);
    const attempts = [];

    function tryModification(kind, day, description, mutate) {
      const modified = JSON.parse(JSON.stringify(workspace));
      mutate(modified);
      const validation = validateWorkspace(modified);
      if (!validation.valid) {
        attempts.push({ kind, day, description, ok: false, error: validation.errors[0] || "invalid workspace", deltaExamRecall: 0, deltaWorstTopic: 0 });
        return;
      }
      const after = scheduleWorkspace(validation.workspace, chosenStrategy);
      const afterMetrics = recoveryMetrics(after, analysis);
      const deltaExam = round(afterMetrics.examRecallPercent - beforeMetrics.examRecallPercent, 4);
      const deltaWorst = round(afterMetrics.worstTopicRecallPercent - beforeMetrics.worstTopicRecallPercent, 4);
      attempts.push({
        kind,
        day,
        description,
        ok: true,
        workspace: validation.workspace,
        after,
        afterMetrics,
        deltaExamRecall: deltaExam,
        deltaWorstTopic: deltaWorst
      });
    }

    // Overload honesty: when the bottleneck is an overloaded day, never recommend adding
    // more workload. Capacity-adding tweaks (extend_availability, raise_global_cap) are
    // skipped entirely, and raise_daily_cap is only tried on days other than the flagged
    // overloaded day, giving the optimizer room to spread blocks onto slack days. Every
    // candidate is still verified to keep the flagged day's load at or below its prior
    // level and to produce a strictly positive recall delta.
    const isOverload = analysis.reason === "overloaded_day" && analysis.day != null;
    const overloadedDay = isOverload ? analysis.day : null;
    const overloadedDayBeforeLoad = isOverload && before.metrics.dailyLoads
      ? (before.metrics.dailyLoads[overloadedDay] || 0)
      : null;

    if (targetExamDay != null) {
      // Work backwards from the exam: the closest slack day usually helps most.
      for (let day = targetExamDay - 1; day >= 0; day -= 1) {
        if (day < progress.replanFromDay || progress.skippedDays.includes(day)) {
          continue;
        }
        const entry = workspace.availability.find(function findEntry(item) { return item.day === day; });
        if (!entry) {
          continue;
        }
        const effectiveCap = Math.min(workspace.settings.maxDailyStudyMinutes, entry.maxMinutes);

        // For overload bottlenecks, skip the flagged day entirely: adding capacity there
        // would deepen the overload rather than relieve it.
        if (isOverload && day === overloadedDay) {
          continue;
        }

        // Tweak 1: extend the last availability window by up to one block inside the sleep
        // cutoff, raising the day and global caps too when they would block the new slot.
        // Skipped for overload bottlenecks: extending windows adds workload.
        if (!isOverload && entry.windows.length) {
          const lastWindow = entry.windows[entry.windows.length - 1];
          const roomHours = cutoffHour - lastWindow.end;
          if (roomHours >= blockHours - EPSILON) {
            const extendHours = Math.min(blockHours, roomHours);
            tryModification("extend_availability", day,
              "Extended day " + day + " study window by " + Math.round(extendHours * 60) + " minutes before the day " + targetExamDay + " exam",
              function extend(modified) {
                const modEntry = modified.availability.find(function findEntry(item) { return item.day === day; });
                const modLast = modEntry.windows[modEntry.windows.length - 1];
                modLast.end = round(modLast.end + extendHours, 4);
                const currentCap = Math.min(modified.settings.maxDailyStudyMinutes, modEntry.maxMinutes);
                if (currentCap < effectiveCap + blockMinutes) {
                  modEntry.maxMinutes = Math.max(modEntry.maxMinutes, effectiveCap + blockMinutes);
                  modified.settings.maxDailyStudyMinutes = Math.max(modified.settings.maxDailyStudyMinutes, effectiveCap + blockMinutes);
                }
              });
          }
        }

        // Tweak 2: raise the day cap by one block when free windows already have unused room
        // and the global cap allows it. For overload bottlenecks this is the only tweak
        // tried, and only on non-flagged days, so the optimizer can spread blocks onto
        // slack days without adding workload to the overloaded day.
        if (entry.maxMinutes < workspace.settings.maxDailyStudyMinutes) {
          tryModification("raise_daily_cap", day,
            isOverload
              ? "Raised day " + day + " cap by " + blockMinutes + " minutes so the optimizer can spread blocks off overloaded day " + overloadedDay
              : "Raised day " + day + " cap by " + blockMinutes + " minutes to use existing free time before the day " + targetExamDay + " exam",
            function raiseCap(modified) {
              const modEntry = modified.availability.find(function findEntry(item) { return item.day === day; });
              modEntry.maxMinutes = Math.min(workspace.settings.maxDailyStudyMinutes, modEntry.maxMinutes + blockMinutes);
            });
        }

        // Tweak 3: raise the global daily cap by one block so every day can breathe.
        // Skipped for overload bottlenecks: raising the global cap adds workload everywhere.
        if (!isOverload && workspace.settings.maxDailyStudyMinutes < 720) {
          tryModification("raise_global_cap", day,
            "Raised the daily study cap by " + blockMinutes + " minutes so day " + day + " can fit one more block before the day " + targetExamDay + " exam",
            function raiseGlobal(modified) {
              modified.settings.maxDailyStudyMinutes = Math.min(720, modified.settings.maxDailyStudyMinutes + blockMinutes);
              const modEntry = modified.availability.find(function findEntry(item) { return item.day === day; });
              if (modEntry.maxMinutes < modified.settings.maxDailyStudyMinutes) {
                modEntry.maxMinutes = Math.min(modified.settings.maxDailyStudyMinutes, modEntry.maxMinutes + blockMinutes);
              }
            });
        }
      }
    }

    // Precompute which days were already at or above 85% of their effective cap before the
    // tweak, so the overload filter can detect when a candidate pushes a NEW day into overload.
    const overloadedDaysBefore = new Set();
    if (isOverload && before.metrics.dailyLoads) {
      before.metrics.dailyLoads.forEach(function markOverloaded(load, dayIndex) {
        const cap = dailyCapMinutes(workspace, dayIndex);
        if (load > 0 && cap > 0 && load >= cap * 0.85 - EPSILON) {
          overloadedDaysBefore.add(dayIndex);
        }
      });
    }

    // Annotate every attempt with the specific reason it was rejected, so the UI can
    // report the actual failed criterion instead of a blanket "no recall gain".
    function rejectionReasonFor(attempt) {
      if (!attempt.ok) {
        return attempt.error || "invalid workspace";
      }
      if (attempt.deltaExamRecall <= EPSILON && attempt.deltaWorstTopic <= EPSILON) {
        return "no recall gain";
      }
      if (isOverload && overloadedDayBeforeLoad != null && attempt.after && attempt.after.metrics.dailyLoads) {
        const afterLoad = attempt.after.metrics.dailyLoads[overloadedDay] || 0;
        if (afterLoad >= overloadedDayBeforeLoad - EPSILON) {
          return "did not reduce overloaded day " + overloadedDay + " load";
        }
        const loads = attempt.after.metrics.dailyLoads;
        for (let dayIndex = 0; dayIndex < loads.length; dayIndex += 1) {
          if (dayIndex === overloadedDay || overloadedDaysBefore.has(dayIndex)) {
            continue;
          }
          const cap = dailyCapMinutes(attempt.workspace, dayIndex);
          const load = loads[dayIndex] || 0;
          if (load > 0 && cap > 0 && load >= cap * 0.85 - EPSILON) {
            return "pushed day " + dayIndex + " into overload";
          }
        }
      }
      return null;
    }

    const publicAttempts = attempts.map(function publicAttempt(attempt) {
      const rejectionReason = rejectionReasonFor(attempt);
      return {
        kind: attempt.kind,
        day: attempt.day,
        description: attempt.description,
        ok: attempt.ok,
        deltaExamRecall: attempt.deltaExamRecall,
        deltaWorstTopic: attempt.deltaWorstTopic,
        error: attempt.error || null,
        rejectionReason: rejectionReason
      };
    });

    const positive = attempts.filter(function isPositive(attempt) {
      return rejectionReasonFor(attempt) === null;
    });
    positive.sort(function byBestDelta(a, b) {
      const scoreA = a.deltaExamRecall + a.deltaWorstTopic;
      const scoreB = b.deltaExamRecall + b.deltaWorstTopic;
      return scoreB - scoreA ||
        a.kind.localeCompare(b.kind) ||
        b.day - a.day;
    });

    if (!positive.length) {
      const noRecoveryMessage = isOverload
        ? "No available tweak reduces the load on overloaded day " + overloadedDay + " without pushing another day into overload. Try spreading study blocks across more days, reducing the daily cap, or marking a day off."
        : "No available tweak improves predicted recall. The bottleneck may need more study time than current constraints allow; try adding free windows or raising the daily cap.";
      return Object.assign({}, base, {
        ok: false,
        reason: "no_positive_recovery",
        message: noRecoveryMessage,
        attempts: publicAttempts,
        before: beforeMetrics
      });
    }

    const best = positive[0];
    const afterMetrics = best.afterMetrics;
    const addedMinutes = afterMetrics.totalMinutes - beforeMetrics.totalMinutes;
    // Disclose any added study time explicitly. For overload relief the flagged day's load
    // strictly decreased; if the week still gained minutes overall, say so plainly.
    let recoveryMessage = best.description + ".";
    if (isOverload) {
      const relief = overloadedDayBeforeLoad - (best.after.metrics.dailyLoads[overloadedDay] || 0);
      recoveryMessage += " Day " + overloadedDay + " load drops by " + relief + " min.";
      if (addedMinutes > 0) {
        recoveryMessage += " Total weekly study time increases by " + addedMinutes + " min.";
      } else if (addedMinutes < 0) {
        recoveryMessage += " Total weekly study time decreases by " + Math.abs(addedMinutes) + " min.";
      }
    } else if (addedMinutes > 0) {
      recoveryMessage += " Total weekly study time increases by " + addedMinutes + " min.";
    }
    return Object.assign({}, base, {
      ok: true,
      reason: "recovery_found",
      message: recoveryMessage,
      recoveredWorkspace: best.workspace,
      changes: [best.description],
      attempts: publicAttempts,
      before: beforeMetrics,
      after: afterMetrics,
      addedMinutes,
      deltas: {
        examRecallPercent: round(afterMetrics.examRecallPercent - beforeMetrics.examRecallPercent, 1),
        worstTopicRecallPercent: round(afterMetrics.worstTopicRecallPercent - beforeMetrics.worstTopicRecallPercent, 1),
        bottleneckCourseRecallPercent: beforeMetrics.bottleneckCourseRecallPercent != null && afterMetrics.bottleneckCourseRecallPercent != null
          ? round(afterMetrics.bottleneckCourseRecallPercent - beforeMetrics.bottleneckCourseRecallPercent, 1)
          : null,
        totalMinutes: afterMetrics.totalMinutes - beforeMetrics.totalMinutes,
        totalBlocks: afterMetrics.totalBlocks - beforeMetrics.totalBlocks
      }
    });
  }

  // Markdown rows for the bottleneck diagnostic, appended to the study brief export. The
  // recovery is always labeled as a PROPOSAL with the exact metric it improves, never as
  // "applied": the export captures the current unapplied state, and only a recorded commit
  // (Apply Suggested Recovery) may carry an applied label. The optional scopeNote isolates a
  // what-if preview diagnosis from the committed plan.
  function exportBottleneckMarkdown(analysis, recovery, scopeNote) {
    const lines = [];
    lines.push("");
    lines.push("## Bottleneck advisor");
    lines.push("");
    if (scopeNote) {
      lines.push("_" + markdownEscape(scopeNote) + "_");
      lines.push("");
    }
    if (!analysis || !analysis.hasBottleneck) {
      lines.push((analysis && analysis.message) || "No significant bottleneck found.");
      return lines.join("\n");
    }
    lines.push("| Finding | Detail |");
    lines.push("| --- | --- |");
    lines.push("| Bottleneck | " + markdownEscape(analysis.reason.replace(/_/g, " ")) + " |");
    lines.push("| Severity | " + analysis.severity + " |");
    lines.push("| Why it hurts | " + markdownEscape(analysis.detail) + " |");
    if (recovery && recovery.ok && recovery.deltas) {
      // Identify the exact metric this proposal improves; reserve "applied" for a recorded commit.
      const improved = [];
      if (recovery.deltas.examRecallPercent > 0) {
        improved.push("exam recall");
      }
      if (recovery.deltas.worstTopicRecallPercent > 0) {
        improved.push("weakest-topic recall");
      }
      if (recovery.deltas.bottleneckCourseRecallPercent != null && recovery.deltas.bottleneckCourseRecallPercent > 0) {
        improved.push("bottleneck course recall");
      }
      const improvesText = improved.length ? " Improves: " + improved.join(", ") + "." : " No recall metric improves.";
      lines.push("| Recovery proposal (not yet applied) | " + markdownEscape(recovery.message) + improvesText + " |");
      lines.push("| Exam recall if applied | " + recovery.before.examRecallPercent + "% -> " + recovery.after.examRecallPercent + "% (" + (recovery.deltas.examRecallPercent >= 0 ? "+" : "") + recovery.deltas.examRecallPercent + "%) |");
      lines.push("| Weakest topic if applied | " + recovery.before.worstTopicRecallPercent + "% -> " + recovery.after.worstTopicRecallPercent + "% (" + (recovery.deltas.worstTopicRecallPercent >= 0 ? "+" : "") + recovery.deltas.worstTopicRecallPercent + "%) |");
      if (recovery.deltas.bottleneckCourseRecallPercent != null) {
        lines.push("| Bottleneck course if applied | " + recovery.before.bottleneckCourseRecallPercent + "% -> " + recovery.after.bottleneckCourseRecallPercent + "% (" + (recovery.deltas.bottleneckCourseRecallPercent >= 0 ? "+" : "") + recovery.deltas.bottleneckCourseRecallPercent + "%) |");
      }
    } else if (recovery && !recovery.ok) {
      lines.push("| Recovery | " + markdownEscape(recovery.message) + " |");
    }
    return lines.join("\n");
  }

  // v15: Daily Check-In missed-day simulator. Runs the real deterministic optimizer on the
  // current workspace and on a copy where the chosen day is marked missed (replanAfterMissedDay),
  // so every before/after delta is exact optimizer output. Returns honest edge-state flags for
  // already-caught-up, zero-remaining-capacity, and no-missed-blocks cases. The caller can
  // restore the exact prior workspace with the returned preMissedWorkspace snapshot.
  function simulateMissedDay(inputWorkspace, day, strategy) {
    const workspace = normalizeWorkspace(inputWorkspace);
    const chosenStrategy = strategy || "spaced_optimal";
    if (!["spaced_optimal", "cram_last_minute", "equal_time"].includes(chosenStrategy)) {
      throw new RangeError("strategy must be spaced_optimal, cram_last_minute, or equal_time");
    }
    if (!Number.isInteger(day) || day < 0 || day > 21) {
      throw new RangeError("day must be an integer in the range 0..21");
    }
    const horizon = maxExamDay(workspace);
    if (day > horizon) {
      return {
        ok: false,
        edgeState: "day_beyond_horizon",
        message: "Day " + day + " is beyond the last exam day (" + horizon + "). Pick a day inside the plan.",
        day,
        strategy: chosenStrategy
      };
    }
    const progress = workspace.progress || { completed: [], replanFromDay: 0, skippedDays: [] };
    if (day < progress.replanFromDay) {
      return {
        ok: false,
        edgeState: "day_already_past",
        message: "Day " + day + " is already in the past for this plan. Undo the re-plan first.",
        day,
        strategy: chosenStrategy
      };
    }
    if (progress.skippedDays.includes(day)) {
      return {
        ok: false,
        edgeState: "day_already_skipped",
        message: "Day " + day + " is already a day off. Bring it back first.",
        day,
        strategy: chosenStrategy
      };
    }
    const before = scheduleWorkspace(workspace, chosenStrategy);
    // The re-plan cutoff is explicit: every unfinished block on day 0 through the chosen
    // day becomes past, not just the blocks on the chosen day itself. Count all of them so
    // the reported impact matches what replanAfterMissedDay actually does.
    const blocksThroughDay = before.blocks.filter(function throughDay(block) {
      return block.day <= day && !block.history;
    });
    const unfinishedThroughDay = blocksThroughDay.filter(function notDone(block) { return !block.done; });
    const blocksOnDay = blocksThroughDay.filter(function onDay(block) { return block.day === day; });
    const unfinishedOnDay = blocksOnDay.filter(function notDone(block) { return !block.done; });
    if (!blocksThroughDay.length) {
      return {
        ok: false,
        edgeState: "no_blocks_that_day",
        message: "No study blocks are scheduled on or before day " + day + ". Nothing to miss.",
        day,
        strategy: chosenStrategy,
        before: shockPlanSummary(before)
      };
    }
    if (!unfinishedThroughDay.length) {
      return {
        ok: false,
        edgeState: "already_caught_up",
        message: "Every block on or before day " + day + " is already marked done. Nothing to re-schedule.",
        day,
        strategy: chosenStrategy,
        before: shockPlanSummary(before)
      };
    }
    let missedWorkspace;
    try {
      missedWorkspace = replanAfterMissedDay(workspace, day);
    } catch (error) {
      return {
        ok: false,
        edgeState: "replan_rejected",
        message: error && error.message ? error.message : "The re-plan could not run for day " + day + ".",
        day,
        strategy: chosenStrategy,
        before: shockPlanSummary(before)
      };
    }
    const after = scheduleWorkspace(missedWorkspace, chosenStrategy);
    const beforeSummary = shockPlanSummary(before);
    const afterSummary = shockPlanSummary(after);
    const missedMinutes = unfinishedThroughDay.reduce(function sumMinutes(sum, block) { return sum + block.minutes; }, 0);
    // Honest recovery accounting: the re-plan drops every unfinished block through the
    // cutoff day. Some of that work may be rescheduled on later days; the rest is lost.
    // Honest recovery accounting: match missed work to rescheduled work by topic, never by
    // net minute delta alone. A topic's recovered minutes are the smaller of what was missed
    // for that topic and the NEW future minutes the re-plan added for that same topic, so
    // recovery can never exceed the loss. Any additional net scheduled minutes the optimizer
    // added beyond the matched recovery are reported separately as extraScheduledMinutes.
    // Completed pinned blocks are excluded from every future count: they are history, not
    // capacity, and they never count as recovered work.
    function futureUnitsByTopic(blocks) {
      const byTopic = new Map();
      blocks.forEach(function accumulate(block) {
        if (block.day <= day || block.history || block.done) {
          return;
        }
        const key = topicKey(block.courseId, block.topicId);
        const entry = byTopic.get(key) || { minutes: 0, blocks: 0 };
        entry.minutes += block.minutes;
        entry.blocks += 1;
        byTopic.set(key, entry);
      });
      return byTopic;
    }
    const beforeFutureByTopic = futureUnitsByTopic(before.blocks);
    const afterFutureByTopic = futureUnitsByTopic(after.blocks);
    const missedByTopic = new Map();
    unfinishedThroughDay.forEach(function accumulateMissed(block) {
      const key = topicKey(block.courseId, block.topicId);
      const entry = missedByTopic.get(key) || { minutes: 0, blocks: 0 };
      entry.minutes += block.minutes;
      entry.blocks += 1;
      missedByTopic.set(key, entry);
    });
    let recoveredMinutes = 0;
    let recoveredBlocks = 0;
    missedByTopic.forEach(function matchTopic(missed, key) {
      const beforeEntry = beforeFutureByTopic.get(key) || { minutes: 0, blocks: 0 };
      const afterEntry = afterFutureByTopic.get(key) || { minutes: 0, blocks: 0 };
      const newMinutes = Math.max(0, afterEntry.minutes - beforeEntry.minutes);
      const newBlocks = Math.max(0, afterEntry.blocks - beforeEntry.blocks);
      recoveredMinutes += Math.min(missed.minutes, newMinutes);
      recoveredBlocks += Math.min(missed.blocks, newBlocks);
    });
    // Hard conservation bounds: recovery can never exceed the missed quantity in either unit.
    recoveredMinutes = Math.min(recoveredMinutes, missedMinutes);
    recoveredBlocks = Math.min(recoveredBlocks, unfinishedThroughDay.length);
    const lostMinutes = Math.max(0, missedMinutes - recoveredMinutes);
    const lostBlocks = Math.max(0, unfinishedThroughDay.length - recoveredBlocks);
    const beforeFutureMinutes = before.blocks.reduce(function sumFuture(sum, block) {
      return block.day > day && !block.history && !block.done ? sum + block.minutes : sum;
    }, 0);
    const afterFutureMinutes = after.blocks.reduce(function sumFuture(sum, block) {
      return block.day > day && !block.history && !block.done ? sum + block.minutes : sum;
    }, 0);
    // Net new scheduled minutes beyond the matched topic recovery. The optimizer may add
    // extra work on slack days; that is disclosed here, never inflated into recoveredMinutes.
    const extraScheduledMinutes = Math.max(0, (afterFutureMinutes - beforeFutureMinutes) - recoveredMinutes);
    // Future capacity counts only unfinished, non-history work. Completed pins are history,
    // not capacity, so losing every remaining unfinished block is a total loss, not partial.
    const remainingCapacity = after.blocks.reduce(function sumCapacity(sum, block) {
      return block.day > day && !block.history && !block.done ? sum + block.minutes : sum;
    }, 0);
    let edgeState = "ok";
    let message;
    if (remainingCapacity === 0 && missedMinutes > 0) {
      edgeState = "zero_remaining_capacity";
      message = "No study capacity remains after day " + day + ". The " + unfinishedThroughDay.length + " unfinished block" + (unfinishedThroughDay.length === 1 ? "" : "s") + " through day " + day + " (" + missedMinutes + " min) cannot be recovered inside this plan.";
    } else if (recoveredMinutes === 0 && lostMinutes > 0) {
      edgeState = "no_recovery";
      message = "Re-planned from day " + (day + 1) + ": none of the " + unfinishedThroughDay.length + " unfinished block" + (unfinishedThroughDay.length === 1 ? "" : "s") + " through day " + day + " (" + missedMinutes + " min) could be rescheduled onto later days. All " + lostMinutes + " min were lost.";
    } else if (lostMinutes > 0) {
      edgeState = "partial_recovery";
      message = "Re-planned from day " + (day + 1) + ": " + unfinishedThroughDay.length + " unfinished block" + (unfinishedThroughDay.length === 1 ? "" : "s") + " through day " + day + " (" + missedMinutes + " min) left the plan. " + recoveredMinutes + " min was rescheduled onto later days; " + lostMinutes + " min was lost.";
    } else {
      message = "Re-planned from day " + (day + 1) + ": " + unfinishedThroughDay.length + " unfinished block" + (unfinishedThroughDay.length === 1 ? "" : "s") + " through day " + day + " (" + missedMinutes + " min) was fully rescheduled onto later days.";
    }
    return {
      ok: true,
      edgeState,
      message,
      day,
      strategy: chosenStrategy,
      missedBlockCount: unfinishedThroughDay.length,
      missedMinutes,
      recoveredMinutes,
      lostMinutes,
      extraScheduledMinutes,
      recoveredBlockCount: recoveredBlocks,
      lostBlockCount: lostBlocks,
      preMissedWorkspace: workspace,
      missedWorkspace,
      before: beforeSummary,
      after: afterSummary,
      deltas: {
        worstTopicRecallPercent: round(afterSummary.worstTopicRecallPercent - beforeSummary.worstTopicRecallPercent, 1),
        examRecallPercent: round(afterSummary.examRecallPercent - beforeSummary.examRecallPercent, 1),
        totalMinutes: afterSummary.totalMinutes - beforeSummary.totalMinutes,
        totalBlocks: afterSummary.totalBlocks - beforeSummary.totalBlocks,
        newlyBelowTarget: afterSummary.coursesBelowTarget.filter(function isNew(name) {
          return !beforeSummary.coursesBelowTarget.includes(name);
        })
      }
    };
  }

  // v15: Exam-week daily cognitive load & burnout heatmap data. Derives every value from the
  // live schedule result so the SVG never carries hardcoded numbers. For each day in the plan
  // horizon: scheduled minutes, per-course minute mix, sleep-guard headroom (minutes between the
  // latest block end and the sleep cutoff), peak fatigue flag when the day load exceeds the
  // EFFECTIVE daily cap (from dailyCapMinutes, including personal availability limits and
  // pinned work) or the latest block ends at or past the sleep cutoff, and done/total block counts.
  function dailyLoadHeatmap(inputWorkspace, scheduleResult) {
    const workspace = normalizeWorkspace(inputWorkspace);
    const result = scheduleResult || scheduleWorkspace(workspace, "spaced_optimal");
    const horizon = maxExamDay(workspace);
    const cutoffMinutes = minutesFromHour(sleepCutoffHour(workspace.settings));
    const globalCapMinutes = workspace.settings.maxDailyStudyMinutes;
    const progress = workspace.progress || { completed: [], replanFromDay: 0, skippedDays: [] };
    const days = [];
    for (let day = 0; day <= horizon; day += 1) {
      // v21 P1-3: use the EFFECTIVE daily cap for this specific day, not the global setting.
      // personal availability can lower a day's cap below the global maximum, and pinned
      // work can raise it. The table must show the cap the schedule actually respects.
      const capMinutes = dailyCapMinutes(workspace, day);
      const dayBlocks = result.blocks.filter(function onDay(block) { return block.day === day; });
      const activeBlocks = dayBlocks.filter(function notHistory(block) { return !block.history; });
      const totalMinutes = dayBlocks.reduce(function sumMinutes(sum, block) { return sum + block.minutes; }, 0);
      const doneBlocks = dayBlocks.filter(function isDone(block) { return block.done; }).length;
      const courseMix = [];
      const mixMap = new Map();
      dayBlocks.forEach(function accumulate(block) {
        const existing = mixMap.get(block.courseId);
        if (existing) {
          existing.minutes += block.minutes;
        } else {
          const entry = { courseId: block.courseId, courseName: block.courseName, minutes: block.minutes };
          mixMap.set(block.courseId, entry);
          courseMix.push(entry);
        }
      });
      const latestEndMin = dayBlocks.length ? Math.max.apply(null, dayBlocks.map(function pickEnd(block) { return block.endMin; })) : null;
      const sleepHeadroomMin = latestEndMin == null ? null : Math.max(0, cutoffMinutes - latestEndMin);
      const isPast = day < progress.replanFromDay;
      const isSkipped = progress.skippedDays.includes(day);
      const overCap = totalMinutes > capMinutes + EPSILON;
      const pastCutoff = latestEndMin != null && latestEndMin > cutoffMinutes + EPSILON;
      const peakFatigue = !isPast && !isSkipped && (overCap || pastCutoff);
      days.push({
        day,
        totalMinutes,
        blockCount: dayBlocks.length,
        doneCount: doneBlocks,
        courseMix,
        latestEndMin,
        latestEnd: latestEndMin == null ? null : endHourLabel(latestEndMin),
        sleepCutoffMin: cutoffMinutes,
        sleepHeadroomMin,
        capMinutes,
        isPast,
        isSkipped,
        overCap,
        pastCutoff,
        peakFatigue,
        loadRatio: capMinutes > 0 ? round(totalMinutes / capMinutes, 4) : 0
      });
    }
    const peakDay = days.reduce(function hardest(hardestDay, entry) {
      if (!hardestDay || entry.totalMinutes > hardestDay.totalMinutes) {
        return entry;
      }
      return hardestDay;
    }, null);
    return {
      horizon,
      capMinutes: globalCapMinutes,
      globalCapMinutes,
      sleepCutoffMin: cutoffMinutes,
      sleepGuardHours: workspace.settings.sleepGuardHours,
      days,
      peakDay: peakDay ? peakDay.day : null,
      peakMinutes: peakDay ? peakDay.totalMinutes : 0,
      anyPeakFatigue: days.some(function flagged(entry) { return entry.peakFatigue; }),
      totalMinutes: days.reduce(function sumAll(sum, entry) { return sum + entry.totalMinutes; }, 0)
    };
  }

  // === v16: Interactive Mastery Quick-Check & Live Forgetting-Curve Recalibrator ===
  // "Prove Your Readiness". Students chronically overestimate or underestimate how well they
  // know each exam topic. This module adds a compact deterministic calibration diagnostic:
  // the student picks an active exam subject, completes a 3-question rapid concept check
  // (built-in deterministic checks for default preset subjects, transparent self-rated quiz
  // score fallback for custom exams), rates per-topic confidence, and the engine computes
  // exact calibration bias (overconfident / calibrated / underconfident) plus a bounded,
  // deterministic mastery adjustment clamped strictly to valid engine stability bounds.
  // The real optimizer then runs on the adjusted workspace to preview exact before/after
  // expected exam-day recall per exam and overall, and exact study-hours reallocation, while
  // preserving sleep-guard and zero-clash invariants. Nothing here mutates the input
  // workspace; applyCalibration returns a new normalized workspace the caller snapshots for
  // bit-for-bit exact undo.

  const CALIBRATION_BIAS_THRESHOLD = 0.10;
  const CALIBRATION_SENSITIVITY = 0.6;
  const CALIBRATION_MAX_SHIFT = 0.35;
  const CALIBRATION_MAX_STABILITY = 120;
  const CALIBRATION_CLASSIFICATIONS = Object.freeze(["overconfident", "calibrated", "underconfident", "mixed"]);

  // Built-in deterministic concept checks for default preset courses, keyed by course id.
  // Each course has exactly three checks. Every check carries a prompt, four options, the
  // correct answer index, a difficulty weight, and the topicId it tests. Verified recall is
  // the weighted fraction of correct answers, so the score is fully determined by the
  // student's answers. Only topics with at least one linked check are adjusted by calibration.
  function calCheck(prompt, options, answerIndex, weight, topicId) {
    return Object.freeze({ prompt, options: Object.freeze(options), answerIndex, weight, topicId: topicId || null });
  }

  // Expected display names for each built-in concept-check course. When a student renames
  // a course (for example Calculus to French), the built-in questions no longer match the
  // actual syllabus, so the session falls back cleanly to the transparent self-rated quiz
  // instead of asking calculus questions about a French course. Matching is case-insensitive
  // and ignores surrounding whitespace. Tested topic names are also checked: renaming
  // "Limits and continuity" to "French vocabulary" breaks the syllabus match just like
  // renaming the course itself, because the built-in questions no longer describe what
  // the student actually studies under that topic label.
  const CALIBRATION_COURSE_LABELS = Object.freeze({
    calc: "Calculus",
    bio: "Biology",
    history: "History",
    cs: "Computer Science",
    ap_calc: "AP Calculus BC",
    ap_bio: "AP Biology",
    ap_us_history: "AP US History",
    ap_lang: "AP English Language",
    ap_chem: "AP Chemistry",
    calc3: "Calculus III",
    ochem: "Organic Chemistry",
    data_structures: "Data Structures",
    physics: "Physics for Engineers",
    stats: "Statistics",
    spanish: "Spanish Literature",
    econ: "Microeconomics",
    health: "Exercise Science",
    accounting: "Financial Accounting",
    psych: "Cognitive Psychology",
    algebra: "Linear Algebra",
    writing: "Professional Writing",
    physics2: "Physics II",
    literature: "World Literature",
    government: "Government"
  });

  // Expected display names for each tested topic ID within each built-in concept-check
  // course. Only topic IDs that at least one built-in question links to are listed;
  // untested topics are never adjusted by calibration, so their names do not affect the
  // syllabus match. A renamed tested topic (for example "Limits and continuity" becoming
  // "French vocabulary") breaks the match and falls back to the self-rated quiz, because
  // the built-in questions no longer describe what the student studies under that label.
  const CALIBRATION_TOPIC_LABELS = Object.freeze({
    calc: Object.freeze({ calc_limits: "Limits and continuity", calc_integrals: "Integration" }),
    bio: Object.freeze({ bio_cells: "Cell structure", bio_genetics: "Genetics", bio_systems: "Body systems" }),
    history: Object.freeze({ hist_sources: "Source analysis", hist_eras: "Era comparison" }),
    cs: Object.freeze({ cs_complexity: "Algorithm complexity", cs_recursion: "Recursion", cs_data: "Data structures" }),
    ap_calc: Object.freeze({ applications: "Applications of derivatives", series: "Infinite series" }),
    ap_bio: Object.freeze({ cellular: "Cellular energetics", genetics: "Heredity and gene expression" }),
    ap_us_history: Object.freeze({ periods: "Period synthesis" }),
    ap_lang: Object.freeze({ rhetoric: "Rhetorical analysis", argument: "Argument essays", synthesis: "Synthesis sources" }),
    ap_chem: Object.freeze({ acids: "Acids and bases", equilibrium: "Equilibrium systems", thermo: "Thermodynamics" }),
    calc3: Object.freeze({ partial: "Partial derivatives", multiple: "Multiple integrals", vector: "Vector calculus" }),
    ochem: Object.freeze({ mechanisms: "Reaction mechanisms", spectroscopy: "Spectroscopy", stereochem: "Stereochemistry" }),
    data_structures: Object.freeze({ trees: "Balanced trees", hashing: "Hashing and amortization", heaps: "Heaps and priority queues" }),
    physics: Object.freeze({ fields: "Electric fields", circuits: "Circuits" }),
    stats: Object.freeze({ inference: "Inference intervals" }),
    spanish: Object.freeze({ grammar: "Advanced grammar" }),
    econ: Object.freeze({ markets: "Market structures", elasticity: "Elasticity" }),
    health: Object.freeze({ physiology: "Exercise physiology" }),
    accounting: Object.freeze({ ledgers: "Ledgers and adjusting entries", statements: "Financial statements" }),
    psych: Object.freeze({ memory: "Memory systems" }),
    algebra: Object.freeze({ eigen: "Eigenvalues and eigenvectors", spaces: "Vector spaces" }),
    writing: Object.freeze({ reports: "Report structure", editing: "Editing for clarity" }),
    physics2: Object.freeze({ magnetism: "Magnetic fields", circuits: "Circuits and resistance" }),
    literature: Object.freeze({ poetry: "Poetry close reading", tragedy: "Tragedy and epic" }),
    government: Object.freeze({ constitution: "Constitutional principles", courts: "Landmark court cases" })
  });

  // Returns true when the course still carries its expected display name, every tested
  // topic still carries its expected display name for the built-in concept checks, AND every
  // topic ID referenced by those checks still exists in the course. A renamed course, a
  // renamed tested topic, or a deleted/replaced tested topic breaks the match, and the
  // session falls back to the self-rated quiz rather than asking off-syllabus questions
  // or scoring against absent topic IDs.
  function syllabusLabelsMatch(course, checks) {
    const expectedName = Object.hasOwn(CALIBRATION_COURSE_LABELS, course.id) ? CALIBRATION_COURSE_LABELS[course.id] : null;
    if (!expectedName) {
      return false;
    }
    const normalize = function norm(text) { return String(text || "").trim().toLowerCase(); };
    if (normalize(course.name) !== normalize(expectedName)) {
      return false;
    }
    // v21 P1-1: every topic ID referenced by the built-in checks must still exist in the
    // course. If a tested topic was deleted or its ID replaced, the questions no longer
    // match the actual syllabus and we must fall back to the self-rated quiz.
    if (checks) {
      const courseTopicIds = new Set(course.topics.map(function topicId(topic) { return topic.id; }));
      const allReferencedIdsPresent = checks.every(function referencedIdExists(check) {
        if (!check.topicId) {
          return true;
        }
        return courseTopicIds.has(check.topicId);
      });
      if (!allReferencedIdsPresent) {
        return false;
      }
    }
    const expectedTopics = Object.hasOwn(CALIBRATION_TOPIC_LABELS, course.id) ? CALIBRATION_TOPIC_LABELS[course.id] : null;
    if (!expectedTopics) {
      return true;
    }
    return course.topics.every(function topicNameMatches(topic) {
      if (!Object.hasOwn(expectedTopics, topic.id)) {
        return true;
      }
      return normalize(topic.name) === normalize(expectedTopics[topic.id]);
    });
  }

  const CALIBRATION_CHECKS = Object.freeze({
    // study_pod_four (default preset)
    calc: Object.freeze([
      calCheck("The limit of (sin x)/x as x approaches 0 is...", ["1", "0", "Infinity", "Undefined"], 0, 1, "calc_limits"),
      calCheck("What is the integral of 2x dx?", ["2x^2 + C", "x^2 + C", "x + C", "2 + C"], 1, 2, "calc_integrals"),
      calCheck("A function is continuous at a point when...", ["the limit exists and equals the function value", "the derivative equals zero", "the function is increasing", "the second derivative exists"], 0, 2, "calc_limits")
    ]),
    bio: Object.freeze([
      calCheck("Which organelle is the primary site of ATP production?", ["Nucleus", "Mitochondrion", "Ribosome", "Golgi apparatus"], 1, 1, "bio_cells"),
      calCheck("In DNA, adenine always pairs with...", ["Guanine", "Cytosine", "Thymine", "Uracil"], 2, 2, "bio_genetics"),
      calCheck("Which body system transports oxygen throughout the body?", ["Circulatory system", "Digestive system", "Skeletal system", "Nervous system"], 0, 2, "bio_systems")
    ]),
    history: Object.freeze([
      calCheck("A primary source is...", ["A firsthand account from the time period", "A textbook summary", "A modern documentary", "An encyclopedia entry"], 0, 1, "hist_sources"),
      calCheck("Which event is widely credited with triggering World War I?", ["The Treaty of Versailles", "The assassination of Archduke Franz Ferdinand", "The Russian Revolution", "The invasion of Poland"], 1, 2, "hist_eras"),
      calCheck("Comparing two historical eras requires...", ["Ignoring context", "Memorizing dates only", "Identifying continuities and changes", "Focusing on one country"], 2, 2, "hist_eras")
    ]),
    cs: Object.freeze([
      calCheck("What is the time complexity of binary search on a sorted array?", ["O(log n)", "O(n)", "O(n log n)", "O(1)"], 0, 1, "cs_complexity"),
      calCheck("A recursive function must have...", ["A loop", "A base case", "A global variable", "A return type of void"], 1, 2, "cs_recursion"),
      calCheck("A stack follows which ordering principle?", ["First in, first out", "Random access", "Last in, first out", "Priority order"], 2, 2, "cs_data")
    ]),
    // ap_finals_crunch
    ap_calc: Object.freeze([
      calCheck("L'Hopital's Rule applies when a limit has the form...", ["0/0 or infinity/infinity", "1/0", "0 times infinity always", "Any fraction"], 0, 1, "applications"),
      calCheck("The series sum of 1/n^2 from n=1 to infinity...", ["Diverges", "Converges", "Oscillates", "Is undefined"], 1, 2, "series"),
      calCheck("In related rates problems, you differentiate with respect to...", ["x only", "The radius only", "Area only", "Time"], 3, 2, "applications")
    ]),
    ap_bio: Object.freeze([
      calCheck("Enzymes speed up reactions by...", ["Raising activation energy", "Changing the products", "Lowering activation energy", "Being consumed"], 2, 1, "cellular"),
      calCheck("The light-dependent reactions of photosynthesis occur in the...", ["Thylakoid membrane", "Stroma", "Cytoplasm", "Mitochondria"], 0, 2, "cellular"),
      calCheck("Hardy-Weinberg equilibrium requires...", ["No mutation, migration, or selection", "Small population size", "Assortative mating", "High mutation rate"], 0, 2, "genetics")
    ]),
    ap_us_history: Object.freeze([
      calCheck("The Louisiana Purchase (1803) doubled the size of...", ["Spain", "France", "Mexico", "The United States"], 3, 1, "periods"),
      calCheck("Which amendment abolished slavery in the United States?", ["14th", "13th", "15th", "19th"], 1, 2, "periods"),
      calCheck("The New Deal was a response to...", ["World War I", "The Cold War", "The Oil Crisis", "The Great Depression"], 3, 2, "periods")
    ]),
    ap_lang: Object.freeze([
      calCheck("The rhetorical triangle consists of...", ["Past, present, future", "Ethos, pathos, logos", "Intro, body, conclusion", "Fact, opinion, bias"], 1, 1, "rhetoric"),
      calCheck("A straw man fallacy involves...", ["Attacking the person", "Misrepresenting the opponent's argument", "Using emotional appeals", "Citing false authorities"], 1, 2, "argument"),
      calCheck("A synthesis essay requires you to...", ["Write only from personal experience", "Summarize one source", "Avoid all citations", "Combine multiple sources into an argument"], 3, 2, "synthesis")
    ]),
    ap_chem: Object.freeze([
      calCheck("A solution with pH 3 is...", ["Basic", "Neutral", "Buffered", "Acidic"], 3, 1, "acids"),
      calCheck("Le Chatelier's Principle predicts that a system at equilibrium...", ["Never changes", "Always shifts right", "Stops reacting", "Shifts to counteract a disturbance"], 3, 2, "equilibrium"),
      calCheck("The first law of thermodynamics states that energy...", ["Can be created", "Can be destroyed", "Is conserved", "Always increases"], 2, 2, "thermo")
    ]),
    // stem_midterms
    calc3: Object.freeze([
      calCheck("A partial derivative measures change with respect to...", ["All variables at once", "Time only", "Area only", "One variable while holding others constant"], 3, 1, "partial"),
      calCheck("A double integral over a region computes...", ["Volume under a surface", "Arc length", "Curve direction", "A single point"], 0, 2, "multiple"),
      calCheck("The gradient of a scalar field points in the direction of...", ["Steepest decrease", "Steepest increase", "No change", "The origin"], 1, 2, "vector")
    ]),
    ochem: Object.freeze([
      calCheck("An SN2 reaction proceeds in...", ["Two steps with a carbocation", "Three steps", "One concerted step", "No steps"], 2, 1, "mechanisms"),
      calCheck("IR spectroscopy identifies...", ["Molecular weight", "Functional groups", "Exact mass", "Optical rotation"], 1, 2, "spectroscopy"),
      calCheck("A stereocenter (chiral center) is a carbon with...", ["Two identical groups", "Four different groups", "A double bond", "No hydrogens"], 1, 2, "stereochem")
    ]),
    data_structures: Object.freeze([
      calCheck("In-order traversal of a binary search tree visits nodes in...", ["Random order", "Sorted order", "Reverse sorted order", "Level order"], 1, 1, "trees"),
      calCheck("A hash table resolves collisions using...", ["Sorting", "Recursion", "Binary search", "Chaining or open addressing"], 3, 2, "hashing"),
      calCheck("In a max-heap, every parent node is...", ["Larger than or equal to its children", "Smaller than its children", "Equal to its children", "A leaf"], 0, 2, "heaps")
    ]),
    physics: Object.freeze([
      calCheck("Newton's second law states F equals...", ["mv", "ma", "m/a", "m + a"], 1, 1, "fields"),
      calCheck("Ohm's law relates voltage, current, and...", ["Resistance", "Power", "Charge", "Capacitance"], 0, 2, "circuits"),
      calCheck("In an isolated system, total energy is...", ["Always increasing", "Conserved", "Always decreasing", "Zero"], 1, 2, "fields")
    ]),
    // student_athlete
    stats: Object.freeze([
      calCheck("A p-value represents the probability of...", ["The null hypothesis being true", "The alternative being true", "Making a Type II error", "Observing data this extreme if the null is true"], 3, 1, "inference"),
      calCheck("Correlation between two variables proves...", ["Association, not causation", "Causation", "Nothing", "Exact prediction"], 0, 2, "inference"),
      calCheck("Standard deviation measures...", ["Central tendency", "Sample size", "Skewness only", "Spread of data around the mean"], 3, 2, "inference")
    ]),
    spanish: Object.freeze([
      calCheck("The subjunctive mood often expresses...", ["Certainty", "Doubt, desire, or hypothesis", "Past completed actions", "Commands only"], 1, 1, "grammar"),
      calCheck("'Ser' versus 'estar' distinguishes...", ["Singular from plural", "Formal from informal", "Permanent from temporary states", "Male from female"], 2, 2, "grammar"),
      calCheck("A direct object pronoun replaces...", ["The verb", "The subject", "An adjective", "The direct object noun"], 3, 2, "grammar")
    ]),
    econ: Object.freeze([
      calCheck("When demand rises and supply is unchanged, equilibrium price...", ["Falls", "Stays the same", "Rises", "Becomes zero"], 2, 1, "markets"),
      calCheck("Opportunity cost is...", ["Money spent", "Total revenue", "The value of the next best alternative forgone", "Fixed cost"], 2, 2, "elasticity"),
      calCheck("Price elasticity of demand measures...", ["Supplier profit", "Government revenue", "Production cost", "Responsiveness of quantity demanded to price changes"], 3, 2, "elasticity")
    ]),
    health: Object.freeze([
      calCheck("The immediate energy system for a 100m sprint is...", ["ATP-PC (phosphagen) system", "Oxidative phosphorylation", "Glycolysis only", "Fat oxidation"], 0, 1, "physiology"),
      calCheck("Type I muscle fibers are...", ["Fast-twitch and fatigable", "Only in cardiac muscle", "Non-contractile", "Slow-twitch and fatigue-resistant"], 3, 2, "physiology"),
      calCheck("VO2 max measures...", ["Lung volume", "Heart rate", "Blood pressure", "Maximal oxygen uptake during exercise"], 3, 2, "physiology")
    ]),
    // commuter_part_time
    accounting: Object.freeze([
      calCheck("Double-entry bookkeeping means every transaction affects...", ["One account", "At least two accounts", "Only assets", "Only liabilities"], 1, 1, "ledgers"),
      calCheck("Accrual accounting records revenue when...", ["Cash is received", "The fiscal year ends", "It is earned", "The invoice is printed"], 2, 2, "statements"),
      calCheck("The fundamental accounting equation is...", ["Assets = Liabilities - Equity", "Revenue = Expenses", "Assets = Liabilities + Equity", "Cash = Profit"], 2, 2, "statements")
    ]),
    psych: Object.freeze([
      calCheck("Classical conditioning pairs a neutral stimulus with...", ["A punishment", "A reward only", "An unconditioned stimulus", "Nothing"], 2, 1, "memory"),
      calCheck("Short-term (working) memory capacity is roughly...", ["7 plus or minus 2 items", "Unlimited", "1 item", "1000 items"], 0, 2, "memory"),
      calCheck("Cognitive dissonance is the discomfort from...", ["Too much sleep", "Loud noises", "Physical pain", "Holding conflicting beliefs or actions"], 3, 2, "memory")
    ]),
    algebra: Object.freeze([
      calCheck("The determinant of a 2x2 matrix [[a,b],[c,d]] is...", ["a+b+c+d", "ad - bc", "ac - bd", "a*d + b*c"], 1, 1, "eigen"),
      calCheck("A vector space must be closed under...", ["Only addition", "Only multiplication", "Addition and scalar multiplication", "Division"], 2, 2, "spaces"),
      calCheck("Linearly independent vectors means...", ["All are zero", "They are all parallel", "No vector is a linear combination of the others", "They span only a line"], 2, 2, "spaces")
    ]),
    writing: Object.freeze([
      calCheck("A thesis statement should be...", ["A question", "A quotation", "A summary of the conclusion", "A clear, arguable claim"], 3, 1, "reports"),
      calCheck("Active voice means...", ["The subject performs the action", "The object performs the action", "There is no verb", "The sentence is passive"], 0, 2, "editing"),
      calCheck("In-text citations typically include...", ["Author and year or page number", "Only the title", "The URL only", "No information"], 0, 2, "reports")
    ]),
    // sleep_first_recovery
    physics2: Object.freeze([
      calCheck("Faraday's law relates a changing magnetic flux to...", ["Induced EMF", "Resistance", "Charge", "Mass"], 0, 1, "magnetism"),
      calCheck("Capacitance is measured in...", ["Farads", "Henries", "Teslas", "Ohms"], 0, 2, "circuits"),
      calCheck("The Lorentz force on a moving charge in a magnetic field is...", ["Always zero", "Perpendicular to both velocity and field", "Parallel to velocity", "Independent of charge"], 1, 2, "magnetism")
    ]),
    literature: Object.freeze([
      calCheck("Iambic pentameter has...", ["Five stressed syllables", "No rhythm", "Exactly eight lines", "Ten syllables in five iambic feet"], 3, 1, "poetry"),
      calCheck("An unreliable narrator is one who...", ["Never speaks", "Is always the hero", "Cannot be fully trusted to tell the truth", "Only appears in poetry"], 2, 2, "tragedy"),
      calCheck("Symbolism in literature uses objects or events to represent...", ["Only themselves", "The author's biography", "Deeper abstract ideas", "Historical dates"], 2, 2, "poetry")
    ]),
    government: Object.freeze([
      calCheck("Checks and balances ensure that...", ["One branch holds all power", "The president controls courts", "States override federal law", "Each branch can limit the others"], 3, 1, "constitution"),
      calCheck("Judicial review is the power to...", ["Write legislation", "Veto bills", "Declare laws unconstitutional", "Command the military"], 2, 2, "courts"),
      calCheck("Federalism divides power between...", ["Two presidents", "Courts and Congress only", "National and state governments", "Political parties"], 2, 2, "constitution")
    ]),
  });


  function calibrationClassificationForBias(bias) {
    if (bias > CALIBRATION_BIAS_THRESHOLD) {
      return "overconfident";
    }
    if (bias < -CALIBRATION_BIAS_THRESHOLD) {
      return "underconfident";
    }
    return "calibrated";
  }

  // Exact calibration bias for one topic: positive means the student overestimates their
  // recall (overconfident), negative means they underestimate it (underconfident), and a
  // value within +/- CALIBRATION_BIAS_THRESHOLD of zero counts as calibrated.
  function computeCalibrationBias(selfConfidence, verifiedRecall) {
    if (!finiteNumber(selfConfidence) || selfConfidence < 0 || selfConfidence > 1) {
      throw new RangeError("selfConfidence must be in the range 0..1");
    }
    if (!finiteNumber(verifiedRecall) || verifiedRecall < 0 || verifiedRecall > 1) {
      throw new RangeError("verifiedRecall must be in the range 0..1");
    }
    const bias = round(selfConfidence - verifiedRecall, 6);
    return {
      bias,
      classification: calibrationClassificationForBias(bias),
      selfConfidence: round(selfConfidence, 6),
      verifiedRecall: round(verifiedRecall, 6)
    };
  }

  // Bounded deterministic mastery adjustment. Overconfidence (positive bias) lowers the
  // topic's initial stability because actual mastery is weaker than the student believes;
  // underconfidence (negative bias) raises it. The proportional shift is capped at
  // CALIBRATION_MAX_SHIFT and the result is clamped strictly to the engine's valid stability
  // bounds [MIN_STABILITY_DAYS, CALIBRATION_MAX_STABILITY], matching workspace validation.
  function computeMasteryAdjustment(currentStability, bias) {
    if (!finiteNumber(currentStability) || currentStability <= 0) {
      throw new RangeError("currentStability must be a finite positive number");
    }
    if (!finiteNumber(bias) || bias < -1 || bias > 1) {
      throw new RangeError("bias must be in the range -1..1");
    }
    const rawShift = -bias * CALIBRATION_SENSITIVITY;
    const shift = clamp(rawShift, -CALIBRATION_MAX_SHIFT, CALIBRATION_MAX_SHIFT);
    const unclamped = currentStability * (1 + shift);
    const adjustedStability = round(clamp(unclamped, MIN_STABILITY_DAYS, CALIBRATION_MAX_STABILITY), 6);
    return {
      currentStability: round(currentStability, 6),
      adjustedStability,
      shift: round(shift, 6),
      rawShift: round(rawShift, 6),
      clamped: Math.abs(adjustedStability - unclamped) > EPSILON,
      delta: round(adjustedStability - currentStability, 6)
    };
  }

  // Safe lookup for built-in concept checks. Uses Object.hasOwn so a course id such as
  // "toString" or "constructor" never resolves to an inherited Object.prototype member.
  function builtinChecksFor(courseId) {
    return Object.hasOwn(CALIBRATION_CHECKS, courseId) ? CALIBRATION_CHECKS[courseId] : null;
  }

  // Courses in the workspace that can be calibrated, in stable order. A course is a "default
  // subject" when its id has built-in concept checks; anything else uses the transparent
  // self-rated quiz score fallback.
  function listCalibrationCourses(inputWorkspace) {
    const workspace = normalizeWorkspace(inputWorkspace);
    return workspace.courses.map(function describeCourse(course) {
      const checks = builtinChecksFor(course.id);
      // A renamed course, edited topic name, or deleted/replaced tested topic breaks the
      // syllabus match, so the built-in checks no longer apply and the course falls back
      // to the self-rated quiz.
      const syllabusIntact = checks ? syllabusLabelsMatch(course, checks) : false;
      const effectiveChecks = syllabusIntact ? checks : null;
      return {
        courseId: course.id,
        courseName: course.name,
        examDay: course.examDay,
        topicCount: course.topics.length,
        hasBuiltinChecks: Boolean(effectiveChecks),
        checkCount: effectiveChecks ? effectiveChecks.length : 0,
        topics: course.topics.map(function describeTopic(topic) {
          return {
            topicId: topic.id,
            topicName: topic.name,
            difficulty: topic.difficulty,
            currentStability: topic.stability
          };
        })
      };
    });
  }

  // Builds the interactive calibration session for one course: the concept checks (or the
  // custom-exam fallback flag) plus every topic with its current stability so the UI can
  // render confidence sliders.
  function buildCalibrationSession(inputWorkspace, courseId) {
    const workspace = normalizeWorkspace(inputWorkspace);
    const course = workspace.courses.find(function findCourse(item) { return item.id === courseId; });
    if (!course) {
      throw new RangeError("unknown course id " + courseId);
    }
    const checks = builtinChecksFor(course.id);
    // Syllabus binding: if the course or any tested topic was renamed, deleted, or had its
    // ID replaced, the built-in questions no longer match the actual syllabus. Fall back
    // to the self-rated quiz.
    const syllabusIntact = checks ? syllabusLabelsMatch(course, checks) : false;
    const effectiveChecks = syllabusIntact ? checks : null;
    // For built-in checks, only topics with a linked question that still exists in the
    // course are tested. For custom exams (no built-in checks), the self-rated quiz score
    // applies course-wide, so every topic counts as tested.
    const testedTopicIds = effectiveChecks
      ? Array.from(new Set(effectiveChecks.map(function linkTopic(check) { return check.topicId; }).filter(Boolean).filter(function existsInCourse(topicId) {
          return course.topics.some(function hasTopic(topic) { return topic.id === topicId; });
        })))
      : course.topics.map(function allTested(topic) { return topic.id; });
    return {
      courseId: course.id,
      courseName: course.name,
      examDay: course.examDay,
      hasBuiltinChecks: Boolean(effectiveChecks),
      testedTopicIds,
      checks: effectiveChecks ? effectiveChecks.map(function publicCheck(check, index) {
        return {
          index,
          prompt: check.prompt,
          options: check.options.slice(),
          weight: check.weight,
          topicId: check.topicId || null
        };
      }) : [],
      topics: course.topics.map(function sessionTopic(topic) {
        return {
          topicId: topic.id,
          topicName: topic.name,
          difficulty: topic.difficulty,
          currentStability: topic.stability,
          weight: topic.weight,
          tested: testedTopicIds.includes(topic.id)
        };
      })
    };
  }

  // Scores the 3 concept-check answers into a verified recall in 0..1. Each correct answer
  // contributes its difficulty weight; the verified recall is the weighted fraction correct.
  // Answers must be an array of option indexes (0..3) with one entry per check.
  function scoreConceptChecks(courseId, answers) {
    const checks = builtinChecksFor(courseId);
    if (!checks) {
      throw new RangeError("no built-in concept checks for course " + courseId);
    }
    if (!Array.isArray(answers) || answers.length !== checks.length) {
      throw new RangeError("answers must be an array of " + checks.length + " option indexes");
    }
    let earned = 0;
    let total = 0;
    const detail = checks.map(function scoreCheck(check, index) {
      const answer = answers[index];
      if (!Number.isInteger(answer) || answer < 0 || answer >= check.options.length) {
        throw new RangeError("answers[" + index + "] must be an option index in 0.." + (check.options.length - 1));
      }
      const correct = answer === check.answerIndex;
      total += check.weight;
      if (correct) {
        earned += check.weight;
      }
      return { index, correct, weight: check.weight, answerIndex: check.answerIndex, topicId: check.topicId || null };
    });
    // Per-topic verified recall: for each tested topic, the weighted fraction of correct
    // answers on checks linked to that topic. Untested topics have no entry here.
    const topicScores = new Map();
    detail.forEach(function accumulateTopic(item) {
      if (!item.topicId) {
        return;
      }
      const entry = topicScores.get(item.topicId) || { earned: 0, total: 0 };
      entry.total += item.weight;
      if (item.correct) {
        entry.earned += item.weight;
      }
      topicScores.set(item.topicId, entry);
    });
    const perTopicRecall = Object.create(null);
    topicScores.forEach(function finalizeTopic(entry, topicId) {
      perTopicRecall[topicId] = entry.total > 0 ? round(entry.earned / entry.total, 6) : 0;
    });
    return {
      verifiedRecall: total > 0 ? round(earned / total, 6) : 0,
      correctCount: detail.filter(function isCorrect(item) { return item.correct; }).length,
      checkCount: checks.length,
      detail,
      perTopicRecall
    };
  }

  // Validates and normalizes the student's calibration responses. For default subjects the
  // verified recall comes from scoreConceptChecks; for custom exams it falls back to the
  // transparent self-rated quiz score (0..1). Per-topic confidence ratings are required for
  // every topic in the course.
  function normalizeCalibrationResponses(session, responses) {
    if (!isPlainObject(responses)) {
      throw new TypeError("responses must be an object");
    }
    let verifiedRecall;
    let verifiedSource;
    let conceptDetail = null;
    let perTopicRecall = null;
    if (session.hasBuiltinChecks) {
      const scored = scoreConceptChecks(session.courseId, responses.conceptAnswers);
      verifiedRecall = scored.verifiedRecall;
      verifiedSource = "builtin_concept_checks";
      conceptDetail = scored.detail;
      perTopicRecall = scored.perTopicRecall;
    } else {
      const quiz = responses.selfQuizScore;
      if (!finiteNumber(quiz) || quiz < 0 || quiz > 1) {
        throw new RangeError("selfQuizScore must be in the range 0..1 for custom exams");
      }
      verifiedRecall = round(quiz, 6);
      verifiedSource = "self_rated_quiz";
      // Custom exams apply the self-rated score to every topic (no per-topic binding).
      perTopicRecall = Object.create(null);
      session.topics.forEach(function mapAllTopics(topic) {
        perTopicRecall[topic.topicId] = round(quiz, 6);
      });
    }
    const confidence = responses.topicConfidence;
    if (!isPlainObject(confidence)) {
      throw new TypeError("topicConfidence must be an object keyed by topic id");
    }
    const topicConfidence = session.topics.map(function readConfidence(topic) {
      const value = Object.hasOwn(confidence, topic.topicId) ? confidence[topic.topicId] : undefined;
      if (!finiteNumber(value) || value < 0 || value > 1) {
        throw new RangeError("topicConfidence." + topic.topicId + " must be in the range 0..1");
      }
      return { topicId: topic.topicId, confidence: round(value, 6) };
    });
    return { verifiedRecall, verifiedSource, conceptDetail, perTopicRecall, topicConfidence };
  }

  // Scores a full calibration session: per-topic calibration bias, classification, and the
  // bounded mastery adjustment for each topic, plus the overall course-level bias.
  function scoreCalibration(inputWorkspace, courseId, responses) {
    const workspace = normalizeWorkspace(inputWorkspace);
    const session = buildCalibrationSession(workspace, courseId);
    const normalized = normalizeCalibrationResponses(session, responses);
    const course = workspace.courses.find(function findCourse(item) { return item.id === courseId; });
    const topicResults = session.topics.map(function scoreTopic(topic, index) {
      const confidenceEntry = normalized.topicConfidence[index];
      // Scoped calibration: only topics with at least one linked concept check are adjusted.
      // Untested topics keep their exact current stability (zero delta, "calibrated").
      if (!topic.tested) {
        return {
          topicId: topic.topicId,
          topicName: topic.topicName,
          difficulty: topic.difficulty,
          weight: topic.weight,
          tested: false,
          selfConfidence: confidenceEntry.confidence,
          verifiedRecall: null,
          bias: 0,
          classification: "calibrated",
          currentStability: round(topic.currentStability, 6),
          adjustedStability: round(topic.currentStability, 6),
          stabilityShift: 0,
          stabilityDelta: 0,
          clamped: false
        };
      }
      // Tested topics use their own per-topic verified recall when available, falling back
      // to the course-level verified recall. Object.hasOwn guards against prototype keys.
      const topicVerifiedRecall = normalized.perTopicRecall && Object.hasOwn(normalized.perTopicRecall, topic.topicId) && normalized.perTopicRecall[topic.topicId] != null
        ? normalized.perTopicRecall[topic.topicId]
        : normalized.verifiedRecall;
      const biasResult = computeCalibrationBias(confidenceEntry.confidence, topicVerifiedRecall);
      const adjustment = computeMasteryAdjustment(topic.currentStability, biasResult.bias);
      return {
        topicId: topic.topicId,
        topicName: topic.topicName,
        difficulty: topic.difficulty,
        weight: topic.weight,
        tested: true,
        selfConfidence: biasResult.selfConfidence,
        verifiedRecall: biasResult.verifiedRecall,
        bias: biasResult.bias,
        classification: biasResult.classification,
        currentStability: adjustment.currentStability,
        adjustedStability: adjustment.adjustedStability,
        stabilityShift: adjustment.shift,
        stabilityDelta: adjustment.delta,
        clamped: adjustment.clamped
      };
    });
    // Overall bias is computed over tested topics only; untested topics carry zero bias.
    const testedResults = topicResults.filter(function isTested(t) { return t.tested; });
    const weightTotal = testedResults.reduce(function sumWeight(sum, topic) { return sum + topic.weight; }, 0);
    const overallBias = weightTotal > 0
      ? round(testedResults.reduce(function sumBias(sum, topic) { return sum + topic.bias * topic.weight; }, 0) / weightTotal, 6)
      : 0;
    // Mean Absolute Error reports the typical size of a confidence error regardless of
    // direction. Signed bias alone can cancel: a +50pt overestimate on one topic and a
    // -50pt underestimate on another average to ~0 ("calibrated") while both errors are
    // large. MAE exposes that, and the mixed-evidence flag marks it honestly.
    const meanAbsoluteError = weightTotal > 0
      ? round(testedResults.reduce(function sumAbs(sum, topic) { return sum + Math.abs(topic.bias) * topic.weight; }, 0) / weightTotal, 6)
      : 0;
    const mixedEvidence = meanAbsoluteError > CALIBRATION_BIAS_THRESHOLD && Math.abs(overallBias) <= CALIBRATION_BIAS_THRESHOLD;
    const overallClassification = mixedEvidence ? "mixed" : calibrationClassificationForBias(overallBias);
    return {
      courseId: session.courseId,
      courseName: session.courseName,
      examDay: session.examDay,
      hasBuiltinChecks: session.hasBuiltinChecks,
      verifiedSource: normalized.verifiedSource,
      verifiedRecall: normalized.verifiedRecall,
      conceptDetail: normalized.conceptDetail,
      topicResults,
      overallBias,
      meanAbsoluteError,
      mixedEvidence,
      overallClassification,
      overconfidentCount: testedResults.filter(function isOver(t) { return t.classification === "overconfident"; }).length,
      underconfidentCount: testedResults.filter(function isUnder(t) { return t.classification === "underconfident"; }).length,
      calibratedCount: testedResults.filter(function isCal(t) { return t.classification === "calibrated"; }).length,
      untestedCount: topicResults.filter(function isUntested(t) { return !t.tested; }).length
    };
  }

  // Applies the scored calibration adjustments to a deep copy of the workspace and returns
  // the re-validated normalized result. Pure: the input workspace is never mutated.
  // Identical repeated submissions are detected by a deterministic fingerprint stored in
  // workspace meta; re-submitting the same course and responses returns the workspace
  // unchanged instead of compounding the stability adjustment indefinitely.
  function buildCalibratedWorkspace(inputWorkspace, courseId, responses) {
    const workspace = normalizeWorkspace(inputWorkspace);
    const scored = scoreCalibration(workspace, courseId, responses);
    // Fingerprint ASSESSED evidence only: the concept-check answers (or self-rated quiz
    // score) plus the confidence ratings for TESTED topics. Untested topics are never
    // adjusted by calibration, so changing only an untested topic's confidence must not
    // produce a different fingerprint and must never grant a second mastery increase.
    const session = buildCalibrationSession(workspace, courseId);
    const testedTopicIds = new Set(session.testedTopicIds);
    const assessedConfidence = Object.create(null);
    if (responses && isPlainObject(responses.topicConfidence)) {
      session.topics.forEach(function pickTested(topic) {
        if (testedTopicIds.has(topic.topicId) && Object.hasOwn(responses.topicConfidence, topic.topicId)) {
          assessedConfidence[topic.topicId] = responses.topicConfidence[topic.topicId];
        }
      });
    }
    const assessedEvidence = session.hasBuiltinChecks
      ? { conceptAnswers: responses.conceptAnswers, topicConfidence: assessedConfidence }
      : { selfQuizScore: responses.selfQuizScore, topicConfidence: assessedConfidence };
    const fingerprint = courseId + ":" + stableHash(canonicalJSONStringify(assessedEvidence));
    const priorFingerprints = typeof workspace.meta.calibrationFingerprints === "string"
      ? workspace.meta.calibrationFingerprints.split(",").filter(Boolean)
      : [];
    if (priorFingerprints.includes(fingerprint)) {
      // Already applied: return the workspace unchanged with a flag the UI can surface.
      return { workspace, scored, alreadyApplied: true };
    }
    const next = JSON.parse(JSON.stringify(workspace));
    const course = next.courses.find(function findCourse(item) { return item.id === courseId; });
    if (!course) {
      throw new RangeError("unknown course id " + courseId);
    }
    scored.topicResults.forEach(function applyAdjustment(result) {
      // Only tested topics with an actual stability change are written back.
      // Untested topics keep their exact original stability.
      if (!result.tested || result.stabilityDelta === 0) {
        return;
      }
      const topic = course.topics.find(function findTopic(item) { return item.id === result.topicId; });
      if (topic) {
        topic.stability = result.adjustedStability;
      }
    });
    // Record the fingerprint so an identical re-submission is detected and skipped. Bound
    // the stored history by ACTUAL ENCODED LENGTH, not entry count: workspace meta strings
    // are validated at 240 characters, so trimming by count alone lets 11+ long course ids
    // overflow the limit and lock the course out of calibration. Keep the newest entries
    // that fit within a safe budget under the 240-character ceiling.
    const FINGERPRINT_HISTORY_CHAR_BUDGET = 200;
    const nextFingerprints = priorFingerprints.concat([fingerprint]);
    while (nextFingerprints.length > 1 && nextFingerprints.join(",").length > FINGERPRINT_HISTORY_CHAR_BUDGET) {
      nextFingerprints.shift();
    }
    next.meta.calibrationFingerprints = nextFingerprints.join(",");
    const validation = validateWorkspace(next);
    if (!validation.valid) {
      throw new Error("calibrated workspace failed validation: " + validation.errors.join("; "));
    }
    return { workspace: validation.workspace, scored, alreadyApplied: false };
  }

  // Per-course study minutes from a schedule result, keyed by course id.
  function courseMinutesById(scheduleResult) {
    const map = new Map();
    scheduleResult.blocks.forEach(function accumulate(block) {
      if (block.history) {
        return;
      }
      map.set(block.courseId, (map.get(block.courseId) || 0) + block.minutes);
    });
    return map;
  }

  // Per-topic study minutes from a schedule result, keyed by "courseId::topicId".
  function topicMinutesById(scheduleResult) {
    const map = new Map();
    scheduleResult.blocks.forEach(function accumulate(block) {
      if (block.history) {
        return;
      }
      const key = block.courseId + "::" + block.topicId;
      map.set(key, (map.get(key) || 0) + block.minutes);
    });
    return map;
  }

  // Compact before/after recall summary for the calibration proof, at the same one-decimal
  // precision the metric cards show, plus per-course expected exam-day recall.
  function calibrationPlanSummary(scheduleResult) {
    return {
      examRecallPercent: round(scheduleResult.metrics.examRecallPercent, 1),
      worstTopicRecallPercent: round(scheduleResult.metrics.worstTopicRecallPercent, 1),
      totalMinutes: scheduleResult.metrics.totalMinutes,
      totalBlocks: scheduleResult.metrics.totalBlocks,
      sleepCompliancePercent: round(scheduleResult.metrics.sleepCompliancePercent, 1),
      courses: scheduleResult.courseOutcomes.map(function courseSummary(course) {
        return {
          courseId: course.id,
          courseName: course.name,
          examDay: course.examDay,
          recallPercent: round(course.recall * 100, 1),
          targetPercent: round(course.targetRecall * 100, 1)
        };
      })
    };
  }

  // Runs the real deterministic optimizer on the current workspace and on the calibrated
  // copy, so every before/after delta is exact optimizer output. Returns the per-exam and
  // overall expected exam-day recall before and after, the exact study-hours reallocation
  // per course and per tested topic (factual minute movements; the optimizer may shift time
  // between topics for many reasons and a negative delta does not imply mastery),
  // and proof that the sleep-guard and zero-clash invariants still hold. The returned
  // calibratedWorkspace is what Apply Calibration commits; the caller snapshots the prior
  // workspace for bit-for-bit exact undo.
  function simulateCalibration(inputWorkspace, courseId, responses, strategy) {
    const workspace = normalizeWorkspace(inputWorkspace);
    const chosenStrategy = strategy || "spaced_optimal";
    if (!["spaced_optimal", "cram_last_minute", "equal_time"].includes(chosenStrategy)) {
      throw new RangeError("strategy must be spaced_optimal, cram_last_minute, or equal_time");
    }
    const built = buildCalibratedWorkspace(workspace, courseId, responses);
    const scored = built.scored;
    const alreadyApplied = built.alreadyApplied === true;
    const before = scheduleWorkspace(workspace, chosenStrategy);
    const after = scheduleWorkspace(built.workspace, chosenStrategy);
    const beforeSummary = calibrationPlanSummary(before);
    const afterSummary = calibrationPlanSummary(after);
    const beforeMinutes = courseMinutesById(before);
    const afterMinutes = courseMinutesById(after);
    const beforeTopicMinutes = topicMinutesById(before);
    const afterTopicMinutes = topicMinutesById(after);
    // Per-course rows are shown for transparency across every course, but freed/absorbed
    // totals are computed STRICTLY across TESTED topic IDs of the calibrated course.
    // Netting at course level can fabricate a "mastered" saving: when every answer is
    // wrong, tested topics gain minutes (lower stability needs more review) while untested
    // topics lose minutes, and the course net can appear negative even though no tested
    // topic was actually freed. Topic-level attribution makes that impossible.
    const reallocation = workspace.courses.map(function courseDelta(course) {
      const beforeMin = beforeMinutes.get(course.id) || 0;
      const afterMin = afterMinutes.get(course.id) || 0;
      return {
        courseId: course.id,
        courseName: course.name,
        beforeMinutes: beforeMin,
        afterMinutes: afterMin,
        deltaMinutes: afterMin - beforeMin,
        assessed: course.id === courseId
      };
    });
    // Topic-level reallocation for the calibrated course only. Each tested topic's delta
    // is computed independently; untested topics are excluded from freed/absorbed totals
    // because they were never assessed.
    const calibratedCourse = workspace.courses.find(function findCalibrated(item) { return item.id === courseId; });
    const session = buildCalibrationSession(workspace, courseId);
    const testedTopicIdSet = new Set(session.testedTopicIds);
    const topicReallocation = calibratedCourse ? calibratedCourse.topics.map(function topicDelta(topic) {
      const key = courseId + "::" + topic.id;
      const beforeMin = beforeTopicMinutes.get(key) || 0;
      const afterMin = afterTopicMinutes.get(key) || 0;
      return {
        topicId: topic.id,
        topicName: topic.name,
        beforeMinutes: beforeMin,
        afterMinutes: afterMin,
        deltaMinutes: afterMin - beforeMin,
        tested: testedTopicIdSet.has(topic.id)
      };
    }) : [];
    const testedTopicReallocation = topicReallocation.filter(function onlyTested(entry) { return entry.tested; });
    const freedMinutes = testedTopicReallocation.reduce(function sumFreed(sum, entry) {
      return sum + Math.max(0, -entry.deltaMinutes);
    }, 0);
    const absorbedMinutes = testedTopicReallocation.reduce(function sumAbsorbed(sum, entry) {
      return sum + Math.max(0, entry.deltaMinutes);
    }, 0);
    // Sleep-guard invariant: every block in the calibrated plan still ends by the sleep
    // cutoff and starts at or after the morning hour.
    const cutoffMinutes = minutesFromHour(sleepCutoffHour(workspace.settings));
    const morningMinutes = minutesFromHour(workspace.settings.morningHour);
    const sleepGuardHolds = after.blocks.every(function withinSleep(block) {
      return block.endMin <= cutoffMinutes + EPSILON && block.startMin >= morningMinutes - EPSILON;
    });
    // Zero-clash invariant: no two blocks in the calibrated plan overlap in time.
    const sortedBlocks = after.blocks.slice().sort(function byTime(a, b) {
      return a.day - b.day || a.startMin - b.startMin;
    });
    let zeroClashHolds = true;
    for (let index = 1; index < sortedBlocks.length; index += 1) {
      const previous = sortedBlocks[index - 1];
      const current = sortedBlocks[index];
      if (current.day === previous.day && current.startMin < previous.endMin - EPSILON) {
        zeroClashHolds = false;
        break;
      }
    }
    return {
      ok: true,
      strategy: chosenStrategy,
      courseId: scored.courseId,
      courseName: scored.courseName,
      scored,
      alreadyApplied,
      calibratedWorkspace: built.workspace,
      preCalibrationWorkspace: workspace,
      before: beforeSummary,
      after: afterSummary,
      deltas: {
        examRecallPercent: round(afterSummary.examRecallPercent - beforeSummary.examRecallPercent, 1),
        worstTopicRecallPercent: round(afterSummary.worstTopicRecallPercent - beforeSummary.worstTopicRecallPercent, 1),
        totalMinutes: afterSummary.totalMinutes - beforeSummary.totalMinutes,
        totalBlocks: afterSummary.totalBlocks - beforeSummary.totalBlocks
      },
      perCourseRecall: workspace.courses.map(function perCourse(course) {
        const beforeCourse = beforeSummary.courses.find(function findBefore(item) { return item.courseId === course.id; });
        const afterCourse = afterSummary.courses.find(function findAfter(item) { return item.courseId === course.id; });
        return {
          courseId: course.id,
          courseName: course.name,
          examDay: course.examDay,
          beforeRecallPercent: beforeCourse ? beforeCourse.recallPercent : null,
          afterRecallPercent: afterCourse ? afterCourse.recallPercent : null,
          deltaRecallPercent: beforeCourse && afterCourse ? round(afterCourse.recallPercent - beforeCourse.recallPercent, 1) : null
        };
      }),
      reallocation: {
        courses: reallocation,
        topics: topicReallocation,
        freedMinutes,
        absorbedMinutes,
        netMinutes: afterSummary.totalMinutes - beforeSummary.totalMinutes
      },
      invariants: {
        sleepGuardHolds,
        zeroClashHolds,
        sleepCutoffMin: cutoffMinutes,
        morningMinutes
      }
    };
  }

  // Applies the calibration to the workspace and returns the new normalized workspace plus
  // the full simulation proof. Equivalent to simulateCalibration; provided as a clearly
  // named commit step for the UI. The caller is responsible for snapshotting the prior
  // workspace first so Exact Undo can restore it bit-for-bit.
  function applyCalibration(inputWorkspace, courseId, responses, strategy) {
    const result = simulateCalibration(inputWorkspace, courseId, responses, strategy);
    return {
      ok: result.ok,
      workspace: result.calibratedWorkspace,
      preCalibrationWorkspace: result.preCalibrationWorkspace,
      scored: result.scored,
      alreadyApplied: result.alreadyApplied,
      before: result.before,
      after: result.after,
      deltas: result.deltas,
      perCourseRecall: result.perCourseRecall,
      reallocation: result.reallocation,
      invariants: result.invariants,
      strategy: result.strategy
    };
  }

  return {
    encodePodInvite,
    decodePodInvite,
    podInviteHash,
    podInviteFromHash,
    SHOCK_DEFS,
    applyShocks,
    simulateShock,
    STRESS_SCENARIOS,
    applyStressScenario,
    compareStressScenarios,
    encodePlanShare,
    decodePlanShare,
    planShareHash,
    planShareFromHash,
    PLAN_SHARE_VERSION,
    MAX_PLAN_SHARE_LENGTH,
    VALID_STRATEGIES,
    isValidStrategy,
    exportPlanFileJSON,
    importPlanFileJSON,
    PLAN_FILE_VERSION,
    examMoveConflicts,
    examSittingInterval,
    hasLegalPreExamSlot,
    BOTTLENECK_TYPES,
    analyzeBottleneck,
    suggestRecovery,
    exportBottleneckMarkdown,
    simulateMissedDay,
    dailyLoadHeatmap,
    CALIBRATION_CHECKS,
    CALIBRATION_CLASSIFICATIONS,
    CALIBRATION_BIAS_THRESHOLD,
    CALIBRATION_SENSITIVITY,
    CALIBRATION_MAX_SHIFT,
    computeCalibrationBias,
    computeMasteryAdjustment,
    listCalibrationCourses,
    buildCalibrationSession,
    scoreConceptChecks,
    scoreCalibration,
    simulateCalibration,
    applyCalibration,
    setBlockDone,
    finishedBlockConflicts,
    replanAfterMissedDay,
    toggleSkippedDay,
    undoReplan,
    clearProgress,
    parsePodWindowsText,
    resolveStoredState,
    VERSION,
    DAY_MINUTES,
    MAX_STABILITY_DAYS,
    MIN_STABILITY_DAYS,
    retrievability,
    examPressureFactor,
    examRecallProbability,
    inferElapsedDays,
    timingMultiplier,
    difficultyMultiplier,
    durationMultiplier,
    spacingMultiplier,
    explainStabilityUpdate,
    updateStability,
    validateWorkspace,
    normalizeWorkspace,
    canonicalJSONStringify,
    exportWorkspaceJSON,
    importWorkspaceJSON,
    jsonRoundTrip,
    generateCandidateSlots,
    dailyCapMinutes,
    sleepCutoffHour,
    topicCatalog,
    simulateAssignments,
    assignmentIsValid,
    exactOptimize,
    oracleSchedule,
    greedyOptimize,
    scheduleWorkspace,
    compareStrategies,
    buildRecallForecast,
    strategyLabel,
    cramBaselineLabel,
    pairwisePodIntersections,
    fullPodIntersection,
    matchStudyPod,
    exportScheduleCSV,
    exportScheduleICS,
    exportMarkdownBrief,
    dateForPlanDay,
    hourLabel,
    round,
    clamp,
    _internals: {
      canonicalValue,
      scanHostileKeys,
      csvEscape,
      foldICSLine,
      escapeICSText,
      markdownEscape,
      stableHash,
      candidateStepMinutes,
      jainFairness,
      subtractMinuteWindows,
      escapeHtmlText,
      utf8Encode,
      utf8Decode,
      base64UrlEncodeBytes,
      base64UrlDecodeBytes
    }
  };
});

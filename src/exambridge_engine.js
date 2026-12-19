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
  const MAX_STABILITY_DAYS = 365;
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
      const output = {};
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

  function validateWorkspace(input) {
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
        if (!finiteNumber(course.weight) || course.weight <= 0 || course.weight > 100) {
          errors.push(path + ".weight must be in the range 0..100");
        }
        const targetRecall = course.targetRecall == null ? 0.82 : course.targetRecall;
        if (!finiteNumber(targetRecall) || targetRecall <= 0 || targetRecall > 1) {
          errors.push(path + ".targetRecall must be in the range 0..1");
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
              errors.push(topicPath + ".weight must be in the range 0..20");
            }
            const topicTargetRecall = topic.targetRecall == null ? null : topic.targetRecall;
            if (topicTargetRecall != null && (!finiteNumber(topicTargetRecall) || topicTargetRecall <= 0 || topicTargetRecall > 1)) {
              errors.push(topicPath + ".targetRecall must be in the range 0..1");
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
        courses.push({
          id,
          name,
          examDay: course.examDay,
          examHour,
          weight: course.weight,
          targetRecall,
          topics
        });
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

    const pod = { students: [] };
    if (input.pod != null) {
      if (!isPlainObject(input.pod) || !Array.isArray(input.pod.students)) {
        errors.push("pod.students must be an array when pod is present");
      } else {
        if (input.pod.students.length !== 0 && (input.pod.students.length < 2 || input.pod.students.length > 6)) {
          errors.push("pod.students must contain 0 or 2..6 students");
        }
        const studentIds = new Set();
        input.pod.students.forEach(function validateStudent(student, index) {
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

    if (errors.length > 0) {
      return { valid: false, errors: errors.slice().sort(), workspace: null };
    }

    const workspace = canonicalValue({
      meta,
      settings,
      courses: courses.map(function sortCourse(course) {
        return {
          id: course.id,
          name: course.name,
          examDay: course.examDay,
          examHour: course.examHour,
          weight: course.weight,
          targetRecall: course.targetRecall,
          topics: course.topics
        };
      }),
      availability: availability.slice().sort(function byDay(a, b) { return a.day - b.day; }),
      blocked: blocked.slice().sort(function byBlocked(a, b) {
        return a.day - b.day || a.start - b.start || a.end - b.end || a.label.localeCompare(b.label);
      }),
      pod
    });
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
    const result = validateWorkspace(parsed);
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
    const total = Math.round(minutes);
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

  function blockedByDay(workspace) {
    const map = new Map();
    workspace.blocked.forEach(function eachBlocked(block) {
      if (!map.has(block.day)) {
        map.set(block.day, []);
      }
      // Round blocked time strictly outward so even a commitment straddling a minute boundary
      // (such as 8.5 - 1e-9 to 8.5 + 1e-9 hours) never loses either side of the boundary.
      const startMin = Math.floor(block.start * 60);
      const endMin = Math.max(startMin + 1, Math.ceil(block.end * 60));
      map.get(block.day).push({
        startMin,
        endMin,
        label: block.label
      });
    });
    return map;
  }

  const freeMinuteWindowsCache = new WeakMap();

  function freeMinuteWindowsByDay(workspace) {
    const cached = freeMinuteWindowsCache.get(workspace);
    if (cached) {
      return cached;
    }
    const availability = availabilityByDay(workspace);
    const blocked = blockedByDay(workspace);
    const blockMinutes = workspace.settings.blockMinutes;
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
      const free = subtractMinuteWindows(mergeMinuteWindows(trimmed), blocked.get(day) || []).filter(function fitsBlock(window) {
        return window.endMin - window.startMin >= blockMinutes;
      });
      byDay.set(day, free);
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
    return caps.get(day) || 0;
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
    const slots = [];
    for (let day = 0; day <= horizon; day += 1) {
      const entry = availability.get(day);
      if (!entry || Math.min(workspace.settings.maxDailyStudyMinutes, entry.maxMinutes) < blockMinutes) {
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
    slots.sort(function byTime(a, b) {
      return a.startTimeDays - b.startTimeDays || a.id.localeCompare(b.id);
    });
    return slots;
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
    return topics;
  }

  function initialTopicStates(workspace) {
    const states = new Map();
    topicCatalog(workspace).forEach(function eachTopic(topic) {
      states.set(topic.key, {
        key: topic.key,
        stability: topic.initialStability,
        lastReviewTime: topic.lastReviewDay,
        reviewCount: 0,
        reviewLog: []
      });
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
    if (!slotFitsWorkspaceWindow(workspace, slot)) {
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
    const usedMinutes = new Map();
    let latestAssignedEnd = -Infinity;
    const blocks = [];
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
      usedMinutes.set(slot.day, (usedMinutes.get(slot.day) || 0) + slot.minutes);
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
        stabilityAfter: state.stability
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
    const usedMinutes = new Map();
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
      usedMinutes.set(item.slot.day, (usedMinutes.get(item.slot.day) || 0) + item.slot.minutes);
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
    const usedMinutes = new Map();
    const assignments = slots.map(function empty() { return null; });
    let latestAssignedEnd = -Infinity;
    const ordered = slots.map(function mapOrder(slot, index) {
      return { slot, index };
    }).sort(function byTime(a, b) {
      return a.slot.startTimeDays - b.slot.startTimeDays || a.slot.id.localeCompare(b.slot.id);
    });
    ordered.forEach(function eachOrdered(item) {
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
    return { topics, lookup, caps, orderedSlots, orderPositions, courses };
  }

  function fastOverallReadiness(workspace, slots, assignments, evaluationContext) {
    const context = evaluationContext || createEvaluationContext(workspace, slots);
    const states = new Map();
    context.topics.forEach(function initialState(topic) {
      states.set(topic.key, {
        key: topic.key,
        stability: topic.initialStability,
        lastReviewTime: topic.lastReviewDay,
        reviewCount: 0,
        reviewLog: []
      });
    });
    const usedMinutes = new Map();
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
    const state = {
      key: topic.key,
      stability: topic.initialStability,
      lastReviewTime: topic.lastReviewDay,
      reviewCount: 0,
      reviewLog: []
    };
    const orderedEvents = eventIndexes.slice().sort(function byPosition(a, b) {
      return orderPositions[a] - orderPositions[b];
    });
    let valid = true;
    for (let eventIndex = 0; eventIndex < orderedEvents.length; eventIndex += 1) {
      const slot = slots[orderedEvents[eventIndex]];
      if (slot.endTimeDays > topic.examTime + EPSILON) {
        valid = false;
        break;
      }
      if (state.reviewCount > 0) {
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
    const usedMinutes = new Map();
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
    const usedMinutes = new Map();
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
    let optimized;
    if (chosenStrategy === "spaced_optimal") {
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
      objectiveScore: round(optimized.score, 8)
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
        const learnerConfidence = learner.confidence[topic] == null ? 1 : learner.confidence[topic];
        if (learnerConfidence > 2) {
          return;
        }
        const candidates = [];
        students.forEach(function eachTeacher(teacher) {
          if (teacher.id === learner.id) {
            return;
          }
          const teacherConfidence = teacher.confidence[topic] == null ? 1 : teacher.confidence[topic];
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
          const learnerConfidence = learner.confidence[topic] == null ? 1 : learner.confidence[topic];
          const taughtKey = learner.id + "|" + topic;
          if (learnerConfidence > 2 || taught.has(taughtKey)) {
            return;
          }
          students.forEach(function eachTeacher(teacher) {
            if (teacher.id === learner.id) {
              return;
            }
            const teacherConfidence = teacher.confidence[topic] == null ? 1 : teacher.confidence[topic];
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
        masteryLift: candidate.lift,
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
      totalMasteryLift: round(matches.reduce(function sumLift(sum, match) { return sum + match.masteryLift; }, 0), 4),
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

    function timestamp(day, minute) {
      const base = new Date(startMillis + day * DAY_MINUTES * 60000);
      const value = formatLocalDateTime(base, minute - (useUTC ? localOffsetMinutes : 0));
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
      const match = /^(\d)\s+(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})$/.exec(trimmed);
      if (!match) {
        errors.push("Free window \"" + trimmed.slice(0, 40) + "\" must look like 1 16:15-18:00");
        return;
      }
      const day = Number(match[1]);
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

  return {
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
      escapeHtmlText
    }
  };
});

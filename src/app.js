/* ExamBridge browser application. Zero dependencies and offline first. */
(function runExamBridgeApp() {
  "use strict";

  const engine = window.ExamBridgeEngine;
  const presets = window.ExamBridgePresets;
  if (!engine || !presets) {
    document.body.innerHTML = "<main class='validation-panel'>ExamBridge engine failed to load.</main>";
    return;
  }

  const STORAGE_KEY = "exambridge.workspace.v1";
  const DEFAULT_PRESET_ID = "study_pod_four";
  const strategyToKey = {
    spaced_optimal: "spaced",
    cram_last_minute: "cram",
    equal_time: "equal"
  };
  const coursePalettes = {
    light: ["#1E3A2F", "#B64E2A", "#8A651D", "#3E638C", "#76506F", "#357B70", "#7B4E9E", "#A65046"],
    dark: ["#A8CDB4", "#E28A62", "#D8AD55", "#86A9D0", "#BC94B5", "#78B9AE", "#B7A0E5", "#E09386"]
  };
  const dayNames = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const CHECK_MARK = "[x]";
  // Familiarity levels shown to students; each maps to a memory stability in days for the engine.
  // Exact imported stabilities are never rewritten unless the student picks a new level.
  const familiarityLevels = [
    { level: 1, label: "1 = Just saw it", stability: 0.8, upTo: 1.05 },
    { level: 2, label: "2 = Shaky", stability: 1.3, upTo: 1.55 },
    { level: 3, label: "3 = Getting there", stability: 1.8, upTo: 2.15 },
    { level: 4, label: "4 = Solid", stability: 2.6, upTo: 3.3 },
    { level: 5, label: "5 = Confident", stability: 4, upTo: Infinity }
  ];

  const elements = {
    presetSelect: document.getElementById("preset-select"),
    startDate: document.getElementById("start-date"),
    strategyButtons: Array.from(document.querySelectorAll(".strategy-button")),
    dailyCap: document.getElementById("daily-cap"),
    capValue: document.getElementById("cap-value"),
    sleepGuard: document.getElementById("sleep-guard"),
    sleepValue: document.getElementById("sleep-value"),
    blockMinutes: document.getElementById("block-minutes"),
    curveCourseSelect: document.getElementById("curve-course-select"),
    themeToggle: document.getElementById("theme-toggle"),
    printButton: document.getElementById("print-button"),
    saveState: document.getElementById("save-state"),
    exportSaveState: document.getElementById("export-save-state"),
    offlineState: document.getElementById("offline-state"),
    validationPanel: document.getElementById("validation-panel"),
    storageWarning: document.getElementById("storage-warning"),
    heroTitle: document.getElementById("hero-title"),
    nextBlockValue: document.getElementById("next-block-value"),
    jumpToNextBlockTop: document.getElementById("jump-to-next-block-top"),
    quickEditExams: document.getElementById("quick-edit-exams"),
    quickEditAvailability: document.getElementById("quick-edit-availability"),
    quickStressTest: document.getElementById("quick-stress-test"),
    sampleDateBadge: document.getElementById("sample-date-badge"),
    metricRecall: document.getElementById("metric-recall"),
    metricWorst: document.getElementById("metric-worst"),
    metricWorstSub: document.getElementById("metric-worst-sub"),
    metricMinutes: document.getElementById("metric-minutes"),
    metricFairness: document.getElementById("metric-fairness"),
    metricSleep: document.getElementById("metric-sleep"),
    timelineCanvas: document.getElementById("timeline-canvas"),
    curveCanvas: document.getElementById("curve-canvas"),
    curveTitle: document.getElementById("curve-title"),
    curveHint: document.getElementById("curve-hint"),
    curveReadout: document.getElementById("curve-readout"),
    curveLegend: document.getElementById("curve-legend"),
    podCanvas: document.getElementById("pod-canvas"),
    podReadout: document.getElementById("pod-readout"),
    podMatchList: document.getElementById("pod-match-list"),
    podTopicOptions: document.getElementById("pod-topic-options"),
    dayInspector: document.getElementById("day-inspector"),
    jumpToNextBlock: document.getElementById("jump-to-next-block"),
    dailyBreakdownTable: document.getElementById("daily-breakdown-table"),
    comparisonBody: document.querySelector("#comparison-table tbody"),
    comparisonCaption: document.getElementById("comparison-caption"),
    comparisonMobileCaption: document.getElementById("comparison-mobile-caption"),
    comparisonCards: document.getElementById("comparison-cards"),
    courseEditor: document.getElementById("course-editor"),
    podEditor: document.getElementById("pod-editor"),
    availabilityEditor: document.getElementById("availability-editor"),
    availabilitySummary: document.getElementById("availability-summary"),
    courseSummary: document.getElementById("course-summary"),
    podSummary: document.getElementById("pod-summary"),
    addCourseButton: document.getElementById("add-course-button"),
    addStudentButton: document.getElementById("add-student-button"),
    exportJsonButton: document.getElementById("export-json-button"),
    importJsonButton: document.getElementById("import-json-button"),
    downloadCsvButton: document.getElementById("download-csv-button"),
    downloadIcsButton: document.getElementById("download-ics-button"),
    utcTimesToggle: document.getElementById("utc-times-toggle"),
    studyReminders: document.getElementById("study-reminders"),
    copyMarkdownButton: document.getElementById("copy-markdown-button"),
    copyStatus: document.getElementById("copy-status"),
    markdownCopyOutput: document.getElementById("markdown-copy-output"),
    downloadMarkdownButton: document.getElementById("download-markdown-button"),
    resetButton: document.getElementById("reset-button"),
    jsonIo: document.getElementById("json-io"),
    jsonFileInput: document.getElementById("json-file-input"),
    chooseJsonFileButton: document.getElementById("choose-json-file-button"),
    downloadJsonButton: document.getElementById("download-json-button"),
    printBrief: document.getElementById("print-brief"),
    inviteBanner: document.getElementById("pod-invite-banner"),
    copyInviteButton: document.getElementById("copy-invite-button"),
    inviteLinkOutput: document.getElementById("invite-link-output"),
    inviteStatus: document.getElementById("invite-status"),
    planShareBanner: document.getElementById("plan-share-banner"),
    shockToggles: document.getElementById("shock-toggles"),
    shockToggleButtons: Array.from(document.querySelectorAll(".shock-toggle")),
    shockDeltas: document.getElementById("shock-deltas"),
    applyShockButton: document.getElementById("apply-shock-button"),
    clearShockButton: document.getElementById("clear-shock-button"),
    shockStatus: document.getElementById("shock-status"),
    stressCompareButton: document.getElementById("stress-compare-button"),
    stressResetButton: document.getElementById("stress-reset-button"),
    stressResults: document.getElementById("stress-results"),
    stressStatus: document.getElementById("stress-status"),
    copyShareLinkButton: document.getElementById("copy-share-link-button"),
    shareLinkOutput: document.getElementById("share-link-output"),
    shareStatus: document.getElementById("share-status"),
    advisorDiagnostic: document.getElementById("advisor-diagnostic"),
    applyRecoveryButton: document.getElementById("apply-recovery-button"),
    undoRecoveryButton: document.getElementById("undo-recovery-button"),
    advisorStatus: document.getElementById("advisor-status"),
    checkinDaySelect: document.getElementById("checkin-day-select"),
    simulateMissedDayButton: document.getElementById("simulate-missed-day-button"),
    applyMissedDayButton: document.getElementById("apply-missed-day-button"),
    undoMissedDayButton: document.getElementById("undo-missed-day-button"),
    checkinDeltas: document.getElementById("checkin-deltas"),
    checkinStatus: document.getElementById("checkin-status"),
    heatmapContainer: document.getElementById("heatmap-container"),
    heatmapLegend: document.getElementById("heatmap-legend"),
    calibrationCourseSelect: document.getElementById("calibration-course-select"),
    calibrationStartButton: document.getElementById("calibration-start-button"),
    calibrationBody: document.getElementById("calibration-body"),
    calibrationStrip: document.getElementById("calibration-strip"),
    calibrationDeltas: document.getElementById("calibration-deltas"),
    applyCalibrationButton: document.getElementById("apply-calibration-button"),
    undoCalibrationButton: document.getElementById("undo-calibration-button"),
    calibrationStatus: document.getElementById("calibration-status")
  };

  const state = {
    workspace: null,
    strategy: "spaced_optimal",
    presetId: DEFAULT_PRESET_ID,
    selectedDay: 0,
    curveCourse: "all",
    theme: "light",
    // True once the student picks a theme with the toggle; until then the OS
    // prefers-color-scheme setting drives the theme and follows live changes.
    themeOverride: false
  };

  let comparison = null;
  let activeResult = null;
  let podResult = null;
  let forecastSpaced = null;
  let forecastCram = null;
  let timelineRegions = [];
  let curvePlotMetrics = null;
  let curveHover = null;
  let podHitRegions = [];
  let podHover = null;
  let podFocusIndex = -1;
  let refreshTimer = 0;
  let resizeTimer = 0;
  let clipboardGeneration = 0;
  let lastValidWorkspace = null;
  let draftInvalid = false;
  // Boot-time guard: when the saved workspace fails current validation it is kept untouched in
  // localStorage until the user makes a deliberate valid edit or presses Reset.
  let storageLocked = false;
  let storageWarning = "";
  let pendingUserEdit = false;
  // Per-student free-window text that failed to parse; the model keeps its last good windows.
  let podDraftErrors = {};
  // Short note after a re-plan, such as how recall moved; cleared on the next unrelated edit.
  let progressNote = "";
  // A decoded #pod= invite waiting for the student to join or dismiss it.
  let pendingInvite = null;
  // Active what-if shock ids and the latest preview. Toggling shocks never touches the
  // workspace or the autosave; only Apply shock to workspace commits the shocked copy.
  let shockSelection = [];
  let shockPreview = null;
  // v21 P1-4: canonical snapshot of the workspace and strategy the shock preview was
  // computed against. Apply shock refuses to commit when the live inputs have changed
  // since the preview was generated, so a stale preview can never overwrite a newer edit.
  let shockPreviewSnapshot = { workspaceJSON: "", strategy: "" };
  // Stress-test comparator (v22): whether it is open, its latest results, and the applied
  // scenario with the baseline workspace that one-click reset restores.
  let stressOpen = false;
  let stressComparison = null;
  let stressTest = null;
  // A decoded #plan= share link waiting for the student to load or dismiss it.
  let pendingPlanShare = null;
  // Bottleneck advisor (v14): the latest analysis and recovery preview for the active
  // workspace, plus the pre-recovery workspace snapshot that Undo restores.
  let advisorAnalysis = null;
  let advisorRecovery = null;
  let preRecoveryWorkspace = null;
  // Daily check-in (v15): the latest missed-day simulation preview and the pre-simulation
  // workspace snapshot that Exact Undo restores.
  let checkinPreview = null;
  let preMissedDayWorkspace = null;
  // Full-input snapshot captured when the check-in preview was generated: the canonical
  // normalized workspace JSON, the selected day, and the strategy. Apply refuses to commit
  // unless all three still match the live state.
  let checkinPreviewSnapshot = { workspaceJSON: "", day: -1, strategy: "" };
  // Prove Your Readiness calibration (v16): the active session, the latest simulation
  // preview, the student's in-progress responses, and the pre-calibration workspace
  // snapshot that Exact Undo restores bit-for-bit.
  let calibrationSession = null;
  let calibrationPreview = null;
  let calibrationResponses = null;
  let preCalibrationWorkspace = null;
  // Canonical normalized workspace + strategy captured when the calibration was scored,
  // so Apply can verify nothing changed underneath the scored preview before committing.
  let calibrationScoredSnapshot = { workspaceJSON: "", strategy: "" };
  // Tracks the last rendered availability JSON so the availability editor only re-renders
  // when the data changes, never while the student is typing in a time input.
  let lastAvailabilityJSON = "";

  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function percent(value, digits) {
    return Number(value).toFixed(digits == null ? 1 : digits) + "%";
  }

  function strategyName(strategy) {
    return engine.strategyLabel(strategy, state.workspace ? state.workspace.settings : null);
  }

  // Match the metric cards exactly: one decimal everywhere, so the hero strip and the
  // comparison caption never disagree with the cards about the same value.
  function percentPair(a, b) {
    return [percent(a), percent(b)];
  }

  // Weekday from the plan's ISO date in UTC, so the label never depends on the device clock.
  function dateLabelFor(startDate, day) {
    const iso = engine.dateForPlanDay(startDate, day);
    const stamp = Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));
    return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][new Date(stamp).getUTCDay()] + " " + iso.slice(5);
  }

  function weekdayIndex(iso) {
    return new Date(Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)))).getUTCDay();
  }

  // Classes, free hours, and exams are stored by plan day, so the plan must keep starting on the
  // same weekday (Monday in every preset). Picking a Wednesday means that Wednesday's week;
  // otherwise school days would slide onto the weekend.
  function startOfChosenWeek(chosen) {
    const anchor = lastValidWorkspace ? lastValidWorkspace.meta.startDate : chosen;
    return engine.dateForPlanDay(chosen, -((weekdayIndex(chosen) - weekdayIndex(anchor) + 7) % 7));
  }

  function weekdayForPlanDay(day) {
    return dateLabelFor(state.workspace.meta.startDate, day).slice(0, 3);
  }

  function dayLabel(day) {
    return dateLabelFor(state.workspace.meta.startDate, day);
  }

  // 0.57 * 100 is 56.99999999999999 in floating point, so round for display only.
  function recallToPercentText(value) {
    if (value === "") {
      return "";
    }
    return String(Math.round(Number(value) * 100 * 1000) / 1000);
  }

  function familiarityFor(stability) {
    return familiarityLevels.find(function fits(item) { return stability < item.upTo; }) || familiarityLevels[familiarityLevels.length - 1];
  }

  function workspaceProgress() {
    const progress = state.workspace && state.workspace.progress;
    return {
      completed: progress && Array.isArray(progress.completed) ? progress.completed : [],
      replanFromDay: progress && Number.isInteger(progress.replanFromDay) ? progress.replanFromDay : 0,
      skippedDays: progress && Array.isArray(progress.skippedDays) ? progress.skippedDays : []
    };
  }

  function hasProgress() {
    const progress = workspaceProgress();
    return progress.completed.length > 0 || progress.skippedDays.length > 0 || progress.replanFromDay > 0;
  }

  function cssVar(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function defaultWorkspace() {
    return presets.getPreset(state.presetId);
  }

  function loadStoredState() {
    // Boot only reads localStorage; it never writes or removes the key.
    try {
      const decision = engine.resolveStoredState(localStorage.getItem(STORAGE_KEY));
      storageLocked = decision.preserveStorage;
      storageWarning = decision.warning;
      const stored = decision.stored;
      if (stored) {
        if (typeof stored.presetId === "string" && Object.prototype.hasOwnProperty.call(presets.factories, stored.presetId)) {
          state.presetId = stored.presetId;
        }
        if (["spaced_optimal", "cram_last_minute", "equal_time"].includes(stored.strategy)) {
          state.strategy = stored.strategy;
        }
        if (stored.theme === "dark" || stored.theme === "light") {
          state.theme = stored.theme;
          state.themeOverride = true;
        }
        if (typeof stored.curveCourse === "string") {
          state.curveCourse = stored.curveCourse;
        }
        state.workspace = decision.workspace || defaultWorkspace();
        stressTest = decision.workspace ? readStoredStressTest(stored.stressTest) : null;
      } else {
        state.workspace = defaultWorkspace();
      }
    } catch (error) {
      state.workspace = defaultWorkspace();
    }
    if (!state.themeOverride) {
      state.theme = prefersDarkScheme() ? "dark" : "light";
    }
  }

  function showSaveState(message) {
    elements.saveState.textContent = message;
    elements.exportSaveState.textContent = message.endsWith(".") ? message : message + ".";
    elements.printButton.disabled = pendingUserEdit || draftInvalid || !activeResult;
  }

  function persistState() {
    // Only a workspace that passed validation is ever written; an invalid draft stays in memory
    // so the last good plan survives a reload.
    const workspaceToSave = lastValidWorkspace || (engine.validateWorkspace(state.workspace).valid ? state.workspace : null);
    renderStorageWarning();
    if (draftInvalid || pendingUserEdit || podDraftErrorList().length > 0) {
      showSaveState("Unsaved draft - fix errors to save");
      return;
    }
    if (storageLocked) {
      showSaveState("Saved plan kept - edit or reset to replace");
      return;
    }
    try {
      if (workspaceToSave) {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({
          workspace: workspaceToSave,
          strategy: state.strategy,
          presetId: state.presetId,
          curveCourse: state.curveCourse,
          // Left out of the saved JSON entirely unless a stress test is applied.
          stressTest: stressTest || undefined,
          // Only an explicit toggle choice is persisted; an OS-followed theme stays
          // unstored so the next boot keeps following the OS preference.
          theme: state.themeOverride ? state.theme : null
        }));
      }
      showSaveState("Autosaved locally");
    } catch (error) {
      showSaveState("Local autosave unavailable");
    }
  }

  function renderStorageWarning() {
    if (!elements.storageWarning) {
      return;
    }
    elements.storageWarning.hidden = !storageWarning;
    elements.storageWarning.textContent = storageWarning;
  }

  // Marks the next recompute as a deliberate user edit; only a valid one unlocks storage.
  function markUserEdit() {
    pendingUserEdit = true;
  }

  function podDraftErrorList() {
    return Object.keys(podDraftErrors).reduce(function collect(list, key) {
      const student = state.workspace.pod.students[Number(key)];
      const who = student && student.name ? student.name : "Student " + (Number(key) + 1);
      return list.concat(podDraftErrors[key].map(function label(error) { return who + ": " + error; }));
    }, []);
  }

  function scheduleRecompute() {
    markUserEdit();
    // Invalidate ALL previews synchronously on any input event, not after the debounce.
    // A preview generated against the old workspace must never survive an edit, and a
    // stale scored calibration or shock preview must never be applicable.
    checkinPreview = null;
    checkinPreviewSnapshot = { workspaceJSON: "", day: -1, strategy: "" };
    stressComparison = null;
    // v21 P1-4: a stale shock preview must never overwrite a newer cap or availability
    // edit. Clear the selection and preview synchronously so the Apply button disables
    // before the debounced recompute fires.
    if (shockSelection.length || shockPreview) {
      shockSelection = [];
      shockPreview = null;
      shockPreviewSnapshot = { workspaceJSON: "", strategy: "" };
      renderShockPanel();
      refreshAdvisor();
    }
    if (calibrationPreview || calibrationSession) {
      calibrationSession = null;
      invalidateCalibrationDisplay("Workspace changed. Start the quick-check again to score a fresh calibration.");
      renderCalibrationForm();
    }
    window.clearTimeout(refreshTimer);
    showSaveState("Saving changes...");
    refreshTimer = window.setTimeout(function refreshAfterEdit() {
      recompute(false);
    }, 160);
  }

  function initializePresetOptions() {
    elements.presetSelect.innerHTML = presets.listPresets().map(function optionFor(preset) {
      return "<option value='" + escapeHtml(preset.id) + "'>" + escapeHtml(preset.name) + "</option>";
    }).join("");
  }

  function prefersDarkScheme() {
    return typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches;
  }

  function applyTheme() {
    document.documentElement.dataset.theme = state.theme;
    elements.themeToggle.setAttribute("aria-pressed", state.theme === "dark" ? "true" : "false");
    elements.themeToggle.textContent = state.theme === "dark" ? "Paper mode" : "Evening mode";
  }

  function syncRange(input, value, baseMin, baseMax, baseStep) {
    // Imported settings may sit outside the default slider bounds; widen the range instead of
    // letting the browser silently clamp the value on the next drag.
    const numeric = Number(value);
    input.min = String(Math.min(baseMin, numeric));
    input.max = String(Math.max(baseMax, numeric));
    const offset = (numeric - baseMin) / baseStep;
    const aligned = numeric >= baseMin && numeric <= baseMax && Math.abs(offset - Math.round(offset)) < 1e-9;
    input.step = aligned ? String(baseStep) : "any";
    input.value = String(numeric);
  }

  function syncControlValues() {
    const settings = state.workspace.settings;
    elements.presetSelect.value = state.presetId;
    // Keep the sample week visible alongside the preset.
    if (elements.sampleDateBadge) {
      const startIso = state.workspace.meta.startDate;
      const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
      const monthIndex = Number(startIso.slice(5, 7)) - 1;
      const year = startIso.slice(0, 4);
      elements.sampleDateBadge.textContent = "Sample: " + monthNames[monthIndex] + " " + year;
    }
    // Never rewrite the date while it is being typed; the blur handler shows the final value.
    if (document.activeElement !== elements.startDate) {
      elements.startDate.value = state.workspace.meta.startDate;
    }
    syncRange(elements.dailyCap, settings.maxDailyStudyMinutes, 60, 480, 15);
    elements.capValue.textContent = Math.round(settings.maxDailyStudyMinutes) + " min";
    syncRange(elements.sleepGuard, settings.sleepGuardHours, 6, 9.5, 0.25);
    elements.sleepValue.textContent = Number(settings.sleepGuardHours).toFixed(2).replace(/0+$/, "").replace(/\.$/, "") + " h";
    elements.blockMinutes.value = String(settings.blockMinutes);
    const currentCurve = state.curveCourse;
    const options = ["<option value='all'>All courses</option>"].concat(state.workspace.courses.map(function optionFor(course) {
      return "<option value='" + escapeHtml(course.id) + "'>" + escapeHtml(course.name) + "</option>";
    }));
    elements.curveCourseSelect.innerHTML = options.join("");
    elements.curveCourseSelect.value = state.workspace.courses.some(function hasCourse(course) { return course.id === currentCurve; }) ? currentCurve : "all";
    state.curveCourse = elements.curveCourseSelect.value;
  }

  function resultForStrategy(strategy) {
    return comparison ? comparison[strategyToKey[strategy]] : null;
  }

  function recompute(renderEditors) {
    // Any recompute from a non-recovery/non-checkin/non-calibration path clears the undo
    // snapshots; applyRecovery, handleSimulateMissedDay, and handleApplyCalibration
    // re-snapshot after calling recompute so Undo stays available only for the action that
    // created it.
    preRecoveryWorkspace = null;
    preMissedDayWorkspace = null;
    preCalibrationWorkspace = null;
    checkinPreview = null;
    checkinPreviewSnapshot = { workspaceJSON: "", day: -1, strategy: "" };
    calibrationPreview = null;
    calibrationSession = null;
    calibrationResponses = null;
    calibrationScoredSnapshot = { workspaceJSON: "", strategy: "" };
    // Clear the visible calibration DOM too, so a block-length or workspace change never
    // leaves stale strip rows or deltas from the previous plan on screen. Callers that just
    // applied a calibration re-render the panel immediately after this recompute.
    clearCalibrationStrip();
    if (elements.calibrationDeltas) {
      elements.calibrationDeltas.innerHTML = "";
    }
    if (elements.applyCalibrationButton) {
      elements.applyCalibrationButton.disabled = true;
    }
    // Rebuild the calibration form so a cleared session never leaves a dead enabled Score
    // button visible. The form renders the Start state when no session is active.
    renderCalibrationForm();
    const validation = engine.validateWorkspace(state.workspace);
    const draftErrors = podDraftErrorList();
    if (!validation.valid || draftErrors.length) {
      comparison = null;
      activeResult = null;
      podResult = null;
      forecastSpaced = null;
      forecastCram = null;
      curvePlotMetrics = null;
      curveHover = null;
      podHitRegions = [];
      podHover = null;
      draftInvalid = true;
      renderValidation(draftErrors.concat(validation.valid ? [] : validation.errors));
      renderHero();
      renderNextBlockBar();
      renderMetrics();
      renderComparison();
      renderDayInspector();
      renderPrintBrief();
      clearCanvas(elements.timelineCanvas, "Fix the workspace entries to rebuild the timeline.");
      clearCanvas(elements.curveCanvas, "Fix the workspace entries to rebuild recall curves.");
      clearCanvas(elements.podCanvas, "Fix the workspace entries to rebuild the pod map.");
      elements.curveLegend.innerHTML = "";
      elements.podMatchList.innerHTML = "";
      persistState();
      refreshShockPreview();
      refreshAdvisor();
      renderCheckinPanel();
      renderHeatmap();
      renderCalibrationPanel();
      refreshStressPanel();
      return;
    }
    state.workspace = validation.workspace;
    lastValidWorkspace = clone(validation.workspace);
    draftInvalid = false;
    if (pendingUserEdit) {
      storageLocked = false;
      storageWarning = "";
      pendingUserEdit = false;
    }
    renderValidation([]);
    comparison = engine.compareStrategies(state.workspace);
    activeResult = resultForStrategy(state.strategy);
    forecastSpaced = engine.buildRecallForecast(state.workspace, comparison.spaced);
    forecastCram = engine.buildRecallForecast(state.workspace, comparison.cram);
    podResult = state.workspace.pod.students.length >= 2 ? engine.matchStudyPod(state.workspace.pod, { sessionMinutes: 30 }) : null;
    state.selectedDay = Math.max(0, Math.min(state.selectedDay, examHorizon()));
    syncControlValues();
    renderHero();
    renderNextBlockBar();
    renderMetrics();
    renderComparison();
    drawTimeline();
    drawRecallCurve();
    drawPodMap();
    renderDayInspector();
    refreshShockPreview();
    refreshAdvisor();
    renderCheckinPanel();
    renderHeatmap();
    renderCalibrationPanel();
    refreshStressPanel();
    renderPrintBrief();
    if (renderEditors) {
      renderCourseEditor();
      renderPodEditor();
    }
    // Re-render the availability editor only when the availability data, exam horizon, or
    // start date actually changed, so typing in a time input never loses focus mid-edit
    // but moving an exam day immediately renders the new day rows.
    const availabilityKey = JSON.stringify({
      availability: state.workspace.availability || [],
      horizon: examHorizon(),
      startDate: state.workspace.meta.startDate
    });
    if (availabilityKey !== lastAvailabilityJSON) {
      lastAvailabilityJSON = availabilityKey;
      renderAvailabilityEditor();
    }
    persistState();
  }

  function renderValidation(errors) {
    if (!errors.length) {
      elements.validationPanel.hidden = true;
      elements.validationPanel.innerHTML = "";
      return;
    }
    elements.validationPanel.hidden = false;
    elements.validationPanel.innerHTML = "<strong>Workspace needs attention:</strong><ul>" + errors.slice(0, 8).map(function item(error) {
      return "<li>" + escapeHtml(error) + "</li>";
    }).join("") + "</ul>";
  }

  function referenceStrategy() {
    return state.strategy === "spaced_optimal" ? "equal_time" : "spaced_optimal";
  }

  function renderHero() {
    // Show the time budget alongside each forecast. Cram can use far fewer slots.
    elements.strategyButtons.forEach(function renderChoice(button) {
      const strategy = button.dataset.strategy;
      const active = strategy === state.strategy;
      const result = resultForStrategy(strategy);
      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", active ? "true" : "false");
      let label = escapeHtml(strategyName(strategy));
      if (result) {
        const metrics = result.metrics;
        const recall = metrics.totalMinutes ? percent(metrics.worstTopicRecallPercent) : "No study";
        label += "<strong>" + recall + "</strong><span>" + metrics.totalMinutes + " min</span>";
      }
      button.innerHTML = label;
    });
    if (!activeResult) {
      elements.heroTitle.textContent = "Fix the highlighted entries to rebuild your plan.";
      return;
    }
    const current = activeResult.metrics;
    const reference = referenceStrategy();
    const other = resultForStrategy(reference).metrics;
    if (!current.totalMinutes) {
      elements.heroTitle.textContent = comparison.spaced.metrics.totalMinutes || comparison.equal.metrics.totalMinutes
        ? "No study time fits this strategy. Try another plan or edit availability."
        : "No study time available. Add free windows or raise the daily cap to build a plan.";
      return;
    }
    const currentName = escapeHtml(strategyName(state.strategy));
    const otherName = escapeHtml(strategyName(reference));
    const pair = percentPair(current.worstTopicRecallPercent, other.worstTopicRecallPercent);
    if (!other.totalMinutes) {
      elements.heroTitle.innerHTML = "<strong>" + currentName + " " + pair[0] +
        "</strong> estimated recall on your weakest topic. No study time fits " + otherName + ".";
      return;
    }
    // Compare the displayed values so the difference always agrees with the cards.
    const gap = Number((parseFloat(pair[0]) - parseFloat(pair[1])).toFixed(1));
    const minutes = current.totalMinutes - other.totalMinutes;
    const difference = gap === 0 ? "tied" : Math.abs(gap).toFixed(1) + " pts " + (gap > 0 ? "higher" : "lower");
    const time = minutes === 0 ? "same study time" : Math.abs(minutes) + (minutes > 0 ? " more" : " fewer") + " minutes";
    elements.heroTitle.innerHTML = "<strong>" + currentName + " " + pair[0] + " vs " + otherName + " " + pair[1] +
      "</strong> estimated recall on your weakest topic (" + difference + ", " + time + ").";
  }

  // P1-8: first-screen next study block readout. Shows the next unfinished block from the
  // plan's current day (replanFromDay) with a dated label and a one-tap jump, plus direct
  // quick-jump buttons to the exam editor, availability editor, and Stress-Test Comparator.
  function renderNextBlockBar() {
    if (!elements.nextBlockValue) {
      return;
    }
    if (!activeResult) {
      elements.nextBlockValue.textContent = "Fix workspace entries to build a plan.";
      if (elements.jumpToNextBlockTop) {
        elements.jumpToNextBlockTop.hidden = true;
        elements.jumpToNextBlockTop.onclick = null;
      }
      return;
    }
    const progress = workspaceProgress();
    const fromDay = progress.replanFromDay;
    const nextBlock = activeResult.blocks.find(function nextUnfinished(block) {
      return !block.history && !block.done && block.day >= fromDay;
    });
    if (!nextBlock) {
      elements.nextBlockValue.textContent = activeResult.blocks.length ? "All blocks complete." : "No study blocks scheduled.";
      if (elements.jumpToNextBlockTop) {
        elements.jumpToNextBlockTop.hidden = true;
        elements.jumpToNextBlockTop.onclick = null;
      }
      return;
    }
    elements.nextBlockValue.textContent = dayLabel(nextBlock.day) + " " + nextBlock.start + "-" + nextBlock.end +
      " " + nextBlock.courseName + ": " + nextBlock.topicName;
    if (elements.jumpToNextBlockTop) {
      elements.jumpToNextBlockTop.hidden = false;
      elements.jumpToNextBlockTop.textContent = "Jump to day " + nextBlock.day;
      elements.jumpToNextBlockTop.onclick = function jumpToNextTop() {
        state.selectedDay = nextBlock.day;
        renderDayInspector();
        drawTimeline();
        elements.dayInspector.scrollIntoView({ behavior: "smooth", block: "start" });
      };
    }
  }

  function inlineMetric(main, detail) {
    return escapeHtml(main) + (detail ? "<span class='metric-inline'> / " + escapeHtml(detail) + "</span>" : "");
  }

  function sleepDetail(metrics) {
    return metrics.latestBlockEnd ? "Ends by " + metrics.latestBlockEnd : "No study blocks";
  }

  function sleepHours(metrics) {
    return Number(metrics.sleepGuardHours).toFixed(2).replace(/0+$/, "").replace(/\.$/, "") + "h";
  }

  function renderMetrics() {
    if (!activeResult) {
      elements.metricRecall.textContent = "-";
      elements.metricWorst.textContent = "-";
      elements.metricWorstSub.textContent = "";
      elements.metricMinutes.textContent = "-";
      elements.metricFairness.textContent = "-";
      elements.metricSleep.textContent = "-";
      return;
    }
    const metrics = activeResult.metrics;
    if (metrics.totalMinutes === 0) {
      // Zero schedulable minutes means the recall figures are raw decay with no reviews
      // and the balance index is a vacuous 100%. Report the honest state instead.
      elements.metricRecall.textContent = "No study time";
      elements.metricWorst.textContent = "No study time";
      elements.metricWorstSub.textContent = "Add free windows to build a plan";
      elements.metricMinutes.textContent = "0 min";
      elements.metricFairness.innerHTML = inlineMetric("No study time", "");
      elements.metricSleep.innerHTML = inlineMetric(sleepHours(metrics), sleepDetail(metrics));
      return;
    }
    elements.metricRecall.textContent = percent(metrics.examRecallPercent);
    elements.metricWorst.textContent = percent(metrics.worstTopicRecallPercent);
    const reference = referenceStrategy();
    const other = resultForStrategy(reference).metrics;
    elements.metricWorstSub.textContent = strategyName(reference) + ": " + (other.totalMinutes ? percent(other.worstTopicRecallPercent) : "No study time");
    elements.metricMinutes.textContent = metrics.totalMinutes + " min";
    elements.metricFairness.innerHTML = inlineMetric(percent(metrics.jainFairness * 100, 0), "Peak " + metrics.peakDailyMinutes + " min");
    elements.metricSleep.innerHTML = inlineMetric(sleepHours(metrics), sleepDetail(metrics));
  }

  function renderComparison() {
    if (!comparison) {
      elements.comparisonBody.innerHTML = "";
      elements.comparisonCaption.textContent = "";
      elements.comparisonMobileCaption.textContent = "";
      elements.comparisonCards.innerHTML = "";
      return;
    }
    const spaced = comparison.spaced.metrics;
    const equal = comparison.equal.metrics;
    const pair = percentPair(spaced.worstTopicRecallPercent, equal.worstTopicRecallPercent);
    const captionText = spaced.totalMinutes === equal.totalMinutes ?
      "Weakest topic vs equal split at the same " + spaced.totalMinutes + " study minutes: " + pair[0] + " vs " + pair[1] + "." :
      "Weakest topic vs equal split: " + pair[0] + " vs " + pair[1] + " (" + spaced.totalMinutes + " vs " + equal.totalMinutes + " study minutes).";
    elements.comparisonCaption.textContent = captionText;
    elements.comparisonMobileCaption.textContent = captionText;
    const strategies = ["spaced_optimal", "equal_time", "cram_last_minute"];
    elements.comparisonBody.innerHTML = strategies.map(function rowHtml(strategy) {
      const metrics = resultForStrategy(strategy).metrics;
      const active = strategy === state.strategy;
      return "<tr class='" + (active ? "active-strategy" : "") + "'>" +
        "<td>" + escapeHtml(strategyName(strategy)) + "</td>" +
        "<td class='number'>" + percent(metrics.worstTopicRecallPercent) + "</td>" +
        "<td class='number'>" + percent(metrics.examRecallPercent) + "</td>" +
        "<td class='number'>" + percent(metrics.jainFairness * 100, 0) + "</td>" +
        "<td class='number'>" + escapeHtml(metrics.latestBlockEnd || "-") + "</td>" +
        "<td class='number'>" + metrics.totalMinutes + " min</td>" +
        "</tr>";
    }).join("");
    elements.comparisonCards.innerHTML = strategies.map(function cardHtml(strategy) {
      const metrics = resultForStrategy(strategy).metrics;
      const active = strategy === state.strategy;
      return "<article class='comparison-card" + (active ? " active-strategy" : "") + "'" + (active ? " aria-current='true'" : "") + ">" +
        "<h3>" + escapeHtml(strategyName(strategy)) + "</h3>" +
        "<dl>" +
        "<div><dt>Weakest topic</dt><dd>" + percent(metrics.worstTopicRecallPercent) + "</dd></div>" +
        "<div><dt>Exam recall</dt><dd>" + percent(metrics.examRecallPercent) + "</dd></div>" +
        "<div><dt>Daily balance</dt><dd>" + percent(metrics.jainFairness * 100, 0) + "</dd></div>" +
        "<div><dt>Study ends by</dt><dd>" + escapeHtml(metrics.latestBlockEnd || "-") + "</dd></div>" +
        "<div><dt>Study time</dt><dd>" + metrics.totalMinutes + " min</dd></div>" +
        "</dl>" +
        "</article>";
    }).join("");
  }

  function setupCanvas(canvas) {
    const cssWidth = Math.max(240, Math.floor(canvas.getBoundingClientRect().width || canvas.clientWidth || 760));
    if (!canvas.dataset.cssHeight) {
      canvas.dataset.cssHeight = String(Math.max(280, Number(canvas.getAttribute("height")) || 340));
    }
    const cssHeight = Number(canvas.dataset.cssHeight);
    canvas.dataset.logicalWidth = String(cssWidth);
    const ratio = Math.max(1, window.devicePixelRatio || 1);
    canvas.width = Math.floor(cssWidth * ratio);
    canvas.height = Math.floor(cssHeight * ratio);
    canvas.style.height = cssHeight + "px";
    const ctx = canvas.getContext("2d");
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, cssWidth, cssHeight);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    return { ctx, width: cssWidth, height: cssHeight };
  }

  function clearCanvas(canvas, message) {
    const surface = setupCanvas(canvas);
    surface.ctx.fillStyle = cssVar("--muted");
    surface.ctx.font = "700 15px " + getComputedStyle(document.body).fontFamily;
    surface.ctx.fillText(message, 24, 48);
  }

  function roundedRect(ctx, x, y, width, height, radius) {
    const r = Math.min(radius, width / 2, height / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + width - r, y);
    ctx.quadraticCurveTo(x + width, y, x + width, y + r);
    ctx.lineTo(x + width, y + height - r);
    ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
    ctx.lineTo(x + r, y + height);
    ctx.quadraticCurveTo(x, y + height, x, y + height - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  function canvasPoint(canvas, event) {
    // Drawing uses a logical width that can exceed the rendered width on narrow screens, so
    // scale pointer coordinates into drawing space.
    const rect = canvas.getBoundingClientRect();
    const logicalWidth = Number(canvas.dataset.logicalWidth) || rect.width || 1;
    const logicalHeight = Number(canvas.dataset.cssHeight) || rect.height || 1;
    const scaleX = rect.width > 0 ? logicalWidth / rect.width : 1;
    const scaleY = rect.height > 0 ? logicalHeight / rect.height : 1;
    return { x: (event.clientX - rect.left) * scaleX, y: (event.clientY - rect.top) * scaleY };
  }

  function drawCanvasTooltip(ctx, x, y, lines, width, height) {
    const family = getComputedStyle(document.body).fontFamily;
    ctx.save();
    ctx.font = "700 11px " + family;
    const textWidth = Math.max.apply(null, lines.map(function measure(line) { return ctx.measureText(line).width; }));
    const boxWidth = Math.min(width - 16, textWidth + 20);
    const boxHeight = lines.length * 15 + 13;
    const left = Math.max(8, Math.min(x + 12, width - boxWidth - 8));
    const top = Math.max(8, Math.min(y + 12, height - boxHeight - 8));
    ctx.globalAlpha = 0.97;
    roundedRect(ctx, left, top, boxWidth, boxHeight, 9);
    ctx.fillStyle = cssVar("--card");
    ctx.fill();
    ctx.strokeStyle = cssVar("--border-strong");
    ctx.lineWidth = 1;
    ctx.stroke();
    lines.forEach(function writeLine(line, index) {
      ctx.font = (index === 0 ? "800" : "700") + " 11px " + family;
      ctx.fillStyle = index === 0 ? cssVar("--primary") : cssVar("--ink");
      ctx.textAlign = "left";
      ctx.fillText(line, left + 10, top + 17 + index * 15);
    });
    ctx.restore();
  }

  function recallAtTime(points, time) {
    if (!points || !points.length) {
      return null;
    }
    if (time <= points[0].time) {
      return points[0].recall;
    }
    for (let index = 1; index < points.length; index += 1) {
      if (points[index].time >= time) {
        const before = points[index - 1];
        const after = points[index];
        const span = after.time - before.time;
        const ratio = span <= 0 ? 0 : (time - before.time) / span;
        return before.recall + (after.recall - before.recall) * ratio;
      }
    }
    return points[points.length - 1].recall;
  }

  function courseColor(courseId) {
    const index = Math.max(0, state.workspace.courses.findIndex(function findCourse(course) { return course.id === courseId; }));
    const palette = coursePalettes[state.theme] || coursePalettes.light;
    return palette[index % palette.length];
  }

  function examHorizon() {
    return state.workspace.courses.reduce(function maxDay(maximum, course) {
      return Math.max(maximum, course.examDay);
    }, 1);
  }

  function fitText(ctx, text, maxWidth) {
    const label = String(text);
    if (ctx.measureText(label).width <= maxWidth) {
      return label;
    }
    const ellipsis = "...";
    let cut = label.length;
    while (cut > 1 && ctx.measureText(label.slice(0, cut) + ellipsis).width > maxWidth) {
      cut -= 1;
    }
    const hardCut = cut;
    const wordBoundary = label.lastIndexOf(" ", hardCut);
    if (wordBoundary > 2) {
      cut = wordBoundary;
    }
    const shortened = label.slice(0, cut).replace(/[\s;,.:-]+$/, "");
    if (shortened && ctx.measureText(shortened + ellipsis).width <= maxWidth) {
      return shortened + ellipsis;
    }
    return hardCut > 2 ? label.slice(0, hardCut) + ellipsis : "";
  }

  function firstFittingLabel(ctx, candidates, maxWidth) {
    return candidates.find(function fits(text) {
      return text && ctx.measureText(text).width <= maxWidth;
    }) || "";
  }

  function courseShortName(course) {
    if (!course) {
      return "";
    }
    return course.shortName || course.name.split(" ")[0];
  }

  function timelineHourRange() {
    const settings = state.workspace.settings;
    const morning = settings.morningHour;
    const cutoff = engine.sleepCutoffHour(settings);
    const hours = [];
    state.workspace.availability.forEach(function eachEntry(entry) {
      entry.windows.forEach(function eachWindow(window) {
        const start = Math.max(window.start, morning);
        const end = Math.min(window.end, cutoff);
        if (end > start) {
          hours.push(start, end);
        }
      });
    });
    activeResult.blocks.forEach(function eachBlock(block) {
      hours.push(block.startMin / 60, block.endMin / 60);
    });
    state.workspace.courses.forEach(function eachCourse(course) {
      hours.push(course.examHour);
    });
    let minHour = hours.length ? Math.floor(Math.min.apply(null, hours)) : 6;
    let maxHour = hours.length ? Math.ceil(Math.max.apply(null, hours)) : 23;
    if (maxHour - minHour < 6) {
      maxHour = Math.min(24, minHour + 6);
      minHour = Math.max(0, maxHour - 6);
    }
    return { minHour, maxHour };
  }

  function drawTimeline() {
    if (!activeResult) {
      return;
    }
    const surface = setupCanvas(elements.timelineCanvas);
    const ctx = surface.ctx;
    const width = surface.width;
    const height = surface.height;
    const family = getComputedStyle(document.body).fontFamily;
    const horizon = examHorizon();
    const dayCount = horizon + 1;
    const margin = { left: 50, right: 16, top: 48, bottom: 62 };
    const plotWidth = width - margin.left - margin.right;
    const plotHeight = height - margin.top - margin.bottom;
    const columnWidth = plotWidth / dayCount;
    const range = timelineHourRange();
    const minHour = range.minHour;
    const maxHour = range.maxHour;
    const paper = cssVar("--card-warm");
    const border = cssVar("--border");
    const ink = cssVar("--ink");
    const muted = cssVar("--muted");
    const accent = cssVar("--accent");
    timelineRegions = [];

    ctx.fillStyle = paper;
    ctx.fillRect(0, 0, width, height);
    ctx.font = "700 10px " + family;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    function yForHour(hour) {
      return margin.top + (hour - minHour) / (maxHour - minHour) * (plotHeight - 34);
    }

    const hourStep = maxHour - minHour <= 16 ? 2 : 3;
    for (let hour = minHour; hour <= maxHour; hour += hourStep) {
      const y = yForHour(hour);
      ctx.strokeStyle = border;
      ctx.lineWidth = hour % 6 === 0 ? 1.2 : 0.55;
      ctx.beginPath();
      ctx.moveTo(margin.left, y);
      ctx.lineTo(width - margin.right, y);
      ctx.stroke();
      ctx.fillStyle = muted;
      ctx.textAlign = "right";
      ctx.font = "700 10px " + family;
      ctx.fillText(String(hour).padStart(2, "0") + ":00", margin.left - 8, y);
    }

    const loads = new Map();
    activeResult.blocks.forEach(function countLoad(block) {
      loads.set(block.day, (loads.get(block.day) || 0) + block.minutes);
    });
    // One label format for the whole row, so numbers never collide: minutes when every label
    // fits its column, then hours (4.5h), then bare hours, else only the selected day.
    ctx.font = "700 10px " + family;
    const loadLabels = [
      { font: "700 10px ", text: function minutesText(load) { return Math.round(load) + "m"; } },
      { font: "700 10px ", text: function hoursText(load) { return load ? engine.round(load / 60, 1) + "h" : ""; } },
      { font: "700 9px ", text: function bareHoursText(load) { return load ? String(engine.round(load / 60, 1)) : ""; } }
    ];
    const loadLabel = loadLabels.find(function fitsEveryColumn(format) {
      ctx.font = format.font + family;
      return Array.from(loads.values()).concat([0]).every(function fits(load) {
        return ctx.measureText(format.text(load)).width <= columnWidth - 4;
      });
    });
    const maxLoad = Math.max(60, state.workspace.settings.maxDailyStudyMinutes, Math.max.apply(null, Array.from(loads.values()).concat([0])));

    // Every weekday header uses the same length: Mon, then Mo, then M on the narrowest columns.
    ctx.font = "800 11px " + family;
    const weekdayLetters = [3, 2].find(function fitsEveryWeekday(letters) {
      return dayNames.every(function fits(name) { return ctx.measureText(name.slice(0, letters)).width <= columnWidth - 5; });
    }) || 1;

    for (let day = 0; day < dayCount; day += 1) {
      const x = margin.left + day * columnWidth;
      timelineRegions.push({ day, x0: x, x1: x + columnWidth });
      ctx.fillStyle = day % 2 === 0 ? "rgba(30, 58, 47, 0.025)" : "rgba(200, 90, 50, 0.025)";
      ctx.fillRect(x, margin.top, columnWidth, plotHeight - 20);
      ctx.strokeStyle = border;
      ctx.lineWidth = state.selectedDay === day ? 2.2 : 0.8;
      ctx.strokeRect(x, margin.top, columnWidth, plotHeight - 20);
      const progress = workspaceProgress();
      const closed = day < progress.replanFromDay || progress.skippedDays.includes(day);
      if (closed) {
        ctx.fillStyle = state.theme === "dark" ? "rgba(166, 177, 168, 0.10)" : "rgba(104, 116, 109, 0.08)";
        ctx.fillRect(x, margin.top, columnWidth, plotHeight - 20);
      }
      // Weekday plus date, such as "Mon 05-18"; narrow columns stack the two parts.
      const weekday = weekdayForPlanDay(day);
      const date = engine.dateForPlanDay(state.workspace.meta.startDate, day).slice(5);
      ctx.textAlign = "center";
      ctx.font = "800 11px " + family;
      const oneLine = weekday + " " + date;
      const fitsOneLine = ctx.measureText(oneLine).width <= columnWidth - 6;
      // Exam labels live in the header in the course color, above the date, so a study block
      // that starts right at exam time can never cover them.
      const examsToday = state.workspace.courses.filter(function examOnDay(course) { return course.examDay === day; });
      if (examsToday.length) {
        const shortNames = examsToday.map(courseShortName);
        const examNames = [
          examsToday.length === 1 ? examsToday[0].name + " exam" : "",
          shortNames.join(" + ") + (examsToday.length === 1 ? " exam" : " exams"),
          shortNames.join(" + "),
          examsToday.length + " exams"
        ];
        ctx.font = "800 10px " + family;
        let examLabel = firstFittingLabel(ctx, examNames, columnWidth - 4);
        if (!examLabel) {
          // Phone columns: one size smaller, still a whole word and never wider than its column.
          ctx.font = "800 9px " + family;
          examLabel = firstFittingLabel(ctx, examNames, columnWidth - 1);
        }
        if (examLabel) {
          ctx.fillStyle = examsToday.length === 1 ? courseColor(examsToday[0].id) : ink;
          ctx.fillText(examLabel, x + columnWidth / 2, fitsOneLine ? margin.top - 32 : margin.top - 42);
        }
        ctx.font = "800 11px " + family;
      }
      if (fitsOneLine) {
        ctx.fillStyle = state.selectedDay === day ? accent : ink;
        ctx.fillText(oneLine, x + columnWidth / 2, margin.top - 14);
      } else {
        ctx.fillStyle = state.selectedDay === day ? accent : ink;
        ctx.fillText(weekday.slice(0, weekdayLetters), x + columnWidth / 2, margin.top - 28);
        ctx.fillStyle = muted;
        ctx.font = "700 10px " + family;
        if (ctx.measureText(date).width <= columnWidth - 2) {
          ctx.fillText(date, x + columnWidth / 2, margin.top - 13);
        }
      }
      if (closed && columnWidth > 30) {
        ctx.fillStyle = muted;
        ctx.font = "700 10px " + family;
        ctx.fillText(progress.skippedDays.includes(day) ? "Day off" : "Past", x + columnWidth / 2, margin.top + plotHeight - 32);
      }
      const load = loads.get(day) || 0;
      const barWidth = Math.max(0, (columnWidth - 10) * Math.min(1, load / maxLoad));
      const barY = height - 48;
      ctx.fillStyle = "rgba(104, 116, 109, 0.18)";
      roundedRect(ctx, x + 5, barY, columnWidth - 10, 10, 5);
      ctx.fill();
      ctx.fillStyle = load > state.workspace.settings.maxDailyStudyMinutes ? cssVar("--danger") : accent;
      if (barWidth > 1) {
        roundedRect(ctx, x + 5, barY, barWidth, 10, 5);
        ctx.fill();
      }
      ctx.fillStyle = muted;
      if (loadLabel || state.selectedDay === day) {
        const format = loadLabel || loadLabels[1];
        ctx.font = format.font + family;
        ctx.fillText(format.text(load), x + columnWidth / 2, barY + 22);
      }
    }

    state.workspace.blocked.forEach(function drawBlocked(blockedWindow) {
      if (blockedWindow.day > horizon || blockedWindow.end <= minHour || blockedWindow.start >= maxHour) {
        return;
      }
      const x = margin.left + blockedWindow.day * columnWidth + 2;
      const widthBlocked = Math.max(3, columnWidth - 4);
      const y = yForHour(Math.max(minHour, blockedWindow.start));
      const h = Math.max(4, yForHour(Math.min(maxHour, blockedWindow.end)) - y);
      ctx.fillStyle = state.theme === "dark" ? "rgba(166, 177, 168, 0.12)" : "rgba(104, 116, 109, 0.10)";
      ctx.fillRect(x, y, widthBlocked, h);
      ctx.strokeStyle = state.theme === "dark" ? "rgba(166, 177, 168, 0.28)" : "rgba(104, 116, 109, 0.22)";
      ctx.lineWidth = 0.7;
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, widthBlocked, h);
      ctx.clip();
      for (let stripe = y - h; stripe < y + h; stripe += 7) {
        ctx.beginPath();
        ctx.moveTo(x, stripe);
        ctx.lineTo(x + widthBlocked, stripe + widthBlocked * 0.35);
        ctx.stroke();
      }
      ctx.restore();
    });

    activeResult.blocks.forEach(function drawBlock(block) {
      const x = margin.left + block.day * columnWidth + 4;
      const widthBlock = Math.max(5, columnWidth - 8);
      const y = yForHour(block.startMin / 60);
      const h = Math.max(7, yForHour(block.endMin / 60) - y - 1);
      ctx.fillStyle = courseColor(block.courseId);
      ctx.globalAlpha = block.done ? 0.55 : 0.9;
      roundedRect(ctx, x, y, widthBlock, h, Math.min(6, widthBlock / 3));
      ctx.fill();
      ctx.globalAlpha = 1;
      if (block.done) {
        ctx.strokeStyle = ink;
        ctx.lineWidth = 1.2;
        roundedRect(ctx, x + 0.6, y + 0.6, widthBlock - 1.2, h - 1.2, Math.min(6, widthBlock / 3));
        ctx.stroke();
      }
      if (widthBlock > 30 && h >= 13) {
        ctx.fillStyle = state.theme === "dark" ? "#101713" : "#FFFFFF";
        ctx.textAlign = "left";
        ctx.font = "800 11px " + family;
        const course = state.workspace.courses.find(function findCourse(item) { return item.id === block.courseId; });
        const prefix = block.done ? CHECK_MARK + " " : "";
        // Use the longest whole label that fits; never print a clipped word.
        const label = firstFittingLabel(ctx, [
          prefix + block.topicName,
          prefix + block.topicName.split(" ")[0],
          prefix + courseShortName(course),
          block.done ? CHECK_MARK : ""
        ], widthBlock - 8);
        if (label) {
          ctx.fillText(label, x + 4, y + h / 2 + 1);
        }
      }
    });

    state.workspace.courses.forEach(function markExam(course) {
      if (course.examDay > horizon) {
        return;
      }
      const x = margin.left + course.examDay * columnWidth + 2;
      const y = yForHour(course.examHour);
      const color = courseColor(course.id);
      ctx.fillStyle = color;
      roundedRect(ctx, x, y - 3, Math.max(4, columnWidth - 4), 6, 3);
      ctx.fill();
    });

    // The axis label sits in the left gutter, right-aligned like the hour labels, so it never
    // runs into the first day's load bar.
    ctx.fillStyle = ink;
    ctx.textAlign = "right";
    ctx.font = "800 10px " + family;
    ctx.fillText("Daily", margin.left - 8, height - 46);
    ctx.fillText(loadLabel === loadLabels[2] ? "hours" : "load", margin.left - 8, height - 33);
    ctx.textAlign = "left";
    ctx.fillStyle = muted;
    ctx.font = "700 10px " + family;
    ctx.fillText(firstFittingLabel(ctx, [
      "Colored bars mark exam start times; hatched bands are blocked commitments.",
      "Bars mark exam starts; hatching is blocked time.",
      "Bars: exam starts. Hatching: blocked."
    ], width - margin.left - 4), margin.left, height - 8);
  }

  function progressControlsHtml() {
    if (!hasProgress()) {
      return "";
    }
    const progress = workspaceProgress();
    const buttons = [];
    if (progress.replanFromDay > 0) {
      buttons.push("<button type='button' class='small-button' data-progress-action='undo-replan'>Undo re-plan</button>");
    }
    buttons.push("<button type='button' class='small-button danger-button' data-progress-action='clear'>Clear progress</button>");
    return "<div class='action-row compact-actions progress-actions'>" + buttons.join("") + "</div>";
  }

  function renderDayInspector() {
    if (!activeResult) {
      elements.dayInspector.innerHTML = "<strong>No valid plan yet.</strong> Correct the highlighted workspace entries to rebuild the schedule." + progressControlsHtml();
      if (elements.jumpToNextBlock) {
        elements.jumpToNextBlock.hidden = true;
        elements.jumpToNextBlock.onclick = null;
      }
      return;
    }
    const day = Math.min(state.selectedDay, examHorizon());
    state.selectedDay = day;
    const progress = workspaceProgress();
    const summary = activeResult.progress;
    const exams = state.workspace.courses.filter(function examOnDay(course) { return course.examDay === day; });
    const examText = exams.length ? " Exams: " + exams.map(function examName(course) { return course.name; }).join(", ") + "." : "";
    const isPast = day < progress.replanFromDay;
    const isSkipped = progress.skippedDays.includes(day);
    const dayHasDone = activeResult.blocks.some(function doneToday(block) { return block.day === day && block.done; });
    const items = [];
    activeResult.blocks.forEach(function blockItem(block, index) {
      if (block.day !== day) {
        return;
      }
      items.push("<li class='inspector-block" + (block.done ? " is-done" : "") + "'>" +
        "<button type='button' class='small-button done-toggle' data-block-index='" + index + "' aria-pressed='" + (block.done ? "true" : "false") + "'>" +
        (block.done ? "Done" : "Mark done") + "</button> " +
        "<span><span class='inspector-text'><strong>" + escapeHtml(block.start + "-" + block.end) + "</strong> " +
        escapeHtml(block.courseName) + ": " + escapeHtml(block.topicName) +
        " <span class='inspector-detail'>(" + block.minutes + " min, raw retrievability stays above 90% for about " + engine.round(block.stabilityAfter, 1) + " days)</span></span>" +
        (block.done && engine.finishedBlockConflicts(state.workspace, block).length ? "<span class='inspector-conflict'>Finished block is outside your current free time</span>" : "") +
        "</span></li>");
    });
    let status = "";
    if (isPast) {
      status = " This day is in the past for this plan, so only finished blocks count.";
    } else if (isSkipped) {
      status = " Day off: no study is planned here.";
    }
    const dayButtons = [];
    if (!isPast) {
      dayButtons.push("<button type='button' class='small-button primary-button' data-progress-action='missed-day'>Missed a day? Re-plan remaining</button>");
      dayButtons.push("<button type='button' class='small-button' data-progress-action='toggle-skip'" +
        (dayHasDone && !isSkipped ? " disabled title='This day already has finished blocks'" : "") + ">" +
        (isSkipped ? "Bring this day back" : "Take this day off") + "</button>");
    }
    const percentDone = summary.totalBlocks ? Math.round(summary.doneBlocks / summary.totalBlocks * 100) : 0;
    const progressHtml = "<div class='progress-line'><span>" + summary.doneBlocks + " of " + summary.totalBlocks + " blocks done (" + percentDone + "%)</span>" +
      "<progress max='" + Math.max(1, summary.totalBlocks) + "' value='" + summary.doneBlocks + "' aria-label='Study blocks finished'></progress></div>";
    elements.dayInspector.innerHTML = "<strong>" + escapeHtml(dayLabel(day)) + " (day " + day + ").</strong>" + escapeHtml(examText) + escapeHtml(status) +
      (items.length ? "<ul class='inspector-list'>" + items.join("") + "</ul>" : " No scheduled study blocks.") +
      (progressNote ? "<p class='progress-note'>" + escapeHtml(progressNote) + "</p>" : "") +
      progressHtml +
      (dayButtons.length ? "<div class='action-row compact-actions progress-actions'>" + dayButtons.join("") + "</div>" : "") +
      progressControlsHtml();

    // Show the Jump to Next Block link when a future unfinished block exists on or after the
    // currently inspected day, giving mobile users a one-tap path past the long timeline.
    // P1-8: an unfinished block on the inspected day itself is NOT skipped.
    if (elements.jumpToNextBlock) {
      const nextBlock = activeResult.blocks.find(function nextUpcoming(block) {
        return !block.history && !block.done && block.day >= day;
      });
      if (nextBlock) {
        elements.jumpToNextBlock.hidden = false;
        elements.jumpToNextBlock.textContent = "Jump to Next Block (day " + nextBlock.day + ", " + nextBlock.start + ")";
        elements.jumpToNextBlock.onclick = function jumpToNext() {
          state.selectedDay = nextBlock.day;
          renderDayInspector();
          drawTimeline();
          elements.dayInspector.scrollIntoView({ behavior: "smooth", block: "start" });
        };
      } else {
        elements.jumpToNextBlock.hidden = true;
        elements.jumpToNextBlock.onclick = null;
      }
    }
  }

  // Applies a progress change, re-optimizes immediately, and reports how recall moved.
  function applyProgressChange(nextWorkspace, describe) {
    const before = comparison ? resultForStrategy(state.strategy).metrics.examRecallPercent : null;
    state.workspace = nextWorkspace;
    markUserEdit();
    window.clearTimeout(refreshTimer);
    recompute(false);
    if (describe && activeResult) {
      const after = activeResult.metrics.examRecallPercent;
      progressNote = describe + (before == null ? "" : " Exam-day recall " + percent(after) + " (was " + percent(before) + ").");
      renderDayInspector();
    }
  }

  function handleProgressClick(event) {
    const button = event.target.closest("button");
    if (!button || button.disabled) {
      return;
    }
    try {
      if (button.dataset.blockIndex != null) {
        const block = activeResult && activeResult.blocks[Number(button.dataset.blockIndex)];
        if (!block) {
          return;
        }
        progressNote = "";
        applyProgressChange(engine.setBlockDone(state.workspace, block, !block.done), "");
        return;
      }
      const action = button.dataset.progressAction;
      const day = state.selectedDay;
      if (action === "missed-day") {
        const next = engine.replanAfterMissedDay(state.workspace, day);
        state.selectedDay = Math.min(examHorizon(), day + 1);
        applyProgressChange(next, "Re-planned from " + dayLabel(Math.min(21, day + 1)) + ": unfinished blocks up to " + dayLabel(day) + " were moved into the days still ahead.");
      } else if (action === "toggle-skip") {
        const wasSkipped = workspaceProgress().skippedDays.includes(day);
        applyProgressChange(engine.toggleSkippedDay(state.workspace, day), wasSkipped ? dayLabel(day) + " is open for study again." : dayLabel(day) + " is now a day off.");
      } else if (action === "undo-replan") {
        applyProgressChange(engine.undoReplan(state.workspace), "Re-plan undone.");
      } else if (action === "clear") {
        if (window.confirm("Clear every finished block, day off, and re-plan?")) {
          const validation = engine.validateWorkspace(state.workspace);
          const base = validation.valid ? validation.workspace : state.workspace;
          if (validation.valid) {
            applyProgressChange(engine.clearProgress(base), "Progress cleared.");
          } else {
            delete state.workspace.progress;
            progressNote = "";
            scheduleRecompute();
          }
        }
      }
    } catch (error) {
      progressNote = error && error.message ? error.message : "That change could not be applied.";
      renderDayInspector();
    }
  }

  function drawLine(ctx, points, xFor, yFor, color, width, dashed) {
    if (!points.length) {
      return;
    }
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    if (dashed) {
      ctx.setLineDash([6, 5]);
    }
    ctx.beginPath();
    points.forEach(function pointTo(point, index) {
      const x = xFor(point.time);
      const y = yFor(point.recall);
      if (index === 0) {
        ctx.moveTo(x, y);
      } else {
        ctx.lineTo(x, y);
      }
    });
    ctx.stroke();
    ctx.restore();
  }

  function curveSummaryLines(time, spacedCourses, cramName) {
    const lines = ["Day " + engine.round(time, 2) + ": spaced vs " + cramName];
    spacedCourses.slice(0, 4).forEach(function inspectCourse(course) {
      const cramCourse = forecastCram.courses.find(function findCourse(item) { return item.id === course.id; });
      const spacedRecall = recallAtTime(course.points, time);
      const cramRecall = cramCourse ? recallAtTime(cramCourse.points, time) : null;
      const shortName = course.name.length > 17 ? course.name.slice(0, 16) + "." : course.name;
      lines.push(shortName + ": " + percent((spacedRecall || 0) * 100) + " vs " + percent((cramRecall || 0) * 100));
    });
    if (spacedCourses.length > 4) {
      lines.push("+ " + (spacedCourses.length - 4) + " more courses");
    }
    return lines;
  }

  function drawRecallCurve() {
    if (!activeResult || !forecastSpaced || !forecastCram) {
      return;
    }
    const surface = setupCanvas(elements.curveCanvas);
    const ctx = surface.ctx;
    const width = surface.width;
    const height = surface.height;
    const family = getComputedStyle(document.body).fontFamily;
    const endTime = Math.max(1, forecastSpaced.endTime, forecastCram.endTime);
    const margin = { left: 52, right: 24, top: 40, bottom: 46 };
    const plotWidth = width - margin.left - margin.right;
    const plotHeight = height - margin.top - margin.bottom;
    const cramName = strategyName("cram_last_minute");
    elements.curveTitle.textContent = "Predicted Exam-Day Recall: Spaced Plan vs " + cramName;
    elements.curveHint.textContent = "Solid: spaced plan. Dashed: " + cramName + ".";
    const ink = cssVar("--ink");
    const muted = cssVar("--muted");
    const border = cssVar("--border");
    const accent = cssVar("--accent");
    ctx.fillStyle = cssVar("--card-warm");
    ctx.fillRect(0, 0, width, height);

    const selected = state.curveCourse;
    const spacedCourses = forecastSpaced.courses.filter(function selectedCourse(course) {
      return selected === "all" || course.id === selected;
    });
    function cramFor(courseId) {
      return forecastCram.courses.find(function findCourse(item) { return item.id === courseId; });
    }
    let minRecall = 1;
    spacedCourses.forEach(function scanCourse(course) {
      const cramCourse = cramFor(course.id);
      course.points.concat(cramCourse ? cramCourse.points : []).forEach(function scanPoint(point) {
        minRecall = Math.min(minRecall, point.recall);
      });
    });
    // Zoom the recall axis to the plotted range so a few points of difference stay visible.
    const yMin = Math.max(0, Math.min(0.6, Math.floor((minRecall - 0.04) * 5) / 5));
    curvePlotMetrics = {
      left: margin.left,
      right: width - margin.right,
      top: margin.top,
      bottom: margin.top + plotHeight,
      endTime,
      width,
      height
    };

    function xFor(time) {
      return margin.left + time / endTime * plotWidth;
    }
    function yFor(recall) {
      return margin.top + (1 - (recall - yMin) / (1 - yMin)) * plotHeight;
    }

    ctx.font = "700 10px " + family;
    for (let tick = 0; tick <= 4; tick += 1) {
      const recall = yMin + (1 - yMin) * tick / 4;
      const y = yFor(recall);
      ctx.strokeStyle = border;
      ctx.lineWidth = tick === 0 ? 1.2 : 0.7;
      ctx.beginPath();
      ctx.moveTo(margin.left, y);
      ctx.lineTo(width - margin.right, y);
      ctx.stroke();
      ctx.fillStyle = muted;
      ctx.textAlign = "right";
      ctx.fillText(Math.round(recall * 100) + "%", margin.left - 8, y + 3);
    }
    const dayStep = Math.max(1, Math.ceil(endTime / 10));
    for (let day = 0; day <= endTime + 1e-9; day += dayStep) {
      const x = xFor(day);
      ctx.strokeStyle = border;
      ctx.lineWidth = 0.6;
      ctx.beginPath();
      ctx.moveTo(x, margin.top);
      ctx.lineTo(x, margin.top + plotHeight);
      ctx.stroke();
      ctx.fillStyle = muted;
      ctx.textAlign = "center";
      ctx.fillText("D" + day, x, height - 24);
    }

    const placedLabels = [];
    function placeLabel(text, x, y, align) {
      // Skip a label that would collide with one already drawn (narrow screens, close exams).
      const textWidth = ctx.measureText(text).width;
      const left = align === "center" ? x - textWidth / 2 : (align === "right" ? x - textWidth : x);
      const box = { left: left - 3, right: left + textWidth + 3, top: y - 9, bottom: y + 3 };
      if (placedLabels.some(function collides(other) {
        return box.left < other.right && other.left < box.right && box.top < other.bottom && other.top < box.bottom;
      })) {
        return;
      }
      placedLabels.push(box);
      ctx.textAlign = align;
      ctx.fillText(text, x, y);
    }

    spacedCourses.forEach(function drawCourse(course) {
      const cramCourse = cramFor(course.id);
      const color = courseColor(course.id);
      if (cramCourse) {
        drawLine(ctx, cramCourse.points, xFor, yFor, color, 1.7, true);
      }
      drawLine(ctx, course.points, xFor, yFor, color, selected === "all" ? 2.3 : 3.2, false);
      const examX = xFor(course.examTime);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 3]);
      ctx.beginPath();
      ctx.moveTo(examX, margin.top);
      ctx.lineTo(examX, margin.top + plotHeight);
      ctx.stroke();
      ctx.setLineDash([]);
      if (cramCourse) {
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(examX, yFor(cramCourse.examRecall), 4.5, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(examX, yFor(course.examRecall), 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.font = "800 10px " + family;
      const courseLabel = fitText(ctx, course.name, 90) || course.name.slice(0, 3);
      const halfLabel = ctx.measureText(courseLabel).width / 2;
      placeLabel(courseLabel, Math.max(margin.left + halfLabel, Math.min(width - 4 - halfLabel, examX)), margin.top - 8, "center");
      const nearRight = examX > width - margin.right - 40;
      placeLabel(percent(course.examRecall * 100, 0), examX + (nearRight ? -8 : 8), yFor(course.examRecall) - 8, nearRight ? "right" : "left");
    });

    ctx.fillStyle = ink;
    ctx.textAlign = "left";
    ctx.font = "800 11px " + family;
    let headline;
    let shortHeadline;
    if (selected === "all") {
      headline = "Exam-day recall: " + percent(forecastSpaced.examReadinessPercent) + " spaced vs " + percent(forecastCram.examReadinessPercent) + " " + cramName;
      shortHeadline = "Exam day: " + percent(forecastSpaced.examReadinessPercent) + " vs " + percent(forecastCram.examReadinessPercent);
    } else if (spacedCourses.length) {
      const cramCourse = cramFor(spacedCourses[0].id);
      headline = spacedCourses[0].name + " on exam day: " + percent(spacedCourses[0].examRecall * 100) + " spaced vs " + percent((cramCourse ? cramCourse.examRecall : 0) * 100) + " " + cramName;
      shortHeadline = "Exam day: " + percent(spacedCourses[0].examRecall * 100) + " vs " + percent((cramCourse ? cramCourse.examRecall : 0) * 100);
    } else {
      headline = "Exam-day recall";
      shortHeadline = headline;
    }
    const headlineRoom = width - margin.left - margin.right;
    ctx.fillText(ctx.measureText(headline).width <= headlineRoom ? headline : shortHeadline, margin.left, 16);

    const targetGuide = spacedCourses.length ? spacedCourses.reduce(function sumTarget(sum, forecastCourse) {
      const workspaceCourse = state.workspace.courses.find(function findCourse(item) { return item.id === forecastCourse.id; });
      if (!workspaceCourse) {
        return sum;
      }
      const topicWeightTotal = workspaceCourse.topics.reduce(function sumWeight(total, topic) { return total + topic.weight; }, 0);
      const courseTarget = workspaceCourse.topics.reduce(function sumWeightedTarget(total, topic) {
        return total + (topic.targetRecall == null ? workspaceCourse.targetRecall : topic.targetRecall) * topic.weight;
      }, 0) / topicWeightTotal;
      return sum + courseTarget * workspaceCourse.weight;
    }, 0) / spacedCourses.reduce(function sumCourseWeight(sum, forecastCourse) {
      const workspaceCourse = state.workspace.courses.find(function findCourse(item) { return item.id === forecastCourse.id; });
      return sum + (workspaceCourse ? workspaceCourse.weight : 0);
    }, 0) : 0.82;
    if (targetGuide >= yMin) {
      ctx.strokeStyle = accent;
      ctx.setLineDash([3, 4]);
      ctx.beginPath();
      ctx.moveTo(margin.left, yFor(targetGuide));
      ctx.lineTo(width - margin.right, yFor(targetGuide));
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = muted;
      ctx.textAlign = "left";
      ctx.font = "700 10px " + family;
      ctx.fillText("Target " + percent(targetGuide * 100, 0), margin.left + 4, yFor(targetGuide) - 6);
    }
    elements.curveLegend.innerHTML = spacedCourses.map(function legendItem(course) {
      const color = courseColor(course.id);
      return "<span class='legend-item'><span class='legend-swatch' style='background:" + color + "'></span>" + escapeHtml(course.name) + "</span>";
    }).join("");

    if (curveHover && finiteTime(curveHover.time)) {
      const time = Math.max(0, Math.min(endTime, curveHover.time));
      const x = xFor(time);
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1.1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(x, margin.top);
      ctx.lineTo(x, margin.top + plotHeight);
      ctx.stroke();
      ctx.setLineDash([]);
      spacedCourses.slice(0, 4).forEach(function markCourse(course) {
        const cramCourse = cramFor(course.id);
        const spacedRecall = recallAtTime(course.points, time);
        const cramRecall = cramCourse ? recallAtTime(cramCourse.points, time) : null;
        if (spacedRecall != null) {
          ctx.fillStyle = courseColor(course.id);
          ctx.beginPath();
          ctx.arc(x, yFor(spacedRecall), 3.4, 0, Math.PI * 2);
          ctx.fill();
        }
        if (cramRecall != null) {
          ctx.strokeStyle = courseColor(course.id);
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.arc(x, yFor(cramRecall), 3.8, 0, Math.PI * 2);
          ctx.stroke();
        }
      });
      const lines = curveSummaryLines(time, spacedCourses, cramName);
      const tooltipY = finiteTime(curveHover.y) ? curveHover.y : margin.top + plotHeight * 0.35;
      drawCanvasTooltip(ctx, x, tooltipY, lines, width, height);
      if (curveHover.fromKeyboard) {
        elements.curveReadout.textContent = lines.join(". ");
      }
    }
  }

  function finiteTime(value) {
    return typeof value === "number" && Number.isFinite(value);
  }

  function drawArrow(ctx, x1, y1, x2, y2, color) {
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    const bend = (y2 - y1) * 0.25;
    ctx.bezierCurveTo(x1 + 18, y1 + bend, x2 - 18, y2 - bend, x2, y2);
    ctx.stroke();
    const angle = Math.atan2(y2 - y1, x2 - x1);
    ctx.beginPath();
    ctx.moveTo(x2, y2);
    ctx.lineTo(x2 - 7 * Math.cos(angle - 0.45), y2 - 7 * Math.sin(angle - 0.45));
    ctx.lineTo(x2 - 7 * Math.cos(angle + 0.45), y2 - 7 * Math.sin(angle + 0.45));
    ctx.closePath();
    ctx.fill();
  }

  function drawPodMap() {
    const surface = setupCanvas(elements.podCanvas);
    const ctx = surface.ctx;
    const width = surface.width;
    const height = surface.height;
    const ink = cssVar("--ink");
    const muted = cssVar("--muted");
    const border = cssVar("--border");
    const primary = cssVar("--primary");
    const accent = cssVar("--accent");
    ctx.fillStyle = cssVar("--card-warm");
    ctx.fillRect(0, 0, width, height);
    podHitRegions = [];
    const students = state.workspace.pod.students;
    if (!students || students.length < 2) {
      ctx.fillStyle = muted;
      ctx.font = "800 15px " + getComputedStyle(document.body).fontFamily;
      ctx.fillText("Add at least two classmates to reveal shared windows.", 26, 54);
      ctx.font = "700 12px " + getComputedStyle(document.body).fontFamily;
      ctx.fillText("The study pod preset includes a complete four-person example.", 26, 78);
      elements.podMatchList.innerHTML = "";
      return;
    }

    ctx.font = "800 11px " + getComputedStyle(document.body).fontFamily;
    const maxLabelWidth = Math.max(60, Math.min(150, width * 0.24));
    function fitLabel(text) {
      const label = String(text);
      if (ctx.measureText(label).width <= maxLabelWidth) {
        return label;
      }
      let cut = label.length;
      while (cut > 1 && ctx.measureText(label.slice(0, cut) + "...").width > maxLabelWidth) {
        cut -= 1;
      }
      return label.slice(0, cut) + "...";
    }
    const labelWidth = students.reduce(function widest(widthSoFar, student) {
      return Math.max(widthSoFar, ctx.measureText(fitLabel(student.name)).width);
    }, ctx.measureText("Full pod").width);
    const margin = { left: Math.ceil(labelWidth) + 20, right: 18, top: 38, bottom: 30 };
    const gridWidth = width - margin.left - margin.right;
    const dayWidth = gridWidth / 7;
    const rowHeight = Math.min(44, (height - margin.top - margin.bottom - 34) / students.length);
    const fullLaneY = margin.top + 4;
    const firstRowY = margin.top + 36;

    ctx.font = "800 10px " + getComputedStyle(document.body).fontFamily;
    ctx.textAlign = "center";
    for (let day = 0; day < 7; day += 1) {
      const x = margin.left + day * dayWidth;
      ctx.fillStyle = muted;
      ctx.fillText(dayNames[day], x + dayWidth / 2, margin.top - 14);
      ctx.strokeStyle = border;
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(x, margin.top);
      ctx.lineTo(x, height - margin.bottom);
      ctx.stroke();
    }
    ctx.strokeStyle = border;
    ctx.beginPath();
    ctx.moveTo(width - margin.right, margin.top);
    ctx.lineTo(width - margin.right, height - margin.bottom);
    ctx.stroke();

    const allWindowMinutes = students.reduce(function collectWindowMinutes(minutes, student) {
      student.freeWindows.forEach(function addWindow(window) {
        minutes.push(Math.round(window.start * 60), Math.round(window.end * 60));
      });
      return minutes;
    }, []);
    const rawMinMinute = allWindowMinutes.length ? Math.min.apply(null, allWindowMinutes) : 0;
    const rawMaxMinute = allWindowMinutes.length ? Math.max.apply(null, allWindowMinutes) : 1440;
    const scaleMin = Math.max(0, Math.floor((rawMinMinute - 30) / 30) * 30);
    const scaleMax = Math.min(1440, Math.max(scaleMin + 240, Math.ceil((rawMaxMinute + 30) / 30) * 30));
    const scaleSpan = scaleMax - scaleMin;

    function xForWeekly(day, minute) {
      const scaledMinute = Math.max(scaleMin, Math.min(scaleMax, minute));
      return margin.left + day * dayWidth + (scaledMinute - scaleMin) / scaleSpan * dayWidth;
    }

    ctx.fillStyle = ink;
    ctx.textAlign = "left";
    ctx.font = "800 10px " + getComputedStyle(document.body).fontFamily;
    ctx.fillText("Full pod", 8, fullLaneY + 8);
    if (podResult && podResult.fullIntersection.intervals.length) {
      podResult.fullIntersection.intervals.forEach(function drawShared(interval) {
        const x1 = xForWeekly(interval.day, interval.startMin);
        const x2 = xForWeekly(interval.day, interval.endMin === 1440 ? 1439 : interval.endMin);
        ctx.fillStyle = primary;
        roundedRect(ctx, x1, fullLaneY, Math.max(3, x2 - x1), 15, 7);
        ctx.fill();
        podHitRegions.push({
          x0: x1,
          x1: x2,
          y0: fullLaneY,
          y1: fullLaneY + 15,
          lines: ["Full pod overlap", dayNames[interval.day] + " " + minutesToTime(interval.startMin) + "-" + minutesToTime(interval.endMin), interval.minutes + " shared minutes"]
        });
      });
    } else {
      ctx.fillStyle = muted;
      ctx.fillText("No full-pod overlap", margin.left + 4, fullLaneY + 8);
    }

    const rowY = new Map();
    students.forEach(function drawStudent(student, index) {
      const y = firstRowY + index * rowHeight;
      rowY.set(student.id, y);
      ctx.fillStyle = ink;
      ctx.textAlign = "right";
      ctx.font = "800 11px " + getComputedStyle(document.body).fontFamily;
      ctx.fillText(fitLabel(student.name), margin.left - 10, y + rowHeight / 2);
      ctx.strokeStyle = border;
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      ctx.moveTo(margin.left, y + rowHeight);
      ctx.lineTo(width - margin.right, y + rowHeight);
      ctx.stroke();
      student.freeWindows.forEach(function drawWindow(window) {
        const startMin = Math.round(window.start * 60);
        const endMin = Math.round(window.end * 60);
        const x1 = xForWeekly(window.day, startMin);
        const x2 = xForWeekly(window.day, endMin);
        const heightInset = Math.max(12, rowHeight - 15);
        ctx.fillStyle = index % 2 ? "rgba(62, 99, 140, 0.24)" : "rgba(30, 58, 47, 0.22)";
        roundedRect(ctx, x1, y + 7, Math.max(3, x2 - x1), heightInset, 6);
        ctx.fill();
        podHitRegions.push({
          x0: x1,
          x1: x2,
          y0: y + 7,
          y1: y + 7 + heightInset,
          lines: [student.name + " free window", dayNames[window.day] + " " + minutesToTime(startMin) + "-" + minutesToTime(endMin), Math.max(0, endMin - startMin) + " available minutes"]
        });
      });
    });

    if (podResult) {
      // P2: on narrow phones, coincident Tuesday markers (e.g. 1/2 and 3/5) overlapped
      // because labelY only had two vertical slots (+/-5px). Use five vertical slots when
      // the canvas is narrow so coincident markers stagger cleanly instead of overlapping.
      const isNarrowPod = width < 480;
      const verticalSlots = isNarrowPod ? 5 : 2;
      const verticalStep = isNarrowPod ? Math.max(9, Math.min(14, rowHeight * 0.32)) : 5;
      const markerRadius = isNarrowPod ? 7.5 : 8.5;
      podResult.matches.forEach(function drawMatch(match, index) {
        const teacherY = rowY.get(match.teacherId);
        const learnerY = rowY.get(match.learnerId);
        if (teacherY == null || learnerY == null) {
          return;
        }
        const x = xForWeekly(match.day, match.startMin + match.minutes / 2);
        const palette = coursePalettes[state.theme] || coursePalettes.light;
        const color = palette[index % palette.length];
        const laneStep = Math.min(13, dayWidth * 0.11);
        const laneOffset = ((index % 5) - 2) * laneStep;
        const arrowX1 = x + laneOffset * 0.3;
        const arrowX2 = x + 10 + laneOffset;
        drawArrow(ctx, arrowX1, teacherY + rowHeight / 2, arrowX2, learnerY + rowHeight / 2, color);
        podHitRegions.push({
          x0: Math.min(arrowX1, arrowX2) - 12,
          x1: Math.max(arrowX1, arrowX2) + 12,
          y0: Math.min(teacherY, learnerY) + 2,
          y1: Math.max(teacherY, learnerY) + rowHeight - 2,
          lines: [match.topic + " peer teaching", dayNames[match.day] + " " + match.start + "-" + match.end, match.teacherName + " teaches " + match.learnerName + " (" + engine.round(match.ratingGapMinutes, 1) + " rating-gap min)"]
        });
        ctx.fillStyle = color;
        ctx.textAlign = "center";
        const centerY = (teacherY + learnerY) / 2 + rowHeight / 2;
        const slotIndex = index % verticalSlots;
        const slotOffset = (slotIndex - (verticalSlots - 1) / 2) * verticalStep;
        const labelY = centerY + slotOffset;
        const labelX = x + 5 + laneOffset;
        ctx.beginPath();
        ctx.arc(labelX, labelY, markerRadius, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#FFFFFF";
        ctx.font = "800 10px " + getComputedStyle(document.body).fontFamily;
        ctx.fillText(String(index + 1), labelX, labelY + 3.5);
      });
    }

    ctx.fillStyle = muted;
    ctx.textAlign = "left";
    ctx.font = "700 11px " + getComputedStyle(document.body).fontFamily;
    const summary = podResult ? podResult.matches.length + " teaching sessions, " + podResult.totalRatingGapMinutes + " rating-gap minutes" : "No balanced matches yet";
    const timeScale = "time scale " + minutesToTime(scaleMin) + "-" + minutesToTime(scaleMax);
    const footerWidth = width - margin.left - 8;
    const fullFooter = summary + "; " + timeScale;
    let footerLines = [];
    if (ctx.measureText(fullFooter).width <= footerWidth) {
      footerLines = [fullFooter];
    } else {
      const compactSummary = podResult ? podResult.matches.length + " sessions, " + podResult.totalRatingGapMinutes + " rating-gap min" : summary;
      const shortSummary = podResult ? podResult.matches.length + " sessions, " + podResult.totalRatingGapMinutes + " gap-min" : summary;
      const compactScale = "time " + minutesToTime(scaleMin) + "-" + minutesToTime(scaleMax);
      const summaryText = ctx.measureText(compactSummary).width <= footerWidth ? compactSummary : shortSummary;
      footerLines = [fitText(ctx, summaryText, footerWidth) || summaryText.split(",")[0]];
      if (ctx.measureText(compactScale).width <= footerWidth) {
        footerLines.push(compactScale);
      }
    }
    const firstFooterY = height - (footerLines.length === 2 ? 23 : 11);
    footerLines.forEach(function drawFooter(line, index) {
      ctx.fillText(line, margin.left, firstFooterY + index * 13);
    });
    if (podHover) {
      drawCanvasTooltip(ctx, podHover.x, podHover.y, podHover.lines, width, height);
    }
    if (!podResult || !podResult.matches.length) {
      elements.podMatchList.innerHTML = "<p>No reciprocal peer-teaching sessions fit the current roster yet.</p>";
    } else {
      elements.podMatchList.innerHTML = "<p class='pod-independence-note'>These pairings are independent peer-study suggestions. They are not reserved in your solo conflict checks, so confirm a time with your partner before relying on it.</p>" +
        "<ol>" + podResult.matches.map(function matchItem(match) {
        return "<li><strong>" + escapeHtml(dayNames[match.day] + " " + match.start + "-" + match.end) + "</strong> " +
          escapeHtml(match.teacherName) + " teaches " + escapeHtml(match.learnerName) +
          " <span>" + escapeHtml(match.topic) + " (" + engine.round(match.ratingGapMinutes, 1) + " rating-gap min)</span></li>";
      }).join("") + "</ol>";
    }
  }

  function makeUniqueId(base, existing) {
    let candidate = base;
    let index = 2;
    while (existing.has(candidate)) {
      candidate = base + "_" + index;
      index += 1;
    }
    return candidate;
  }

  function countLabel(count, singular, plural) {
    return "(" + count + " " + (count === 1 ? singular : plural) + ")";
  }

  function renderCourseEditor() {
    elements.courseSummary.textContent = "Edit courses & topics " + countLabel(state.workspace.courses.length, "course", "courses");
    elements.courseEditor.innerHTML = state.workspace.courses.map(function courseHtml(course, courseIndex) {
      const topics = course.topics.map(function topicHtml(topic, topicIndex) {
        return "<div class='topic-row' data-course-index='" + courseIndex + "' data-topic-index='" + topicIndex + "'>" +
          "<label class='editor-field'>Topic<input type='text' data-topic-field='name' value='" + escapeHtml(topic.name) + "'></label>" +
          "<label class='editor-field'>Difficulty (1-10)<input type='number' min='1' max='10' step='0.5' data-topic-field='difficulty' value='" + topic.difficulty + "'></label>" +
          familiarityFieldHtml(topic) +
          "<label class='editor-field'>Weight<input type='number' min='0.2' max='20' step='0.1' data-topic-field='weight' value='" + topic.weight + "'></label>" +
          "<label class='editor-field'>Target recall (%)<input type='number' min='10' max='100' step='1' data-topic-field='targetRecall' data-percent-field='true' value='" + recallToPercentText(topic.targetRecall == null ? course.targetRecall : topic.targetRecall) + "'></label>" +
          "<label class='editor-field'>Days since last studied<input type='number' min='0' max='30' step='1' data-topic-field='daysSince' value='" + daysSinceText(topic) + "'></label>" +
          "<button type='button' class='small-button' data-action='remove-topic'>Remove</button>" +
          "</div>";
      }).join("");
      return "<article class='course-card' data-course-index='" + courseIndex + "'>" +
        "<header><h3>" + escapeHtml(course.name) + "</h3><button type='button' class='small-button danger-button' data-action='remove-course'>Remove</button></header>" +
        "<div class='inline-form-grid'>" +
        "<label class='editor-field wide-field'>Course name<input type='text' data-course-field='name' value='" + escapeHtml(course.name) + "'></label>" +
        "<label class='editor-field'>Exam day<input type='number' min='1' max='21' step='1' data-course-field='examDay' value='" + course.examDay + "'></label>" +
        "<label class='editor-field'>Exam hour<input type='number' min='0' max='23.5' step='0.5' data-course-field='examHour' value='" + course.examHour + "'></label>" +
        "<label class='editor-field'>Weight<input type='number' min='0.1' max='100' step='0.05' data-course-field='weight' value='" + course.weight + "'></label>" +
        "<label class='editor-field'>Target (%)<input type='number' min='10' max='100' step='1' data-course-field='targetRecall' data-percent-field='true' value='" + recallToPercentText(course.targetRecall) + "'></label>" +
        "</div>" + topics +
        "<div class='action-row compact-actions'><button type='button' class='small-button' data-action='add-topic'>Add topic</button></div>" +
        "</article>";
    }).join("");
  }

  // The select shows the nearest friendly level; the exact stability stays untouched until the
  // student picks a different level, so imported JSON keeps its precise value.
  function familiarityFieldHtml(topic) {
    const current = familiarityFor(topic.stability);
    const options = familiarityLevels.map(function optionFor(item) {
      return "<option value='" + item.level + "'" + (item.level === current.level ? " selected" : "") + ">" + escapeHtml(item.label) + "</option>";
    }).join("");
    return "<label class='editor-field'>Familiarity (1-5)<select data-topic-field='familiarity'>" + options + "</select></label>";
  }

  function minutesToTime(minutes) {
    return minutes === 1440 ? "24:00" : engine.hourLabel(minutes);
  }

  function formatPodWindows(windows) {
    return (windows || []).map(function formatWindow(window) {
      return dayNames[window.day] + " " + minutesToTime(Math.round(window.start * 60)) + "-" + minutesToTime(Math.round(window.end * 60));
    }).join("; ");
  }

  function podTopicNames() {
    const names = new Set();
    state.workspace.courses.forEach(function addCourse(course) { names.add(course.name); });
    state.workspace.pod.students.forEach(function addStudent(student) {
      Object.keys(student.confidence || {}).forEach(function addTopic(topic) { names.add(topic); });
    });
    return Array.from(names).sort(function byName(a, b) { return a.localeCompare(b); });
  }

  function confidenceRowHtml(topic, level) {
    return "<div class='confidence-row'>" +
      "<label class='editor-field'>Topic<input type='text' list='pod-topic-options' autocomplete='off' data-confidence-field='topic' value='" + escapeHtml(topic) + "'></label>" +
      "<label class='editor-field'>Confidence<input type='number' min='1' max='5' step='0.5' aria-label='Confidence from 1 to 5' data-confidence-field='level' value='" + escapeHtml(level) + "'></label>" +
      "<button type='button' class='small-button' data-pod-action='remove-confidence' aria-label='Remove topic " + escapeHtml(topic) + "'>Remove</button>" +
      "</div>";
  }

  function readConfidenceRows(card) {
    // Null prototype: a typed topic such as __proto__ becomes a plain key that validation rejects.
    const output = Object.create(null);
    card.querySelectorAll(".confidence-row").forEach(function readRow(row) {
      const topic = row.querySelector("[data-confidence-field='topic']").value.trim();
      const level = numericInputValue(row.querySelector("[data-confidence-field='level']").value, NaN);
      if (topic) {
        output[topic] = level;
      }
    });
    return output;
  }

  function addWindowRowHtml(studentIndex) {
    const options = dayNames.map(function optionFor(name, index) {
      return "<option value='" + index + "'>" + name + "</option>";
    }).join("");
    return "<div class='add-window-row'>" +
      "<label class='editor-field'>Day<select data-window-field='day' aria-label='Free window day for student " + (studentIndex + 1) + "'>" + options + "</select></label>" +
      "<label class='editor-field'>Start<input type='time' step='900' data-window-field='start' value='16:00'></label>" +
      "<label class='editor-field'>End<input type='time' step='900' data-window-field='end' value='18:00'></label>" +
      "<button type='button' class='small-button' data-pod-action='add-window'>Add free window</button>" +
      "<span class='window-status' role='status'></span>" +
      "</div>";
  }

  // Appends one structured window to the free-window text and runs the same strict parser, so a
  // half-typed draft already in the box is kept and still reported, never silently dropped.
  function addFreeWindow(card) {
    const daySelect = card.querySelector("[data-window-field='day']");
    const startInput = card.querySelector("[data-window-field='start']");
    const endInput = card.querySelector("[data-window-field='end']");
    const status = card.querySelector(".window-status");
    const textInput = card.querySelector("[data-student-field='freeWindows']");
    if (!daySelect || !startInput || !endInput || !textInput) {
      return;
    }
    const day = Number(daySelect.value);
    const start = startInput.value;
    const end = endInput.value;
    const parsed = engine.parsePodWindowsText(dayNames[day] + " " + start + "-" + end);
    if (!parsed.valid) {
      if (status) {
        status.textContent = "Pick a start time before the end time.";
      }
      endInput.setAttribute("aria-invalid", "true");
      return;
    }
    endInput.removeAttribute("aria-invalid");
    const existing = textInput.value.trim().replace(/;\s*$/, "");
    textInput.value = (existing ? existing + "; " : "") + dayNames[day] + " " + start + "-" + end;
    if (status) {
      status.textContent = "Added " + dayNames[day] + " " + start + "-" + end + ".";
    }
    updateStudentField(textInput);
  }

  function renderPodEditor() {
    // The editor is rebuilt from the model, so any unparsed draft text is gone with it.
    podDraftErrors = {};
    const students = state.workspace.pod.students;
    elements.podSummary.textContent = "Edit study-pod roster " + countLabel(students.length, "classmate", "classmates");
    elements.podTopicOptions.innerHTML = podTopicNames().map(function optionFor(name) {
      return "<option value='" + escapeHtml(name) + "'></option>";
    }).join("");
    if (!students.length) {
      elements.podEditor.innerHTML = "<div class='student-card'><strong>No roster yet.</strong><p class='editor-help'>Add two to six classmates, or load the four-person study pod preset.</p></div>";
      return;
    }
    elements.podEditor.innerHTML = students.map(function studentHtml(student, studentIndex) {
      const confidence = student.confidence || {};
      const rows = Object.keys(confidence).sort().map(function rowFor(topic) {
        return confidenceRowHtml(topic, confidence[topic]);
      }).join("");
      return "<article class='student-card' data-student-index='" + studentIndex + "'>" +
        "<header><h3>" + escapeHtml(student.name) + "</h3><button type='button' class='small-button danger-button' data-pod-action='remove-student'>Remove</button></header>" +
        "<div class='inline-form-grid'>" +
        "<label class='editor-field wide-field'>Name<input type='text' data-student-field='name' value='" + escapeHtml(student.name) + "'></label>" +
        "<label class='editor-field wide-field'>Free windows<input type='text' data-student-field='freeWindows' value='" + escapeHtml(formatPodWindows(student.freeWindows)) + "'></label>" +
        "</div>" +
        addWindowRowHtml(studentIndex) +
        "<div class='confidence-list'>" + rows + "</div>" +
        "<div class='action-row compact-actions'><button type='button' class='small-button' data-pod-action='add-confidence'>Add topic</button></div>" +
        "</article>";
    }).join("");
  }

  // Renders the personal availability editor: one row per day with editable start/end time
  // inputs for each free window and a daily cap number input. This replaces the JSON-only
  // workflow for personal study windows. The sample week (May 18, 2026) is labeled in the
  // section help text.
  function renderAvailabilityEditor() {
    if (!elements.availabilityEditor) {
      return;
    }
    // Preserve keyboard focus across re-renders: record which input was focused before
    // rebuilding the DOM, then restore focus to the equivalent input afterward. Without
    // this, editing a cap or time input drops focus to the body after every recompute.
    const active = document.activeElement;
    let focusTarget = null;
    if (active && elements.availabilityEditor.contains(active)) {
      const dayRow = active.closest("[data-availability-day]");
      const field = active.dataset ? active.dataset.availabilityField : null;
      if (dayRow && field) {
        const windowRow = active.closest("[data-window-index]");
        focusTarget = {
          day: dayRow.dataset.availabilityDay,
          field,
          windowIndex: windowRow ? windowRow.dataset.windowIndex : null
        };
      }
    }
    const availability = state.workspace.availability || [];
    const horizon = examHorizon();
    if (elements.availabilitySummary) {
      elements.availabilitySummary.textContent = "Edit personal study windows " + countLabel(availability.length, "day", "days");
    }
    const rows = [];
    for (let day = 0; day <= horizon; day += 1) {
      const entry = availability.find(function findEntry(item) { return item.day === day; });
      const windows = entry ? entry.windows : [];
      const maxMinutes = entry ? entry.maxMinutes : state.workspace.settings.maxDailyStudyMinutes;
      const windowRows = windows.map(function windowRow(window, windowIndex) {
        return "<div class='availability-window-row' data-availability-day='" + day + "' data-window-index='" + windowIndex + "'>" +
          "<label class='editor-field'>Start<input type='time' step='900' data-availability-field='start' value='" + minutesToTime(Math.round(window.start * 60)) + "'></label>" +
          "<label class='editor-field'>End<input type='time' step='900' data-availability-field='end' value='" + minutesToTime(Math.round(window.end * 60)) + "'></label>" +
          "<button type='button' class='small-button' data-availability-action='remove-window'>Remove</button>" +
          "</div>";
      }).join("");
      rows.push("<div class='availability-day-row' data-availability-day='" + day + "'>" +
        "<div class='availability-day-header'><strong>" + escapeHtml(dayLabel(day)) + " (day " + day + ")</strong>" +
        "<label class='editor-field availability-cap-field'>Cap (min)<input type='number' min='0' max='720' step='15' data-availability-field='maxMinutes' value='" + maxMinutes + "'></label></div>" +
        windowRows +
        "<div class='action-row compact-actions'><button type='button' class='small-button' data-availability-action='add-window'>Add window</button></div>" +
        "</div>");
    }
    elements.availabilityEditor.innerHTML = rows.join("");
    // Restore focus to the equivalent input after the rebuild.
    if (focusTarget) {
      let selector = "[data-availability-day='" + focusTarget.day + "'] ";
      if (focusTarget.windowIndex != null) {
        selector += "[data-window-index='" + focusTarget.windowIndex + "'] ";
      }
      selector += "[data-availability-field='" + focusTarget.field + "']";
      const restored = elements.availabilityEditor.querySelector(selector);
      if (restored && typeof restored.focus === "function") {
        restored.focus();
      }
    }
  }

  // Converts an HH:MM time input value to fractional hours for the workspace model.
  function timeInputToHours(value) {
    const match = /^(\d{1,2}):(\d{2})$/.exec(String(value || ""));
    if (!match) {
      return null;
    }
    const hours = Number(match[1]) + Number(match[2]) / 60;
    return hours >= 0 && hours <= 24 ? hours : null;
  }

  // An empty (or half-typed) number box stays "" in the draft, so validation reports it and
  // nothing is saved. Number("") would be 0, which silently turned a cleared exam hour into
  // midnight; null would fall back to a default.
  function numericInputValue(value, fallback) {
    if (String(value).trim() === "") {
      return "";
    }
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  }

  function percentInputValue(value, fallback) {
    const parsed = numericInputValue(value, fallback * 100);
    return parsed === "" ? "" : parsed / 100;
  }

  function daysSinceText(topic) {
    return topic.lastReviewDay === "" ? "" : Math.abs(topic.lastReviewDay);
  }

  function updateCourseField(target) {
    const card = target.closest("[data-course-index]");
    if (!card) {
      return;
    }
    const courseIndex = Number(card.dataset.courseIndex);
    const course = state.workspace.courses[courseIndex];
    if (!course) {
      return;
    }
    if (target.dataset.courseField) {
      const field = target.dataset.courseField;
      if (target.dataset.percentField) {
        course[field] = percentInputValue(target.value, course[field]);
      } else {
        course[field] = target.type === "number" ? numericInputValue(target.value, course[field]) : target.value;
      }
      scheduleRecompute();
      return;
    }
    if (target.dataset.topicField) {
      const row = target.closest("[data-topic-index]");
      const topicIndex = Number(row.dataset.topicIndex);
      const topic = course.topics[topicIndex];
      if (!topic) {
        return;
      }
      const field = target.dataset.topicField;
      if (field === "daysSince") {
        const days = numericInputValue(target.value, daysSinceText(topic));
        topic.lastReviewDay = days === "" || days === 0 ? days : 0 - days;
      } else if (field === "familiarity") {
        const level = familiarityLevels.find(function byLevel(item) { return item.level === Number(target.value); });
        if (level) {
          topic.stability = level.stability;
        }
      } else if (target.dataset.percentField) {
        topic[field] = percentInputValue(target.value, topic.targetRecall == null ? course.targetRecall : topic.targetRecall);
      } else {
        topic[field] = target.type === "number" ? numericInputValue(target.value, topic[field]) : target.value;
      }
      scheduleRecompute();
    }
  }

  // Finished blocks for a removed topic or course go with it, since they can no longer count.
  function dropCompletedFor(courseId, topicId) {
    const progress = state.workspace.progress;
    if (!progress || !Array.isArray(progress.completed)) {
      return;
    }
    progress.completed = progress.completed.filter(function keep(entry) {
      return !(entry.courseId === courseId && (topicId == null || entry.topicId === topicId));
    });
  }

  function handleCourseAction(button) {
    const card = button.closest("[data-course-index]");
    const courseIndex = card ? Number(card.dataset.courseIndex) : -1;
    const course = state.workspace.courses[courseIndex];
    const action = button.dataset.action;
    if (!course) {
      return;
    }
    if (action === "add-topic") {
      const ids = new Set(course.topics.map(function pickId(topic) { return topic.id; }));
      course.topics.push({
        id: makeUniqueId("topic", ids),
        name: "New topic",
        difficulty: 6,
        stability: 1.5,
        weight: 1,
        lastReviewDay: 0
      });
      renderCourseEditor();
      scheduleRecompute();
    } else if (action === "remove-topic") {
      const row = button.closest("[data-topic-index]");
      const topicIndex = Number(row.dataset.topicIndex);
      const removed = course.topics[topicIndex];
      course.topics.splice(topicIndex, 1);
      if (removed) {
        dropCompletedFor(course.id, removed.id);
      }
      renderCourseEditor();
      scheduleRecompute();
    } else if (action === "remove-course") {
      if (window.confirm("Remove " + course.name + " from this workspace?")) {
        state.workspace.courses.splice(courseIndex, 1);
        dropCompletedFor(course.id, null);
        renderCourseEditor();
        scheduleRecompute();
      }
    }
  }

  function updateStudentField(target) {
    const card = target.closest("[data-student-index]");
    if (!card) {
      return;
    }
    const studentIndex = Number(card.dataset.studentIndex);
    const student = state.workspace.pod.students[studentIndex];
    if (!student) {
      return;
    }
    if (target.dataset.confidenceField) {
      student.confidence = readConfidenceRows(card);
      scheduleRecompute();
      return;
    }
    const field = target.dataset.studentField;
    if (field === "name") {
      student.name = target.value;
    } else if (field === "freeWindows") {
      // A malformed segment such as "1 16:15-18:" is reported, never silently dropped; the
      // model keeps its last good windows and nothing is saved until the text parses.
      const parsed = engine.parsePodWindowsText(target.value);
      if (parsed.valid) {
        delete podDraftErrors[studentIndex];
        student.freeWindows = parsed.windows;
        target.removeAttribute("aria-invalid");
      } else {
        podDraftErrors[studentIndex] = parsed.errors;
        target.setAttribute("aria-invalid", "true");
      }
    }
    scheduleRecompute();
  }

  function inviteBaseUrl() {
    const href = String(window.location && window.location.href ? window.location.href : "");
    const hashIndex = href.indexOf("#");
    return hashIndex >= 0 ? href.slice(0, hashIndex) : href;
  }

  function copyInviteLink() {
    const validation = engine.validateWorkspace(state.workspace);
    if (!validation.valid || podDraftErrorList().length) {
      elements.inviteStatus.textContent = "Fix the highlighted entries before sharing the pod.";
      return;
    }
    if (validation.workspace.pod.students.length < 2) {
      elements.inviteStatus.textContent = "Add at least two classmates to share a pod.";
      return;
    }
    let link;
    try {
      link = inviteBaseUrl() + engine.podInviteHash(validation.workspace);
    } catch (error) {
      elements.inviteStatus.textContent = error.message;
      return;
    }
    const protocol = window.location && window.location.protocol ? window.location.protocol : "";
    const hostname = window.location && window.location.hostname ? window.location.hostname : "";
    const fromFile = protocol === "file:";
    const localOnly = fromFile || hostname === "localhost" || hostname.endsWith(".localhost") || /^127\./.test(hostname) || hostname === "0.0.0.0" || hostname === "[::1]";
    // A file path link would show the computer's folder names, so it is copied but not displayed.
    elements.inviteLinkOutput.hidden = fromFile;
    elements.inviteLinkOutput.value = link;
    const names = validation.workspace.pod.students.map(function pickName(student) { return student.name; }).join(", ");
    function copiedMessage() {
      elements.inviteStatus.textContent = localOnly ?
        "Link copied, but ExamBridge is open from this computer, so the link only opens here. Share it from the hosted copy so classmates can open it." :
        "Invite link copied. It holds " + names + " and your exam dates inside the link itself; nothing is uploaded.";
    }
    function selectForManualCopy() {
      elements.inviteLinkOutput.hidden = false;
      elements.inviteLinkOutput.focus();
      elements.inviteLinkOutput.select();
      elements.inviteStatus.textContent = localOnly ?
        "Copy the selected link. ExamBridge is open from this computer, so it only opens here; share it from the hosted copy." :
        "Copy the selected link and text it to your pod.";
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(link).then(copiedMessage, selectForManualCopy);
    } else {
      selectForManualCopy();
    }
  }

  function clearLocationHash() {
    if (window.history && window.history.replaceState && window.location) {
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    }
  }

  // Shows a join banner for a #pod= link. Nothing changes until the student presses Join, so a
  // link can never overwrite a saved plan on its own.
  function renderInviteBanner() {
    const banner = elements.inviteBanner;
    if (!pendingInvite) {
      banner.hidden = true;
      banner.innerHTML = "";
      return;
    }
    banner.hidden = false;
    if (!pendingInvite.valid) {
      banner.className = "invite-banner invite-error";
      banner.innerHTML = "<strong>This study-pod link could not be opened.</strong> " + escapeHtml(pendingInvite.errors[0] || "It is not a valid invite.") +
        " <button type='button' class='small-button' data-invite-action='dismiss'>Dismiss</button>";
      return;
    }
    banner.className = "invite-banner";
    const names = pendingInvite.pod.students.map(function pickName(student) { return student.name; });
    const exams = pendingInvite.summary.courses.map(function examText(course) {
      return course.name + " " + dateLabelFor(pendingInvite.summary.startDate, course.examDay);
    });
    banner.innerHTML = "<strong>Study-pod invite: " + escapeHtml(names.join(", ")) + ".</strong> " +
      (exams.length ? "Shared exams: " + escapeHtml(exams.join(", ")) + ". " : "") +
      "Joining replaces only your pod roster; your courses and plan stay yours. " +
      "<span class='action-row compact-actions'><button type='button' class='small-button primary-button' data-invite-action='join'>Join this pod</button>" +
      "<button type='button' class='small-button' data-invite-action='dismiss'>Dismiss</button></span>";
  }

  function readInviteFromLocation() {
    const hash = window.location && typeof window.location.hash === "string" ? window.location.hash : "";
    const invite = engine.podInviteFromHash(hash);
    if (invite) {
      pendingInvite = invite;
      renderInviteBanner();
    }
  }

  function handleInviteClick(event) {
    const button = event.target.closest("button[data-invite-action]");
    if (!button || !pendingInvite) {
      return;
    }
    if (button.dataset.inviteAction === "join" && pendingInvite.valid) {
      // decodePodInvite already returns a fresh, validated copy owned by this join.
      state.workspace.pod = pendingInvite.pod;
      pendingInvite = null;
      clearLocationHash();
      renderInviteBanner();
      markUserEdit();
      renderPodEditor();
      recompute(false);
      elements.inviteStatus.textContent = "Joined the shared study pod.";
      return;
    }
    pendingInvite = null;
    clearLocationHash();
    renderInviteBanner();
  }

  function shockLabel(id) {
    const def = engine.SHOCK_DEFS.find(function match(item) { return item.id === id; });
    return def ? def.label : String(id);
  }

  function selectedShockIds() {
    return engine.SHOCK_DEFS.map(function pick(def) { return def.id; }).filter(function active(id) {
      return shockSelection.includes(id);
    });
  }

  function signedPercent(value) {
    const rounded = Math.round(value * 10) / 10;
    return (rounded > 0 ? "+" : "") + rounded.toFixed(1) + "%";
  }

  function signedMinutes(value) {
    if (value === 0) {
      return "no change";
    }
    return (value > 0 ? "+" : "") + value + " min";
  }

  function shockDeltaRowHtml(label, beforeText, afterText, changeText) {
    return "<div class='shock-delta-row'><span class='shock-delta-label'>" + escapeHtml(label) + "</span>" +
      "<span class='shock-delta-values'><span>" + escapeHtml(beforeText) + "</span>" +
      "<span class='shock-delta-arrow'>to</span>" +
      "<span>" + escapeHtml(afterText) + "</span></span>" +
      "<span class='shock-delta-change'>" + escapeHtml(changeText) + "</span></div>";
  }

  function deadlinePreviewHtml(deadline) {
    if (!deadline) {
      return "";
    }
    function dateHtml(day) {
      const iso = engine.dateForPlanDay(state.workspace.meta.startDate, day);
      return "<time datetime='" + iso + "'>" + dayLabel(day) + "</time>";
    }
    const count = deadline.displacedBlocks;
    const impact = count === 0 ? "No original review ends past the new deadline." :
      count + (count === 1 ? " original review ends" : " original reviews end") + " too late for the new deadline.";
    const next = deadline.nextReview;
    const action = next ? "Next, review " + escapeHtml(next.topicName) + " on " + dateHtml(next.day) +
      " at " + next.start + " (" + next.minutes + " min)." : "No unfinished review is scheduled for this course.";
    return "<div class='shock-deadline'><strong>" + escapeHtml(deadline.courseName) + " moves from " +
      dateHtml(deadline.fromDay) + " to " + dateHtml(deadline.toDay) + "</strong>" +
      "<span>" + impact + " Estimated course recall for the selected shocks goes from " +
      percent(deadline.beforeRecall) + " to " + percent(deadline.afterRecall) + ".</span>" +
      "<span>" + action + "</span></div>";
  }

  function renderShockPanel() {
    elements.shockToggleButtons.forEach(function eachButton(button) {
      const active = shockSelection.includes(button.dataset.shock);
      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", active ? "true" : "false");
    });
    const hasSelection = shockSelection.length > 0;
    elements.applyShockButton.disabled = !hasSelection || !shockPreview;
    elements.clearShockButton.disabled = !hasSelection;
    if (!hasSelection) {
      elements.shockDeltas.innerHTML = "<p class='shock-empty'>Toggle a shock to see the exact before vs after impact on your plan. Nothing changes until you apply it.</p>";
      return;
    }
    if (draftInvalid || !lastValidWorkspace) {
      elements.shockDeltas.innerHTML = "<p class='shock-empty'>Fix the highlighted entries to run the stress test.</p>";
      return;
    }
    if (!shockPreview) {
      elements.shockDeltas.innerHTML = "<p class='shock-empty'>Building the shocked plan...</p>";
      return;
    }
    const beforeBelow = shockPreview.before.coursesBelowTarget;
    const afterBelow = shockPreview.after.coursesBelowTarget;
    const rows = [
      shockDeltaRowHtml("Weakest topic", percent(shockPreview.before.worstTopicRecallPercent), percent(shockPreview.after.worstTopicRecallPercent), signedPercent(shockPreview.deltas.worstTopicRecallPercent)),
      shockDeltaRowHtml("Exam-day recall", percent(shockPreview.before.examRecallPercent), percent(shockPreview.after.examRecallPercent), signedPercent(shockPreview.deltas.examRecallPercent)),
      shockDeltaRowHtml("Study time", shockPreview.before.totalMinutes + " min", shockPreview.after.totalMinutes + " min", signedMinutes(shockPreview.deltas.totalMinutes)),
      shockDeltaRowHtml("Courses below target",
        beforeBelow.length ? beforeBelow.join(", ") : "none",
        afterBelow.length ? afterBelow.join(", ") : "none",
        shockPreview.deltas.newlyBelowTarget.length ? "New: " + shockPreview.deltas.newlyBelowTarget.join(", ") : "No new courses")
    ];
    const notes = shockPreview.applied.filter(function notOk(entry) { return !entry.ok; }).map(function noteHtml(entry) {
      return "<li>" + escapeHtml(shockLabel(entry.id) + ": " + (entry.error || "not applicable")) + "</li>";
    });
    // Show the actual computed sleep hours for the protect_sleep shock, not a static label.
    const sleepNotes = shockPreview.applied.filter(function isSleep(entry) {
      return entry.ok && entry.id === "protect_sleep" && entry.protectedHours != null;
    }).map(function sleepNoteHtml(entry) {
      return "<li>Sleep guard raised from " + entry.previousHours + "h to " + entry.protectedHours + "h.</li>";
    });
    const sickNotes = shockPreview.applied.filter(function isSick(entry) {
      return entry.ok && entry.id === "sick_day" && entry.day != null;
    }).map(function sickNoteHtml(entry) {
      return "<li>Sick day skips day " + entry.day + " (the first day with a genuinely free block-sized window).</li>";
    });
    const allNotes = notes.concat(sleepNotes).concat(sickNotes);
    elements.shockDeltas.innerHTML = rows.join("") + deadlinePreviewHtml(shockPreview.deadline) +
      (allNotes.length ? "<ul class='shock-notes'>" + allNotes.join("") + "</ul>" : "");
  }

  // Re-runs the real optimizer on the shocked copy. Called on toggle, on every recompute, and
  // on strategy changes so the deltas always describe the plan the student is looking at.
  // The simulation runs on state.workspace, which every valid recompute replaces with the
  // engine-normalized workspace, never on an app-side clone.
  function refreshShockPreview() {
    shockSelection = selectedShockIds();
    if (!shockSelection.length || draftInvalid || !lastValidWorkspace) {
      shockPreview = null;
      shockPreviewSnapshot = { workspaceJSON: "", strategy: "" };
      renderShockPanel();
      // The advisor scope follows the shock preview: when the last shock is toggled off,
      // the advisor must refresh back to the live workspace instead of leaving stale
      // preview diagnostics active. Never return early without refreshing the advisor.
      refreshAdvisor();
      return;
    }
    try {
      shockPreview = engine.simulateShock(state.workspace, shockSelection, state.strategy);
      // v21 P1-4: capture the exact input snapshot so Apply shock can verify the live
      // workspace has not changed since this preview was generated.
      shockPreviewSnapshot = {
        workspaceJSON: engine.canonicalJSONStringify(engine.normalizeWorkspace(state.workspace)),
        strategy: state.strategy
      };
      elements.shockStatus.textContent = "";
    } catch (error) {
      shockPreview = null;
      shockPreviewSnapshot = { workspaceJSON: "", strategy: "" };
      elements.shockStatus.textContent = "The stress test could not run: " + error.message;
    }
    renderShockPanel();
    // The advisor scope follows the shock preview: when a preview is active the advisor
    // diagnoses the shocked workspace, and when it clears the advisor returns to the saved plan.
    refreshAdvisor();
  }

  function handleShockToggle(event) {
    const button = event.target.closest("button[data-shock]");
    if (!button) {
      return;
    }
    const id = button.dataset.shock;
    if (!engine.SHOCK_DEFS.some(function match(def) { return def.id === id; })) {
      return;
    }
    if (shockSelection.includes(id)) {
      shockSelection = shockSelection.filter(function keep(item) { return item !== id; });
    } else {
      shockSelection = shockSelection.concat([id]);
    }
    refreshShockPreview();
  }

  function applyShockToWorkspace() {
    if (!shockPreview || !shockSelection.length) {
      return;
    }
    // v21 P1-4: verify the live workspace and strategy still match what the preview was
    // computed against. A stale preview must never overwrite a newer cap or availability
    // edit. If anything changed, clear the preview and require a fresh one.
    const liveSnapshot = {
      workspaceJSON: engine.canonicalJSONStringify(engine.normalizeWorkspace(state.workspace)),
      strategy: state.strategy
    };
    if (liveSnapshot.workspaceJSON !== shockPreviewSnapshot.workspaceJSON ||
        liveSnapshot.strategy !== shockPreviewSnapshot.strategy) {
      shockSelection = [];
      shockPreview = null;
      shockPreviewSnapshot = { workspaceJSON: "", strategy: "" };
      renderShockPanel();
      refreshAdvisor();
      elements.shockStatus.textContent = "Your plan changed since this preview was generated. Toggle the stress test again to build a fresh preview.";
      return;
    }
    state.workspace = shockPreview.workspace;
    shockSelection = [];
    shockPreview = null;
    shockPreviewSnapshot = { workspaceJSON: "", strategy: "" };
    markUserEdit();
    renderCourseEditor();
    renderPodEditor();
    recompute(false);
    elements.shockStatus.textContent = "Shock applied to your workspace. Your plan now reflects the stress test.";
  }

  function clearShockTest() {
    shockSelection = [];
    shockPreview = null;
    shockPreviewSnapshot = { workspaceJSON: "", strategy: "" };
    renderShockPanel();
    refreshAdvisor();
    elements.shockStatus.textContent = "Stress test cleared. Your workspace was never changed.";
  }

  // Stress-Test Comparator (v22). Runs only when the student opens it, so boot is unchanged.
  // While a scenario is applied, the comparison and the reset both keep using the baseline
  // plan from before it. That baseline is saved beside the workspace, so the one-click reset
  // also survives a reload.
  function stressTestWasEdited() {
    const applied = engine.applyStressScenario(stressTest.baseline, stressTest.id);
    return !applied.ok || engine.canonicalJSONStringify(applied.workspace) !== engine.canonicalJSONStringify(state.workspace);
  }

  function readStoredStressTest(stored) {
    if (!stored || !engine.STRESS_SCENARIOS.some(function match(def) { return def.id === stored.id; })) {
      return null;
    }
    const baseline = engine.validateWorkspace(stored.baseline);
    if (!baseline.valid) {
      return null;
    }
    // P1-4: capture the original strategy alongside the baseline so Reset restores it cleanly
    // instead of claiming "Baseline restored exactly" while staying on a different strategy.
    const strategy = engine.isValidStrategy(stored.strategy) ? stored.strategy : null;
    return { id: stored.id, baseline: baseline.workspace, strategy };
  }

  // P1-4: date labels in the stress panel must use the baseline's own startDate, not the
  // edited workspace's, so a frozen comparison never displays shifted dates after the
  // student changes the week start date mid-scenario.
  function stressDayLabel(day) {
    const startDate = stressTest && stressTest.baseline ? stressTest.baseline.meta.startDate : state.workspace.meta.startDate;
    return dateLabelFor(startDate, day);
  }

  function stressChangeText(scenario) {
    const dayList = scenario.days.map(stressDayLabel).join(", ");
    if (scenario.id === "flu_outage") {
      return "No study on " + dayList;
    }
    if (scenario.id === "club_crunch") {
      return "35% less daily capacity on " + dayList;
    }
    return scenario.courseName + " exam moves from " + stressDayLabel(scenario.fromDay) + " to " + stressDayLabel(scenario.toDay);
  }

  function stressSparklineHtml(plan, baseline, peak) {
    const count = baseline.dailyMinutes.length;
    function points(minutes) {
      return baseline.dailyMinutes.map(function point(unused, day) {
        return (4 + day * 192 / Math.max(1, count - 1)).toFixed(1) + "," + (44 - (minutes[day] || 0) / peak * 38).toFixed(1);
      }).join(" ");
    }
    const label = "Study minutes per day: " + baseline.dailyMinutes.map(function dayText(unused, day) {
      return stressDayLabel(day) + " " + (plan.dailyMinutes[day] || 0);
    }).join(", ");
    return "<svg class='stress-spark' viewBox='0 0 200 48' preserveAspectRatio='none' role='img' aria-label='" + escapeHtml(label) + "'>" +
      "<polyline class='stress-spark-base' points='" + points(baseline.dailyMinutes) + "'></polyline>" +
      (plan === baseline ? "" : "<polyline class='stress-spark-plan' points='" + points(plan.dailyMinutes) + "'></polyline>") + "</svg>";
  }

  function stressRowHtml(label, value, swatch) {
    return "<div class='stress-row'><dt>" + (swatch ? "<span class='stress-swatch stress-" + swatch + "' aria-hidden='true'></span>" : "") +
      escapeHtml(label) + "</dt><dd>" + escapeHtml(value) + "</dd></div>";
  }

  function stressFloorHtml(plan) {
    if (plan.zeroCapacity) {
      return "<div class='stress-floor'><strong>No study</strong>" +
        "<span>Decay-only estimate; add free windows to build a plan</span></div>";
    }
    return "<div class='stress-floor'><strong>" + percent(plan.worstTopicRecallPercent) + "</strong>" +
      "<span>Lowest estimated recall (" + escapeHtml(plan.weakestTopicName) + ")</span></div>";
  }

  function stressScenarioHtml(scenario, baseline, peak, locked) {
    const active = Boolean(stressTest && stressTest.id === scenario.id);
    const head = "<article class='stress-card" + (active ? " is-applied" : "") + "'><h3>" + escapeHtml(scenario.label) + "</h3>";
    if (!scenario.ok) {
      return head + "<p class='stress-change'>Cannot run on this plan: " + escapeHtml(scenario.error) + ".</p></article>";
    }
    function part(name, minutes) {
      return minutes > 0 ? "<span class='stress-" + name + "' style='flex-grow:" + minutes + "'></span>" : "";
    }
    const recallRows = scenario.zeroCapacity
      ? stressRowHtml("New study time", "0 min (no study)") +
        stressRowHtml("Recall figures", "decay-only estimates, not plan metrics")
      : stressRowHtml("New study time", scenario.totalMinutes + " min") +
        stressRowHtml("Lowest recall change", signedPercent(scenario.deltas.worstTopicRecallPercent) + " pts") +
        stressRowHtml("Exam-day recall", percent(scenario.examRecallPercent) + " (" + signedPercent(scenario.deltas.examRecallPercent) + " pts)");
    return head + stressFloorHtml(scenario) +
      stressSparklineHtml(scenario, baseline, peak) +
      "<p class='stress-change'>" + escapeHtml(stressChangeText(scenario)) + "</p>" +
      "<div class='stress-bar' aria-hidden='true'>" + part("kept", scenario.keptMinutes) + part("moved", scenario.rescheduledMinutes) + part("uncovered", scenario.uncoveredMinutes) + "</div>" +
      "<dl class='stress-rows'>" +
      stressRowHtml("Kept in the same slot", scenario.keptMinutes + " min", "kept") +
      stressRowHtml("Rescheduled study", scenario.rescheduledMinutes + " min", "moved") +
      stressRowHtml("Review minutes lost", scenario.uncoveredMinutes + " min", "uncovered") +
      (scenario.addedMinutes > 0 ? stressRowHtml("Extra review added", scenario.addedMinutes + " min") : "") +
      recallRows +
      "</dl><button type='button' class='primary-button stress-apply' data-stress='" + scenario.id + "' aria-label='" +
      escapeHtml((active ? "Applied: " : "Simulate & Apply to Workspace: ") + scenario.label) + "'" + (active || locked ? " disabled" : "") + ">" +
      (active ? "Applied" : "Simulate &amp; Apply to Workspace") + "</button></article>";
  }

  function renderStressPanel() {
    const usable = !draftInvalid && Boolean(lastValidWorkspace);
    elements.stressCompareButton.disabled = !usable && !stressOpen;
    elements.stressCompareButton.textContent = stressOpen ? "Hide comparison" : "Compare 3 disruptions";
    elements.stressCompareButton.setAttribute("aria-expanded", stressOpen ? "true" : "false");
    const edited = Boolean(stressTest) && stressTestWasEdited();
    elements.stressResetButton.hidden = !stressTest;
    // Reset goes back to the plan from before the stress test, so say it first when that
    // would also drop edits made since.
    elements.stressResetButton.textContent = edited ? "Reset to baseline and drop later edits" : "Reset to baseline";
    elements.stressStatus.textContent = stressTest ? stressLabel(stressTest.id) + " is applied. Every panel shows the re-planned week." : "";
    elements.stressResults.hidden = !stressOpen;
    if (!stressOpen) {
      elements.stressResults.innerHTML = "";
      return;
    }
    if (!stressComparison) {
      elements.stressResults.innerHTML = "<p class='shock-empty'>Fix the highlighted entries to compare disruptions.</p>";
      return;
    }
    const baseline = stressComparison.baseline;
    const peak = Math.max.apply(null, stressComparison.scenarios.reduce(function gather(list, scenario) {
      return scenario.ok ? list.concat(scenario.dailyMinutes) : list;
    }, baseline.dailyMinutes.concat([1])));
    elements.stressResults.innerHTML = "<div class='stress-grid'><article class='stress-card'><h3>Baseline</h3>" +
      stressFloorHtml(baseline) + stressSparklineHtml(baseline, baseline, peak) +
      "<p class='stress-change'>" + (stressTest ? "Your plan before the stress test" : "Your current plan") + "</p>" +
      "<dl class='stress-rows'>" + stressRowHtml("Study time", baseline.totalMinutes + " min") +
      stressRowHtml("Exam-day recall", percent(baseline.examRecallPercent)) + "</dl></article>" +
      stressComparison.scenarios.map(function cardFor(scenario) {
        return stressScenarioHtml(scenario, baseline, peak, edited);
      }).join("") + "</div><p class='stress-key'><span class='stress-key-line' aria-hidden='true'></span>Study minutes per day" +
      "<span class='stress-key-line is-base' aria-hidden='true'></span>Baseline</p>";
  }

  // Called on open, on every recompute, and on strategy changes, so an open comparison always
  // describes the plan on screen.
  function refreshStressPanel() {
    stressComparison = null;
    if (stressOpen && !draftInvalid && lastValidWorkspace) {
      stressComparison = engine.compareStressScenarios(stressTest ? stressTest.baseline : state.workspace, state.strategy);
    }
    renderStressPanel();
  }

  function toggleStressPanel() {
    stressOpen = !stressOpen;
    refreshStressPanel();
  }

  function commitStressWorkspace(workspace) {
    window.clearTimeout(refreshTimer);
    state.workspace = workspace;
    progressNote = "";
    shockSelection = [];
    markUserEdit();
    renderCourseEditor();
    renderPodEditor();
    recompute(false);
  }

  function stressLabel(id) {
    return engine.STRESS_SCENARIOS.find(function match(def) { return def.id === id; }).label;
  }

  function handleStressApply(event) {
    const button = event.target.closest("button[data-stress]");
    // An edit clears the comparison at once and the debounced recompute rebuilds it, so a
    // scenario can never be applied over an edit it was not computed from.
    if (!button || !stressComparison || (stressTest && stressTestWasEdited())) {
      return;
    }
    const baseline = stressTest ? stressTest.baseline : engine.normalizeWorkspace(state.workspace);
    const applied = engine.applyStressScenario(baseline, button.dataset.stress);
    if (!applied.ok) {
      return;
    }
    // P1-4: capture the strategy in force when the baseline was taken, so Reset can restore
    // both the workspace and the strategy that produced the original plan.
    stressTest = { id: button.dataset.stress, baseline, strategy: stressTest ? stressTest.strategy : state.strategy };
    commitStressWorkspace(applied.workspace);
    elements.stressResetButton.focus();
  }

  function resetStressTest() {
    if (!stressTest) {
      return;
    }
    const edited = stressTestWasEdited();
    const baseline = stressTest.baseline;
    const baselineStrategy = stressTest.strategy;
    stressTest = null;
    // P1-4: restore the original strategy along with the baseline workspace, so "Baseline
    // restored exactly" is true for both the plan and the strategy that produced it.
    if (baselineStrategy && baselineStrategy !== state.strategy) {
      state.strategy = baselineStrategy;
    }
    commitStressWorkspace(baseline);
    elements.stressStatus.textContent = "Baseline restored exactly." + (edited ? " Edits made during the stress test were dropped." : "");
    elements.stressCompareButton.focus();
  }

  function bottleneckTypeLabel(type) {
    if (type === "under_reviewed_high_weight") {
      return "Under-reviewed high-weight exam";
    }
    if (type === "forgetting_cliff") {
      return "Forgetting cliff before exam";
    }
    if (type === "overloaded_day") {
      return "Overloaded study day";
    }
    return String(type || "").replace(/_/g, " ");
  }

  function signedDelta(value, suffix) {
    const rounded = Math.round(value * 10) / 10;
    const sign = rounded > 0 ? "+" : "";
    const cls = rounded > 0 ? "positive" : (rounded < 0 ? "negative" : "neutral");
    return "<span class='advisor-delta-change " + cls + "'>" + sign + rounded.toFixed(1) + (suffix || "%") + "</span>";
  }

  function advisorDeltaCell(label, beforeText, afterText, deltaHtml) {
    return "<div class='advisor-delta-cell'>" +
      "<span class='advisor-delta-label'>" + escapeHtml(label) + "</span>" +
      "<span class='advisor-delta-values'>" + escapeHtml(beforeText) + " to " + escapeHtml(afterText) + "</span>" +
      deltaHtml +
      "</div>";
  }

  function renderAdvisorPanel() {
    if (draftInvalid || !lastValidWorkspace) {
      elements.advisorDiagnostic.innerHTML = "<p class='advisor-empty'>Fix the highlighted entries to run the bottleneck diagnosis.</p>";
      elements.applyRecoveryButton.disabled = true;
      elements.undoRecoveryButton.disabled = !preRecoveryWorkspace;
      return;
    }
    if (!advisorAnalysis) {
      elements.advisorDiagnostic.innerHTML = "<p class='advisor-empty'>Building the bottleneck diagnosis...</p>";
      elements.applyRecoveryButton.disabled = true;
      elements.undoRecoveryButton.disabled = !preRecoveryWorkspace;
      return;
    }
    const analysis = advisorAnalysis;
    if (!analysis.hasBottleneck) {
      elements.advisorDiagnostic.innerHTML = "<div class='advisor-card advisor-clear'>" +
        "<span class='advisor-bottleneck-type'>All clear</span>" +
        "<p class='advisor-detail'>" + escapeHtml(analysis.message) + "</p>" +
        "</div>";
      elements.applyRecoveryButton.disabled = true;
      elements.undoRecoveryButton.disabled = !preRecoveryWorkspace;
      return;
    }
    let html = "<div class='advisor-card'>" +
      "<span class='advisor-bottleneck-type'>" + escapeHtml(bottleneckTypeLabel(analysis.reason)) + "</span>" +
      "<p class='advisor-detail'>" + escapeHtml(analysis.detail) + "</p>" +
      "<p class='advisor-severity'>Severity " + analysis.severity + " of " + analysis.candidates.length + " finding" + (analysis.candidates.length === 1 ? "" : "s") + "</p>";
    if (advisorRecovery && advisorRecovery.ok && advisorRecovery.deltas) {
      const d = advisorRecovery.deltas;
      const b = advisorRecovery.before;
      const a = advisorRecovery.after;
      html += "<div class='advisor-delta-grid'>" +
        advisorDeltaCell("Exam recall", percent(b.examRecallPercent), percent(a.examRecallPercent), signedDelta(d.examRecallPercent)) +
        advisorDeltaCell("Weakest topic", percent(b.worstTopicRecallPercent), percent(a.worstTopicRecallPercent), signedDelta(d.worstTopicRecallPercent)) +
        (d.bottleneckCourseRecallPercent != null
          ? advisorDeltaCell("Bottleneck course", percent(b.bottleneckCourseRecallPercent), percent(a.bottleneckCourseRecallPercent), signedDelta(d.bottleneckCourseRecallPercent))
          : advisorDeltaCell("Study time", b.totalMinutes + " min", a.totalMinutes + " min", signedDelta(d.totalMinutes, " min"))) +
        "</div>";
      html += "<p class='advisor-recovery-note'>" + escapeHtml(advisorRecovery.message) + "</p>";
    } else if (advisorRecovery && !advisorRecovery.ok) {
      html += "<p class='advisor-recovery-note'>" + escapeHtml(advisorRecovery.message) + "</p>";
      if (advisorRecovery.attempts && advisorRecovery.attempts.length) {
        html += "<ul class='advisor-attempts'>" + advisorRecovery.attempts.slice(0, 4).map(function attemptItem(attempt) {
          // Report the ACTUAL failed criterion for each rejected attempt, not a blanket
          // "no recall gain". An attempt that gained recall but failed the overload test
          // must say so honestly.
          const reason = attempt.rejectionReason || (attempt.ok ? "no recall gain" : (attempt.error || "not applicable"));
          return "<li>" + escapeHtml(attempt.description) + ": " + escapeHtml(reason) + "</li>";
        }).join("") + "</ul>";
      }
    }
    html += "</div>";
    elements.advisorDiagnostic.innerHTML = html;
    // v21 P1-4: disable Apply Recovery while a shock preview is active. The recovery was
    // computed against the shocked workspace; committing it would silently apply both the
    // recovery AND the unapproved shock. The student must apply or clear the shock first.
    const shockScopeActive = Boolean(shockPreview && shockPreview.workspace && shockSelection.length);
    elements.applyRecoveryButton.disabled = shockScopeActive || !(advisorRecovery && advisorRecovery.ok && advisorRecovery.recoveredWorkspace);
    elements.undoRecoveryButton.disabled = !preRecoveryWorkspace;
  }

  // Runs the deterministic bottleneck analysis and recovery search on the current valid
  // workspace. Called on every recompute and strategy change so the diagnosis always
  // describes the plan the student is looking at. When a what-if shock preview is active,
  // the advisor runs on the shocked workspace so its diagnosis matches the preview scope.
  function refreshAdvisor() {
    if (draftInvalid || !lastValidWorkspace) {
      advisorAnalysis = null;
      advisorRecovery = null;
      renderAdvisorPanel();
      return;
    }
    // When a shock preview is active, diagnose the shocked workspace so the advisor matches
    // the preview the student is looking at, not the saved plan underneath it.
    const advisorWorkspace = shockPreview && shockPreview.workspace ? shockPreview.workspace : state.workspace;
    const shockScopeActive = Boolean(shockPreview && shockPreview.workspace && shockSelection.length);
    try {
      advisorAnalysis = engine.analyzeBottleneck(advisorWorkspace, state.strategy);
      advisorRecovery = analysisHasRecoveryTarget(advisorAnalysis)
        ? engine.suggestRecovery(advisorWorkspace, state.strategy)
        : null;
      elements.advisorStatus.textContent = shockScopeActive
        ? "Advisor is diagnosing the active shock preview, not the saved plan. Clear the stress test to diagnose the saved plan."
        : "";
    } catch (error) {
      advisorAnalysis = null;
      advisorRecovery = null;
      elements.advisorStatus.textContent = "The bottleneck advisor could not run: " + error.message;
    }
    renderAdvisorPanel();
  }

  function analysisHasRecoveryTarget(analysis) {
    return analysis && analysis.hasBottleneck;
  }

  function applyRecovery() {
    // v21 P1-4: refuse to commit a recovery while a shock preview is active. The recovery
    // was derived from the shocked workspace; applying it would silently commit the
    // unapproved shock alongside the recovery. Clear or apply the shock first.
    if (shockPreview && shockPreview.workspace && shockSelection.length) {
      elements.advisorStatus.textContent = "Clear or apply the active stress test before applying recovery. The recovery suggestion was computed against the previewed plan.";
      return;
    }
    if (!advisorRecovery || !advisorRecovery.ok || !advisorRecovery.recoveredWorkspace) {
      return;
    }
    // Snapshot through the engine, not the local clone helper: the engine returns a
    // host-realm object that validateWorkspace accepts on the way back, while a local
    // JSON clone would carry this realm's Object.prototype and fail the plain-object check.
    const snapshot = engine.normalizeWorkspace(state.workspace);
    const message = advisorRecovery.message;
    state.workspace = advisorRecovery.recoveredWorkspace;
    markUserEdit();
    renderCourseEditor();
    renderPodEditor();
    recompute(false);
    // recompute cleared the snapshot; restore it now so Undo stays available.
    preRecoveryWorkspace = snapshot;
    renderAdvisorPanel();
    elements.advisorStatus.textContent = "Recovery applied. " + message + " Undo restores the previous plan exactly.";
  }

  function undoRecovery() {
    if (!preRecoveryWorkspace) {
      return;
    }
    state.workspace = preRecoveryWorkspace;
    preRecoveryWorkspace = null;
    markUserEdit();
    renderCourseEditor();
    renderPodEditor();
    recompute(false);
    elements.advisorStatus.textContent = "Recovery undone. Your previous plan is restored exactly.";
  }

  // v15: Daily Check-In panel. Populates the day select from the plan horizon, renders the
  // latest missed-day simulation with exact before/after deltas, and wires the Simulate and
  // Exact Undo buttons. All numbers come from engine.simulateMissedDay, which runs the real
  // deterministic optimizer on both the current and the missed-day workspace.
  function checkinDeltaRowHtml(label, beforeText, afterText, changeText) {
    return "<div class='checkin-delta-row'><span class='checkin-delta-label'>" + escapeHtml(label) + "</span>" +
      "<span class='checkin-delta-values'><span>" + escapeHtml(beforeText) + "</span>" +
      "<span class='checkin-delta-arrow'>to</span>" +
      "<span>" + escapeHtml(afterText) + "</span></span>" +
      "<span class='checkin-delta-change'>" + escapeHtml(changeText) + "</span></div>";
  }

  function populateCheckinDaySelect() {
    if (!elements.checkinDaySelect) {
      return;
    }
    const horizon = activeResult ? examHorizon() : 0;
    const current = elements.checkinDaySelect.value;
    const options = [];
    for (let day = 0; day <= horizon; day += 1) {
      options.push("<option value='" + day + "'>" + escapeHtml(dayLabel(day)) + " (day " + day + ")</option>");
    }
    elements.checkinDaySelect.innerHTML = options.join("");
    if (current !== "" && Number(current) <= horizon) {
      elements.checkinDaySelect.value = current;
    }
  }

  function renderCheckinPanel() {
    if (!elements.checkinDeltas) {
      return;
    }
    populateCheckinDaySelect();
    const hasUndo = Boolean(preMissedDayWorkspace);
    if (elements.undoMissedDayButton) {
      elements.undoMissedDayButton.disabled = !hasUndo;
    }
    if (elements.simulateMissedDayButton) {
      elements.simulateMissedDayButton.disabled = draftInvalid || !lastValidWorkspace;
    }
    // Apply is enabled when a valid preview exists. A retained undo snapshot no longer
    // strands Apply: pressing Apply with a fresh confirmed preview replaces the old snapshot.
    if (elements.applyMissedDayButton) {
      elements.applyMissedDayButton.disabled = draftInvalid || !lastValidWorkspace || !checkinPreview || !checkinPreview.ok;
    }
    if (draftInvalid || !lastValidWorkspace) {
      elements.checkinDeltas.innerHTML = "<p class='checkin-empty'>Fix the highlighted entries to run the missed-day simulation.</p>";
      return;
    }
    if (!checkinPreview) {
      elements.checkinDeltas.innerHTML = "<p class='checkin-empty'>Pick a day and preview a missed day to see the exact before vs after impact on recall and mastery. Nothing changes until you press Apply Re-plan.</p>";
      return;
    }
    const preview = checkinPreview;
    if (!preview.ok) {
      elements.checkinDeltas.innerHTML = "<p class='checkin-empty checkin-edge'>" + escapeHtml(preview.message) + "</p>";
      return;
    }
    const rows = [
      checkinDeltaRowHtml("Weakest topic", percent(preview.before.worstTopicRecallPercent), percent(preview.after.worstTopicRecallPercent), signedPercent(preview.deltas.worstTopicRecallPercent)),
      checkinDeltaRowHtml("Exam-day recall", percent(preview.before.examRecallPercent), percent(preview.after.examRecallPercent), signedPercent(preview.deltas.examRecallPercent)),
      checkinDeltaRowHtml("Study time", preview.before.totalMinutes + " min", preview.after.totalMinutes + " min", signedMinutes(preview.deltas.totalMinutes)),
      checkinDeltaRowHtml("Blocks", String(preview.before.totalBlocks), String(preview.after.totalBlocks), (preview.deltas.totalBlocks > 0 ? "+" : "") + preview.deltas.totalBlocks)
    ];
    // Honest recovery accounting: show exactly what was rescheduled, what was lost, and any
    // extra scheduled minutes the optimizer added beyond the matched recovery. The summary
    // line above already carries preview.message, so no duplicate edge note is needed.
    const extraNote = preview.extraScheduledMinutes > 0
      ? " Extra scheduled: " + preview.extraScheduledMinutes + " min."
      : "";
    const recoveryNote = "<p class='checkin-edge'>Missed through day " + preview.day + ": " + preview.missedBlockCount + " block" + (preview.missedBlockCount === 1 ? "" : "s") + ", " + preview.missedMinutes + " min. Rescheduled: " + preview.recoveredMinutes + " min. Lost: " + preview.lostMinutes + " min." + extraNote + "</p>";
    const newlyBelow = preview.deltas.newlyBelowTarget.length
      ? "<p class='checkin-edge'>Newly below target: " + escapeHtml(preview.deltas.newlyBelowTarget.join(", ")) + "</p>"
      : "";
    elements.checkinDeltas.innerHTML =
      "<p class='checkin-summary'>" + escapeHtml(preview.message) + "</p>" +
      rows.join("") + recoveryNote + newlyBelow;
  }

  // Captures the full input state behind a check-in preview so Apply can verify nothing
  // changed: the canonical normalized workspace, the selected day, and the strategy.
  function captureCheckinSnapshot(day) {
    return {
      workspaceJSON: engine.canonicalJSONStringify(engine.normalizeWorkspace(state.workspace)),
      day,
      strategy: state.strategy
    };
  }

  function refreshCheckinPreview() {
    if (draftInvalid || !lastValidWorkspace) {
      checkinPreview = null;
      renderCheckinPanel();
      return;
    }
    const day = elements.checkinDaySelect ? Number(elements.checkinDaySelect.value) : 0;
    if (!Number.isInteger(day) || day < 0) {
      checkinPreview = null;
      renderCheckinPanel();
      return;
    }
    try {
      checkinPreview = engine.simulateMissedDay(state.workspace, day, state.strategy);
      checkinPreviewSnapshot = captureCheckinSnapshot(day);
      elements.checkinStatus.textContent = "";
    } catch (error) {
      checkinPreview = null;
      elements.checkinStatus.textContent = "The missed-day simulation could not run: " + error.message;
    }
    renderCheckinPanel();
  }

  function handleSimulateMissedDay() {
    if (draftInvalid || !lastValidWorkspace) {
      return;
    }
    const day = elements.checkinDaySelect ? Number(elements.checkinDaySelect.value) : 0;
    try {
      // Preview only: simulateMissedDay is pure and never mutates the workspace.
      // The autosave and the live plan stay untouched until Apply Re-plan is pressed.
      const preview = engine.simulateMissedDay(state.workspace, day, state.strategy);
      checkinPreview = preview;
      checkinPreviewSnapshot = captureCheckinSnapshot(day);
      renderCheckinPanel();
      // When the preview is not ok, renderCheckinPanel already shows preview.message inside
      // the deltas panel. Do not duplicate the same failure text in the status line too.
      elements.checkinStatus.textContent = preview.ok
        ? "Preview only. Press Apply Re-plan to commit this missed-day re-plan, or pick a different day."
        : "";
    } catch (error) {
      checkinPreview = null;
      renderCheckinPanel();
      elements.checkinStatus.textContent = "The missed-day simulation could not run: " + error.message;
    }
  }

  function handleApplyMissedDay() {
    if (draftInvalid || !lastValidWorkspace || !checkinPreview || !checkinPreview.ok) {
      return;
    }
    // Cancel any pending debounced recompute before applying, so a stale timer cannot
    // fire mid-apply and clear the preview or undo snapshot we are about to commit.
    window.clearTimeout(refreshTimer);
    const day = checkinPreview.day;
    try {
      // Verify the preview inputs still match the live workspace before committing. Compare
      // the full normalized workspace snapshot plus the selected day and strategy, not just
      // two summary fields, so any workspace edit invalidates the preview.
      const liveSnapshot = engine.canonicalJSONStringify(engine.normalizeWorkspace(state.workspace));
      const fresh = engine.simulateMissedDay(state.workspace, day, state.strategy);
      if (!fresh.ok || liveSnapshot !== checkinPreviewSnapshot.workspaceJSON ||
          day !== checkinPreviewSnapshot.day || state.strategy !== checkinPreviewSnapshot.strategy) {
        checkinPreview = fresh;
        checkinPreviewSnapshot = captureCheckinSnapshot(day);
        renderCheckinPanel();
        elements.checkinStatus.textContent = "The plan changed since this preview was generated. Review the refreshed preview, then press Apply Re-plan again.";
        return;
      }
      // Snapshot through the engine, matching the applyRecovery pattern: the engine returns
      // a host-realm object that validateWorkspace accepts on the way back. A new confirmed
      // Apply cleanly replaces any retained undo snapshot from a prior apply.
      const snapshot = engine.normalizeWorkspace(state.workspace);
      state.workspace = fresh.missedWorkspace;
      markUserEdit();
      recompute(false);
      // recompute cleared the snapshot; restore it now so Exact Undo stays available.
      preMissedDayWorkspace = snapshot;
      checkinPreview = fresh;
      checkinPreviewSnapshot = captureCheckinSnapshot(day);
      renderCheckinPanel();
      elements.checkinStatus.textContent = "Missed day " + day + " applied. " + fresh.recoveredMinutes + " min rescheduled, " + fresh.lostMinutes + " min lost. Press Exact Undo to restore the previous plan.";
    } catch (error) {
      elements.checkinStatus.textContent = "The missed-day re-plan could not be applied: " + error.message;
    }
  }

  function handleUndoMissedDay() {
    if (!preMissedDayWorkspace) {
      return;
    }
    state.workspace = preMissedDayWorkspace;
    preMissedDayWorkspace = null;
    checkinPreview = null;
    markUserEdit();
    recompute(false);
    renderCheckinPanel();
    elements.checkinStatus.textContent = "Missed-day re-plan undone. Your previous plan is restored exactly.";
  }

  // v15: Exam-week cognitive load heatmap. Renders a pure safe-DOM SVG (createElementNS only,
  // never innerHTML with dynamic data) where each day column shows scheduled minutes as a bar,
  // subject mix as stacked color segments, sleep-guard headroom as a marker, and a peak fatigue
  // warning icon. All values derive from engine.dailyLoadHeatmap on the live schedule.
  const SVG_NS = "http" + "://www.w3.org/2000/svg";

  function svgEl(tag, attrs) {
    const el = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      Object.keys(attrs).forEach(function setAttr(key) {
        el.setAttribute(key, attrs[key]);
      });
    }
    return el;
  }

  function renderHeatmap() {
    const container = elements.heatmapContainer;
    const legend = elements.heatmapLegend;
    if (!container) {
      return;
    }
    // Clear the daily breakdown table alongside the heatmap so stale data never lingers.
    if (elements.dailyBreakdownTable) {
      elements.dailyBreakdownTable.innerHTML = "";
    }
    // Safe-DOM: clear by removing children, never innerHTML with dynamic data.
    while (container.firstChild) {
      container.removeChild(container.firstChild);
    }
    if (legend) {
      while (legend.firstChild) {
        legend.removeChild(legend.firstChild);
      }
    }
    if (draftInvalid || !lastValidWorkspace || !activeResult) {
      const p = document.createElement("p");
      p.className = "checkin-empty";
      p.textContent = "Fix the highlighted entries to render the cognitive load heatmap.";
      container.appendChild(p);
      return;
    }
    let data;
    try {
      data = engine.dailyLoadHeatmap(state.workspace, activeResult);
    } catch (error) {
      const p = document.createElement("p");
      p.className = "checkin-empty";
      p.textContent = "The heatmap could not be rendered: " + error.message;
      container.appendChild(p);
      return;
    }
    if (!data.days.length) {
      const p = document.createElement("p");
      p.className = "checkin-empty";
      p.textContent = "No study days in this plan yet.";
      container.appendChild(p);
      return;
    }

    const styles = getComputedStyle(document.documentElement);
    const inkColor = styles.getPropertyValue("--ink").trim() || "#1F2933";
    const mutedColor = styles.getPropertyValue("--muted").trim() || "#68746D";
    const borderColor = styles.getPropertyValue("--border-strong").trim() || "#857763";
    const dangerColor = styles.getPropertyValue("--danger").trim() || "#9E3D2E";
    const cardBg = styles.getPropertyValue("--card").trim() || "#FFFFFF";
    const courseColors = state.theme === "dark" ? coursePalettes.dark : coursePalettes.light;

    const dayCount = data.days.length;
    const colWidth = 64;
    const colGap = 8;
    const leftPad = 48;
    const rightPad = 16;
    const topPad = 32;
    const bottomPad = 56;
    const barMaxHeight = 120;
    const width = leftPad + rightPad + dayCount * colWidth + (dayCount - 1) * colGap;
    const height = topPad + barMaxHeight + bottomPad;

    const svg = svgEl("svg", {
      viewBox: "0 0 " + width + " " + height,
      width: "100%",
      role: "img",
      "aria-label": "Daily cognitive load heatmap: " + dayCount + " days, peak " + data.peakMinutes + " minutes on day " + data.peakDay,
      preserveAspectRatio: "xMidYMid meet"
    });
    svg.style.display = "block";
    svg.style.maxWidth = "100%";
    svg.style.height = "auto";

    // Baseline axis line.
    const axisY = topPad + barMaxHeight;
    svg.appendChild(svgEl("line", {
      x1: leftPad - 4, y1: axisY, x2: width - rightPad + 4, y2: axisY,
      stroke: borderColor, "stroke-width": 1
    }));

    // Y-axis cap label.
    const capLabel = svgEl("text", {
      x: leftPad - 6, y: topPad + 4,
      "text-anchor": "end", "font-size": 10, fill: mutedColor,
      "font-family": "inherit"
    });
    capLabel.textContent = data.capMinutes + "m";
    svg.appendChild(capLabel);

    data.days.forEach(function drawDay(entry, index) {
      const x = leftPad + index * (colWidth + colGap);
      const barHeight = data.capMinutes > 0
        ? Math.min(barMaxHeight, Math.round(entry.totalMinutes / data.capMinutes * barMaxHeight))
        : 0;
      const barY = axisY - barHeight;

      // Day column background (subtle track).
      svg.appendChild(svgEl("rect", {
        x, y: topPad, width: colWidth, height: barMaxHeight,
        fill: "none", stroke: borderColor, "stroke-width": 0.5,
        "stroke-dasharray": "2 3", rx: 3, opacity: 0.35
      }));

      // Stacked subject-mix bar segments.
      let segmentY = axisY;
      const totalMix = entry.courseMix.reduce(function sumMix(sum, item) { return sum + item.minutes; }, 0);
      entry.courseMix.forEach(function drawSegment(mix, mixIndex) {
        if (totalMix <= 0 || barHeight <= 0) {
          return;
        }
        const segHeight = Math.round(mix.minutes / totalMix * barHeight);
        if (segHeight <= 0) {
          return;
        }
        segmentY -= segHeight;
        const courseIndex = state.workspace.courses.findIndex(function findCourse(course) { return course.id === mix.courseId; });
        const color = courseColors[Math.max(0, courseIndex) % courseColors.length];
        svg.appendChild(svgEl("rect", {
          x: x + 4, y: segmentY, width: colWidth - 8, height: segHeight,
          fill: color, rx: 2,
          opacity: entry.isPast || entry.isSkipped ? 0.35 : 0.9
        }));
      });

      // Sleep headroom marker: a small tick above the bar when there is headroom.
      if (entry.sleepHeadroomMin != null && entry.sleepHeadroomMin > 0 && !entry.isPast && !entry.isSkipped) {
        const headroomRatio = Math.min(1, entry.sleepHeadroomMin / 120);
        const tickY = barY - 6 - Math.round(headroomRatio * 8);
        svg.appendChild(svgEl("line", {
          x1: x + colWidth / 2 - 6, y1: tickY, x2: x + colWidth / 2 + 6, y2: tickY,
          stroke: mutedColor, "stroke-width": 2, "stroke-linecap": "round"
        }));
      }

      // Peak fatigue warning triangle.
      if (entry.peakFatigue) {
        const warnY = topPad - 18;
        const warnX = x + colWidth / 2;
        const triangle = svgEl("polygon", {
          points: warnX + "," + (warnY - 6) + " " + (warnX - 7) + "," + (warnY + 5) + " " + (warnX + 7) + "," + (warnY + 5),
          fill: dangerColor
        });
        svg.appendChild(triangle);
        const exclamation = svgEl("text", {
          x: warnX, y: warnY + 3, "text-anchor": "middle",
          "font-size": 9, "font-weight": 700, fill: cardBg, "font-family": "inherit"
        });
        exclamation.textContent = "!";
        svg.appendChild(exclamation);
      }

      // Minutes label below the bar.
      const minLabel = svgEl("text", {
        x: x + colWidth / 2, y: axisY + 14,
        "text-anchor": "middle", "font-size": 10, "font-weight": 600,
        fill: inkColor, "font-family": "inherit"
      });
      minLabel.textContent = entry.totalMinutes > 0 ? entry.totalMinutes + "m" : "-";
      svg.appendChild(minLabel);

      // Day label below minutes.
      const dayLabelEl = svgEl("text", {
        x: x + colWidth / 2, y: axisY + 30,
        "text-anchor": "middle", "font-size": 9, fill: mutedColor, "font-family": "inherit"
      });
      dayLabelEl.textContent = dayLabel(entry.day);
      svg.appendChild(dayLabelEl);

      // Status label (past / off / done count).
      const statusLabel = svgEl("text", {
        x: x + colWidth / 2, y: axisY + 44,
        "text-anchor": "middle", "font-size": 8, fill: mutedColor, "font-family": "inherit"
      });
      if (entry.isPast) {
        statusLabel.textContent = "past";
      } else if (entry.isSkipped) {
        statusLabel.textContent = "off";
      } else if (entry.doneCount > 0 && entry.doneCount === entry.blockCount) {
        statusLabel.textContent = "done";
      } else if (entry.doneCount > 0) {
        statusLabel.textContent = entry.doneCount + "/" + entry.blockCount;
      } else {
        statusLabel.textContent = "";
      }
      svg.appendChild(statusLabel);
    });

    container.appendChild(svg);

    // Legend: course color swatches + fatigue warning meaning.
    if (legend) {
      state.workspace.courses.forEach(function legendCourse(course, index) {
        const item = document.createElement("span");
        item.className = "heatmap-legend-item";
        const swatch = document.createElement("span");
        swatch.className = "heatmap-legend-swatch";
        swatch.style.backgroundColor = courseColors[index % courseColors.length];
        swatch.setAttribute("aria-hidden", "true");
        const label = document.createElement("span");
        label.textContent = courseShortName(course);
        item.appendChild(swatch);
        item.appendChild(label);
        legend.appendChild(item);
      });
      if (data.anyPeakFatigue) {
        const warnItem = document.createElement("span");
        warnItem.className = "heatmap-legend-item heatmap-legend-warn";
        const warnSwatch = document.createElement("span");
        warnSwatch.className = "heatmap-legend-swatch";
        warnSwatch.style.backgroundColor = dangerColor;
        warnSwatch.setAttribute("aria-hidden", "true");
        const warnLabel = document.createElement("span");
        warnLabel.textContent = "Peak fatigue (over cap or past sleep cutoff)";
        warnItem.appendChild(warnSwatch);
        warnItem.appendChild(warnLabel);
        legend.appendChild(warnItem);
      }
    }

    // Readable daily breakdown table alongside the heatmap: daily totals, course mix, and
    // sleep headroom in text form, so the data is accessible without reading the SVG.
    renderDailyBreakdownTable(data);
  }

  // Renders a plain HTML table of daily totals, course mix, and sleep headroom derived
  // from the same engine.dailyLoadHeatmap data as the SVG heatmap.
  function renderDailyBreakdownTable(data) {
    const container = elements.dailyBreakdownTable;
    if (!container) {
      return;
    }
    if (!data || !data.days || !data.days.length) {
      container.innerHTML = "";
      return;
    }
    const rows = data.days.map(function dayRow(day) {
      const mix = day.courseMix.length
        ? day.courseMix.map(function mixEntry(entry) {
            return entry.courseName + " " + entry.minutes + "m";
          }).join(", ")
        : "None";
      const headroom = day.sleepHeadroomMin == null
        ? "--"
        : day.sleepHeadroomMin + " min";
      const flags = [];
      if (day.overCap) {
        flags.push("over cap");
      }
      if (day.pastCutoff) {
        flags.push("past sleep cutoff");
      }
      if (day.isSkipped) {
        flags.push("skipped");
      }
      if (day.isPast) {
        flags.push("past");
      }
      return "<tr>" +
        "<td>" + escapeHtml(dayLabel(day.day)) + " (day " + day.day + ")</td>" +
        "<td>" + day.totalMinutes + " min / " + day.capMinutes + " cap</td>" +
        "<td>" + escapeHtml(mix) + "</td>" +
        "<td>" + escapeHtml(headroom) + "</td>" +
        "<td>" + escapeHtml(flags.length ? flags.join(", ") : "OK") + "</td>" +
        "</tr>";
    }).join("");
    container.innerHTML = "<table>" +
      "<caption>Daily breakdown: totals, course mix, and sleep headroom</caption>" +
      "<thead><tr><th>Day</th><th>Total / Cap</th><th>Course mix</th><th>Sleep headroom</th><th>Flags</th></tr></thead>" +
      "<tbody>" + rows + "</tbody></table>";
  }

  // v16: Prove Your Readiness calibration panel. Populates the subject picker, renders the
  // 3-question rapid diagnostic (built-in deterministic concept checks for default subjects,
  // transparent self-rated quiz score fallback for custom exams), collects per-topic
  // confidence ratings, and shows exact before/after recall plus study-hours reallocation
  // from engine.simulateCalibration, which runs the real deterministic optimizer on both the
  // current and the calibrated workspace. Apply Calibration commits the calibrated workspace;
  // Exact Undo restores the pre-calibration snapshot bit-for-bit.

  function populateCalibrationCourseSelect() {
    if (!elements.calibrationCourseSelect) {
      return;
    }
    if (draftInvalid || !lastValidWorkspace) {
      elements.calibrationCourseSelect.innerHTML = "<option value=''>Fix workspace entries first</option>";
      elements.calibrationCourseSelect.disabled = true;
      return;
    }
    elements.calibrationCourseSelect.disabled = false;
    const courses = engine.listCalibrationCourses(state.workspace);
    const current = elements.calibrationCourseSelect.value;
    elements.calibrationCourseSelect.innerHTML = courses.map(function optionFor(course) {
      const suffix = course.hasBuiltinChecks ? "" : " (self-rated)";
      return "<option value='" + escapeHtml(course.courseId) + "'>" + escapeHtml(course.courseName) + suffix + "</option>";
    }).join("");
    if (current && courses.some(function hasCourse(course) { return course.courseId === current; })) {
      elements.calibrationCourseSelect.value = current;
    }
  }

  function calibrationClassificationBadge(classification) {
    return "<span class='calibration-classification-badge " + escapeHtml(classification) + "'>" + escapeHtml(classification) + "</span>";
  }

  function calibrationDeltaRowHtml(label, beforeText, afterText, changeText, changeClass) {
    return "<div class='calibration-delta-row'><span class='calibration-delta-label'>" + escapeHtml(label) + "</span>" +
      "<span class='calibration-delta-values'><span>" + escapeHtml(beforeText) + "</span>" +
      "<span class='calibration-delta-arrow'>to</span>" +
      "<span>" + escapeHtml(afterText) + "</span></span>" +
      "<span class='calibration-delta-change " + (changeClass || "") + "'>" + escapeHtml(changeText) + "</span></div>";
  }

  function signedCalibrationPercent(value) {
    const rounded = Math.round(value * 10) / 10;
    return (rounded > 0 ? "+" : "") + rounded.toFixed(1) + "%";
  }

  function signedCalibrationMinutes(value) {
    if (value === 0) {
      return "no change";
    }
    return (value > 0 ? "+" : "") + value + " min";
  }

  function calibrationDeltaClass(value) {
    if (value > 0) {
      return "positive";
    }
    if (value < 0) {
      return "negative";
    }
    return "";
  }

  // Renders the interactive diagnostic form: concept-check radio groups for default
  // subjects, a self-rated quiz slider for custom exams, and per-topic confidence sliders.
  function renderCalibrationForm() {
    if (!elements.calibrationBody) {
      return;
    }
    if (!calibrationSession) {
      elements.calibrationBody.innerHTML = "<p class='calibration-empty'>Pick an exam subject and start the quick-check to compare your confidence against verified recall. Nothing changes until you apply the calibration.</p>";
      return;
    }
    const session = calibrationSession;
    const parts = [];
    if (session.hasBuiltinChecks) {
      const checkHtml = session.checks.map(function checkGroup(check) {
        const options = check.options.map(function optionRow(optionText, optionIndex) {
          const inputId = "cal-q" + check.index + "-opt" + optionIndex;
          return "<label class='calibration-check-option' for='" + inputId + "'>" +
            "<input type='radio' id='" + inputId + "' name='cal-q" + check.index + "' value='" + optionIndex + "' data-cal-check='" + check.index + "'>" +
            "<span>" + escapeHtml(optionText) + "</span></label>";
        }).join("");
        const promptId = "cal-q" + check.index + "-prompt";
        return "<div class='calibration-check-item'><p class='calibration-check-prompt' id='" + promptId + "'>" + (check.index + 1) + ". " + escapeHtml(check.prompt) + "</p>" +
          "<div class='calibration-check-options' role='radiogroup' aria-labelledby='" + promptId + "'>" + options + "</div></div>";
      }).join("");
      parts.push("<fieldset class='calibration-check-group'><legend>Rapid concept check (3 questions)</legend>" + checkHtml + "</fieldset>");
    } else {
      parts.push("<div class='calibration-check-group calibration-quiz-fallback'>" +
        "<label for='calibration-quiz-score'>This is a custom exam, so rate your quiz score on this subject (0-100%).</label>" +
        "<input type='range' id='calibration-quiz-score' min='0' max='100' step='5' value='50' data-cal-quiz>" +
        "<span class='calibration-topic-value' id='calibration-quiz-value'>50%</span></div>");
    }
    const topicRows = session.topics.map(function topicRow(topic, topicIndex) {
      // Use the topic index (always a safe integer) for element IDs, never the raw topicId,
      // so a topic id such as "unit one" or "toString" can never break querySelector or
      // produce an invalid HTML id. The topicId travels only inside the data attribute.
      const sliderId = "cal-conf-" + topicIndex;
      return "<div class='calibration-topic-row'>" +
        "<span class='calibration-topic-name' id='" + sliderId + "-label'>" + escapeHtml(topic.topicName) + "</span>" +
        "<input type='range' id='" + sliderId + "' min='0' max='100' step='5' value='50' data-cal-confidence='" + escapeHtml(topic.topicId) + "' data-cal-topic-index='" + topicIndex + "' aria-labelledby='" + sliderId + "-label'>" +
        "<span class='calibration-topic-value' id='" + sliderId + "-value'>50%</span></div>";
    }).join("");
    parts.push("<div class='calibration-topic-confidence'><h3>Rate your confidence per topic (0-100%)</h3>" + topicRows + "</div>");
    parts.push("<div class='action-row compact-actions calibration-score-row'><button type='button' class='primary-button' id='calibration-score-button'>Score Calibration</button></div>");
    elements.calibrationBody.innerHTML = parts.join("");
    // Any edit to a question answer, quiz slider, or confidence slider invalidates the
    // scored preview so a stale calibration can never be applied. The student must press
    // Score Calibration again to regenerate the preview from the current responses.
    function invalidateCalibrationPreview() {
      if (calibrationPreview) {
        invalidateCalibrationDisplay("Responses changed. Press Score Calibration to regenerate the preview.");
      }
    }
    // Wire live value labels for the sliders. The value span is the slider's next sibling,
    // reached by DOM traversal rather than by an id selector, so any topic id (including
    // ones with spaces or quotes) can never break the lookup.
    elements.calibrationBody.querySelectorAll("input[type='range'][data-cal-confidence]").forEach(function wireConfidence(slider) {
      slider.addEventListener("input", function updateConfidenceLabel() {
        const valueEl = slider.nextElementSibling;
        if (valueEl && valueEl.classList.contains("calibration-topic-value")) {
          valueEl.textContent = slider.value + "%";
        }
        invalidateCalibrationPreview();
      });
    });
    // Radio button changes also invalidate the preview.
    elements.calibrationBody.querySelectorAll("input[type='radio'][data-cal-check]").forEach(function wireRadio(radio) {
      radio.addEventListener("change", invalidateCalibrationPreview);
    });
    const quizSlider = elements.calibrationBody.querySelector("input[type='range'][data-cal-quiz]");
    if (quizSlider) {
      quizSlider.addEventListener("input", function updateQuizLabel() {
        const valueEl = elements.calibrationBody.querySelector("#calibration-quiz-value");
        if (valueEl) {
          valueEl.textContent = quizSlider.value + "%";
        }
        invalidateCalibrationPreview();
      });
    }
    const scoreButton = elements.calibrationBody.querySelector("#calibration-score-button");
    if (scoreButton) {
      scoreButton.addEventListener("click", handleCalibrationScore);
    }
  }

  function handleCalibrationStart() {
    if (draftInvalid || !lastValidWorkspace) {
      elements.calibrationStatus.textContent = "Fix the highlighted entries before running the quick-check.";
      return;
    }
    const courseId = elements.calibrationCourseSelect ? elements.calibrationCourseSelect.value : "";
    if (!courseId) {
      elements.calibrationStatus.textContent = "Pick an exam subject first.";
      return;
    }
    try {
      calibrationSession = engine.buildCalibrationSession(state.workspace, courseId);
      calibrationPreview = null;
      calibrationResponses = null;
      renderCalibrationForm();
      clearCalibrationStrip();
      elements.calibrationDeltas.innerHTML = "";
      elements.applyCalibrationButton.disabled = true;
      elements.calibrationStatus.textContent = "";
    } catch (error) {
      calibrationSession = null;
      elements.calibrationStatus.textContent = "The quick-check could not start: " + error.message;
    }
  }

  function collectCalibrationResponses() {
    if (!calibrationSession) {
      return null;
    }
    const session = calibrationSession;
    // Null-prototype map: a topic id such as __proto__ or toString becomes a plain own key
    // instead of mutating the prototype, so live Quick-Check scoring works for any valid id.
    const responses = { topicConfidence: Object.create(null) };
    if (session.hasBuiltinChecks) {
      const answers = [];
      for (let index = 0; index < session.checks.length; index += 1) {
        const selected = elements.calibrationBody.querySelector("input[name='cal-q" + index + "']:checked");
        if (!selected) {
          elements.calibrationStatus.textContent = "Answer all " + session.checks.length + " concept-check questions first.";
          return null;
        }
        answers.push(Number(selected.value));
      }
      responses.conceptAnswers = answers;
    } else {
      const quizSlider = elements.calibrationBody.querySelector("input[type='range'][data-cal-quiz]");
      responses.selfQuizScore = quizSlider ? Number(quizSlider.value) / 100 : 0.5;
    }
    session.topics.forEach(function collectConfidence(topic, topicIndex) {
      // Look up the slider by its numeric topic index, never by the raw topicId, so a topic
      // id such as "unit one" or one containing a quote can never break the selector.
      const slider = elements.calibrationBody.querySelector("input[data-cal-topic-index='" + topicIndex + "']");
      responses.topicConfidence[topic.topicId] = slider ? Number(slider.value) / 100 : 0.5;
    });
    return responses;
  }

  // Captures the full input state behind a scored calibration so Apply can verify nothing
  // changed: the canonical normalized workspace and the strategy.
  function captureCalibrationSnapshot() {
    return {
      workspaceJSON: engine.canonicalJSONStringify(engine.normalizeWorkspace(state.workspace)),
      strategy: state.strategy
    };
  }

  function handleCalibrationScore() {
    if (draftInvalid || !lastValidWorkspace || !calibrationSession) {
      return;
    }
    const responses = collectCalibrationResponses();
    if (!responses) {
      return;
    }
    try {
      calibrationResponses = responses;
      calibrationPreview = engine.simulateCalibration(state.workspace, calibrationSession.courseId, responses, state.strategy);
      calibrationScoredSnapshot = captureCalibrationSnapshot();
      elements.calibrationStatus.textContent = "";
      renderCalibrationStrip(calibrationPreview);
      renderCalibrationDeltas(calibrationPreview);
      elements.applyCalibrationButton.disabled = false;
    } catch (error) {
      calibrationPreview = null;
      elements.calibrationStatus.textContent = "The calibration could not be scored: " + error.message;
      elements.applyCalibrationButton.disabled = true;
    }
  }

  function clearCalibrationStrip() {
    if (!elements.calibrationStrip) {
      return;
    }
    while (elements.calibrationStrip.firstChild) {
      elements.calibrationStrip.removeChild(elements.calibrationStrip.firstChild);
    }
  }

  // Clears BOTH the calibration state and every visible calibration DOM element (strip,
  // deltas, status, score readout) so stale results from a previous strategy, block length,
  // or workspace never linger over a new plan. Called whenever the calibration inputs are
  // invalidated by a strategy switch, block-length change, workspace edit, or subject change.
  function invalidateCalibrationDisplay(emptyMessage) {
    calibrationPreview = null;
    calibrationResponses = null;
    calibrationScoredSnapshot = { workspaceJSON: "", strategy: "" };
    clearCalibrationStrip();
    if (elements.calibrationDeltas) {
      elements.calibrationDeltas.innerHTML = emptyMessage
        ? "<p class='calibration-empty'>" + escapeHtml(emptyMessage) + "</p>"
        : "";
    }
    if (elements.applyCalibrationButton) {
      elements.applyCalibrationButton.disabled = true;
    }
  }

  // Confidence vs Verified Recall Calibration Strip. Each topic gets one stacked HTML row
  // with a readable HTML topic-name label, a compact safe-DOM SVG plot (dots and bias line
  // only, no SVG text), and a readable HTML bias label. HTML labels stay legible at any
  // viewport width because they render at the CSS font size, never scaled down by a viewBox.
  // All colors resolve from CSS custom properties so both themes meet WCAG AA contrast.
  function renderCalibrationStrip(preview) {
    const container = elements.calibrationStrip;
    if (!container) {
      return;
    }
    clearCalibrationStrip();
    if (!preview || !preview.scored || !preview.scored.topicResults.length) {
      return;
    }
    const styles = getComputedStyle(document.documentElement);
    const inkColor = styles.getPropertyValue("--ink").trim() || "#1F2933";
    const mutedColor = styles.getPropertyValue("--muted").trim() || "#68746D";
    const borderColor = styles.getPropertyValue("--border-strong").trim() || "#857763";
    const accentColor = styles.getPropertyValue("--accent").trim() || "#B64E2A";
    const primaryColor = styles.getPropertyValue("--primary").trim() || "#1E3A2F";
    const tealColor = styles.getPropertyValue("--teal").trim() || "#357B70";
    const cardBg = styles.getPropertyValue("--card").trim() || "#FFFFFF";

    const results = preview.scored.topicResults;
    // Distinguish self-rated from verified recall everywhere: the legend and every SVG
    // accessible name must never call a self-rated custom course "Verified recall".
    const isSelfRated = preview.scored.verifiedSource === "self_rated_quiz";
    const recallDotLabel = isSelfRated ? "Self-rated recall" : "Verified recall";
    const recallAriaLabel = isSelfRated ? "self-rated" : "verified";

    // Legend row as readable HTML, not SVG text.
    const legend = document.createElement("div");
    legend.className = "calibration-strip-legend";
    const legendItems = [
      { color: inkColor, fill: cardBg, label: "Your confidence", hollow: true },
      { color: primaryColor, fill: primaryColor, label: recallDotLabel, hollow: false }
    ];
    legendItems.forEach(function addLegendItem(item) {
      const span = document.createElement("span");
      span.className = "calibration-strip-legend-item";
      const dot = document.createElement("span");
      dot.className = "calibration-strip-legend-dot" + (item.hollow ? " hollow" : "");
      dot.style.borderColor = item.color;
      if (!item.hollow) {
        dot.style.backgroundColor = item.fill;
      }
      span.appendChild(dot);
      const text = document.createElement("span");
      text.textContent = item.label;
      span.appendChild(text);
      legend.appendChild(span);
    });
    container.appendChild(legend);

    // Scale labels share the exact same grid column and width as the plot SVGs below, so the
    // 50% label sits directly under the 50% dot position. The labels use the same 8/200
    // fractional padding as the SVG xFor mapping (xFor(0)=8, xFor(1)=192 on a 200-wide viewBox).
    const scaleRow = document.createElement("div");
    scaleRow.className = "calibration-strip-scale-row";
    const scaleSpacer = document.createElement("span");
    scaleSpacer.className = "calibration-strip-scale-spacer";
    scaleRow.appendChild(scaleSpacer);
    const scaleLabels = document.createElement("div");
    scaleLabels.className = "calibration-strip-scale-labels";
    [0, 50, 100].forEach(function addScaleLabel(value) {
      const span = document.createElement("span");
      span.textContent = value + "%";
      scaleLabels.appendChild(span);
    });
    scaleRow.appendChild(scaleLabels);
    const scaleBiasSpacer = document.createElement("span");
    scaleBiasSpacer.className = "calibration-strip-scale-bias-spacer";
    scaleRow.appendChild(scaleBiasSpacer);

    // One stacked HTML row per topic: name label, SVG plot, bias label. The plot and the
    // scale labels above share grid column 2, so their coordinate systems align exactly.
    const plotWidth = 200;
    const plotHeight = 28;
    results.forEach(function drawTopicRow(result) {
      const row = document.createElement("div");
      row.className = "calibration-strip-row";

      // HTML topic name label (always readable, never scaled by a viewBox).
      const nameLabel = document.createElement("span");
      nameLabel.className = "calibration-strip-topic-name";
      if (result.tested === false) {
        nameLabel.textContent = result.topicName + " (Untested)";
      } else {
        nameLabel.textContent = result.topicName;
      }
      row.appendChild(nameLabel);

      // Compact SVG plot: track line, bias line, and two dots. No text inside the SVG.
      const svg = svgEl("svg", {
        viewBox: "0 0 " + plotWidth + " " + plotHeight,
        class: "calibration-strip-plot",
        role: "img",
        "aria-label": result.tested === false
          ? result.topicName + ": Untested, self-rated confidence " + Math.round(result.selfConfidence * 100) + "%, no " + recallAriaLabel + " recall"
          : result.topicName + ": confidence " + Math.round(result.selfConfidence * 100) + "%, " + recallAriaLabel + " " + Math.round(result.verifiedRecall * 100) + "%",
        preserveAspectRatio: "xMidYMid meet"
      });
      const midY = plotHeight / 2;
      function xFor(value) {
        return Math.max(0, Math.min(1, value)) * (plotWidth - 16) + 8;
      }
      const biasColor = result.classification === "overconfident" ? accentColor
        : (result.classification === "underconfident" ? tealColor : mutedColor);

      // Track line.
      svg.appendChild(svgEl("line", {
        x1: 8, y1: midY, x2: plotWidth - 8, y2: midY,
        stroke: borderColor, "stroke-width": 1, opacity: 0.3
      }));

      if (result.tested !== false && result.verifiedRecall != null) {
        const confX = xFor(result.selfConfidence);
        const verifiedX = xFor(result.verifiedRecall);

        // Bias connecting line.
        svg.appendChild(svgEl("line", {
          x1: Math.min(confX, verifiedX), y1: midY, x2: Math.max(confX, verifiedX), y2: midY,
          stroke: biasColor, "stroke-width": 3, "stroke-linecap": "round", opacity: 0.55
        }));

        // Verified recall dot (filled).
        svg.appendChild(svgEl("circle", {
          cx: verifiedX, cy: midY, r: 6,
          fill: biasColor, stroke: cardBg, "stroke-width": 2
        }));

        // Self-confidence dot (hollow ring).
        svg.appendChild(svgEl("circle", {
          cx: confX, cy: midY, r: 4.5,
          fill: cardBg, stroke: inkColor, "stroke-width": 2
        }));
      } else {
        // Untested topic: show only the self-confidence hollow dot, no verified dot.
        const confX = xFor(result.selfConfidence);
        svg.appendChild(svgEl("circle", {
          cx: confX, cy: midY, r: 4.5,
          fill: cardBg, stroke: inkColor, "stroke-width": 2
        }));
      }
      row.appendChild(svg);

      // HTML bias label (always readable). Untested topics show -- for bias.
      const biasLabel = document.createElement("span");
      biasLabel.className = "calibration-strip-bias " + (result.tested === false ? "untested" : (result.classification || "calibrated"));
      if (result.tested === false) {
        biasLabel.textContent = "--";
      } else {
        biasLabel.textContent = (result.bias > 0 ? "+" : "") + Math.round(result.bias * 100) + "%";
      }
      row.appendChild(biasLabel);

      container.appendChild(row);
    });

    container.appendChild(scaleRow);
  }

  function renderCalibrationDeltas(preview) {
    if (!elements.calibrationDeltas) {
      return;
    }
    if (!preview || !preview.ok) {
      elements.calibrationDeltas.innerHTML = "";
      return;
    }
    // When the same assessed evidence was already applied, show an unchanged state instead
    // of advertising before/after deltas that did not actually happen.
    if (preview.alreadyApplied === true) {
      elements.calibrationDeltas.innerHTML = "<p class='calibration-summary'>" +
        escapeHtml(preview.scored.courseName) + ": Already applied (0.00 day delta). " +
        "This exact assessed evidence was already calibrated; no further stability change occurs.</p>";
      return;
    }
    const scored = preview.scored;
    // Reserve "verified" strictly for actual concept-check results. Self-rated quiz scores
    // are labeled "Self-rated" in both the UI and the PDF so a student never mistakes a
    // self-assessment for verified evidence.
    const isSelfRated = scored.verifiedSource === "self_rated_quiz";
    const recallLabel = isSelfRated ? "Self-rated recall" : "verified recall";
    const vsLabel = isSelfRated ? "vs self-rated" : "vs verified";
    const sourceLabel = scored.hasBuiltinChecks ? "3-question concept check" : "self-rated quiz";
    const parts = [];
    // Report Mean Absolute Error alongside signed bias so canceling +/- errors are visible
    // as mixed evidence rather than a misleading "calibrated" label.
    const maeText = scored.meanAbsoluteError != null
      ? " Mean absolute error " + percent(scored.meanAbsoluteError * 100, 1) + " (signed bias " + (scored.overallBias > 0 ? "+" : "") + percent(scored.overallBias * 100, 1) + ")."
      : "";
    const mixedNote = scored.mixedEvidence
      ? " Large errors in both directions cancel out, so this is mixed evidence, not a clean calibration."
      : "";
    parts.push("<p class='calibration-summary'>" +
      escapeHtml(scored.courseName) + ": " + recallLabel + " " + percent(scored.verifiedRecall * 100) +
      " (" + sourceLabel + "). Overall calibration: " +
      calibrationClassificationBadge(scored.overallClassification) +
      maeText + mixedNote +
      "</p>");

    // Per-topic calibration results. Untested topics render a distinct "Untested" state with
    // -- for verified recall and bias, never a coerced null * 100 = 0%.
    const topicRows = scored.topicResults.map(function topicResultRow(result) {
      const stabilityText = "stability " + engine.round(result.currentStability, 2) + "d to " + engine.round(result.adjustedStability, 2) + "d";
      if (result.tested === false) {
        return "<div class='calibration-topic-result calibration-topic-untested'>" +
          "<span class='calibration-topic-result-name'>" + escapeHtml(result.topicName) + " <span class='calibration-classification-badge untested'>Untested</span></span>" +
          "<span class='calibration-topic-result-detail'>self-rated conf " + percent(result.selfConfidence * 100, 0) +
          " vs verified -- (bias --), " + escapeHtml(stabilityText) + " (unchanged)</span>" +
          "</div>";
      }
      return "<div class='calibration-topic-result'>" +
        "<span class='calibration-topic-result-name'>" + escapeHtml(result.topicName) + " " + calibrationClassificationBadge(result.classification) + "</span>" +
        "<span class='calibration-topic-result-detail'>conf " + percent(result.selfConfidence * 100, 0) +
        " " + vsLabel + " " + percent(result.verifiedRecall * 100, 0) +
        " (bias " + (result.bias > 0 ? "+" : "") + Math.round(result.bias * 100) + "%), " + escapeHtml(stabilityText) + "</span>" +
        "</div>";
    }).join("");
    parts.push("<div>" + topicRows + "</div>");

    // Before/after recall deltas.
    parts.push(calibrationDeltaRowHtml("Exam-day recall (overall)",
      percent(preview.before.examRecallPercent), percent(preview.after.examRecallPercent),
      signedCalibrationPercent(preview.deltas.examRecallPercent), calibrationDeltaClass(preview.deltas.examRecallPercent)));
    parts.push(calibrationDeltaRowHtml("Weakest topic",
      percent(preview.before.worstTopicRecallPercent), percent(preview.after.worstTopicRecallPercent),
      signedCalibrationPercent(preview.deltas.worstTopicRecallPercent), calibrationDeltaClass(preview.deltas.worstTopicRecallPercent)));

    // Per-exam before/after recall.
    preview.perCourseRecall.forEach(function perCourseRow(course) {
      if (course.beforeRecallPercent == null || course.afterRecallPercent == null) {
        return;
      }
      parts.push(calibrationDeltaRowHtml(course.courseName + " (day " + course.examDay + ")",
        percent(course.beforeRecallPercent), percent(course.afterRecallPercent),
        signedCalibrationPercent(course.deltaRecallPercent), calibrationDeltaClass(course.deltaRecallPercent)));
    });

    // Study hours reallocated.
    parts.push(calibrationDeltaRowHtml("Study time",
      preview.before.totalMinutes + " min", preview.after.totalMinutes + " min",
      signedCalibrationMinutes(preview.deltas.totalMinutes), calibrationDeltaClass(preview.deltas.totalMinutes)));
    const realloc = preview.reallocation;
    const moved = realloc.courses.filter(function moved(course) { return course.deltaMinutes !== 0; });
    if (moved.length) {
      const reallocText = moved.map(function describeMove(course) {
        return course.courseName + " " + (course.deltaMinutes > 0 ? "+" : "") + course.deltaMinutes + "m";
      }).join(", ");
      parts.push("<p class='calibration-invariants'>Hours reallocated: " + escapeHtml(reallocText) + ".</p>");
    }
    // v21 P1-2: Report per-topic time movements factually, without inferring mastery from
    // the sign of a delta. The optimizer can shift minutes between tested topics for many
    // reasons (spacing, other courses' needs); a topic losing minutes was not necessarily
    // "mastered". Show every tested topic row even when the course net is zero.
    const testedTopicMoves = (realloc.topics || []).filter(function onlyTestedMoved(topic) {
      return topic.tested && topic.deltaMinutes !== 0;
    });
    if (testedTopicMoves.length) {
      const topicMoveText = testedTopicMoves.map(function describeTopicMove(topic) {
        return topic.topicName + " " + (topic.deltaMinutes > 0 ? "+" : "") + topic.deltaMinutes + "m";
      }).join(", ");
      parts.push("<p class='calibration-invariants'>Tested topic time changes: " + escapeHtml(topicMoveText) + ".</p>");
    }

    // Invariant proof.
    const inv = preview.invariants;
    parts.push("<p class='calibration-invariants'>Invariants: sleep guard " +
      (inv.sleepGuardHolds ? "<span class='ok'>holds</span>" : "<span class='fail'>broken</span>") +
      ", zero clash " +
      (inv.zeroClashHolds ? "<span class='ok'>holds</span>" : "<span class='fail'>broken</span>") +
      ".</p>");

    elements.calibrationDeltas.innerHTML = parts.join("");
  }

  function handleApplyCalibration() {
    if (!calibrationPreview || !calibrationPreview.ok || draftInvalid || !lastValidWorkspace) {
      return;
    }
    // Cancel any pending debounced recompute before applying, so a stale timer cannot
    // fire mid-apply and wipe the fresh Exact Undo snapshot we are about to create.
    window.clearTimeout(refreshTimer);
    try {
      // Verify the preview inputs still match the live form before committing. If any
      // response changed since scoring, regenerate the preview and require a fresh Apply.
      const liveResponses = collectCalibrationResponses();
      if (!liveResponses) {
        return;
      }
      const savedResponsesJSON = JSON.stringify(calibrationResponses);
      const liveResponsesJSON = JSON.stringify(liveResponses);
      // Also verify the live normalized workspace and strategy still match what was scored.
      // A cap edit, strategy switch, or any workspace change invalidates the scored preview.
      const liveSnapshot = captureCalibrationSnapshot();
      const workspaceUnchanged = liveSnapshot.workspaceJSON === calibrationScoredSnapshot.workspaceJSON &&
        liveSnapshot.strategy === calibrationScoredSnapshot.strategy;
      if (savedResponsesJSON !== liveResponsesJSON || calibrationSession.courseId !== elements.calibrationCourseSelect.value || !workspaceUnchanged) {
        invalidateCalibrationDisplay("Inputs changed since scoring. Press Score Calibration to regenerate the preview.");
        elements.calibrationStatus.textContent = "The plan or form changed since this preview was scored. Review the refreshed inputs, then press Score Calibration again.";
        renderCalibrationForm();
        return;
      }
      // Snapshot through the engine so Exact Undo restores the prior workspace bit-for-bit.
      const snapshot = engine.normalizeWorkspace(state.workspace);
      const savedSession = calibrationSession;
      const savedResponses = calibrationResponses;
      const applied = engine.applyCalibration(state.workspace, calibrationSession.courseId, calibrationResponses, state.strategy);
      state.workspace = applied.workspace;
      markUserEdit();
      renderCourseEditor();
      renderPodEditor();
      recompute(false);
      // recompute cleared the calibration state; restore it now so the panel and Exact
      // Undo stay available for the action that just ran.
      preCalibrationWorkspace = snapshot;
      calibrationSession = savedSession;
      calibrationResponses = savedResponses;
      calibrationPreview = applied;
      calibrationScoredSnapshot = captureCalibrationSnapshot();
      renderCalibrationForm();
      renderCalibrationStrip(applied);
      renderCalibrationDeltas(applied);
      elements.undoCalibrationButton.disabled = false;
      elements.applyCalibrationButton.disabled = true;
      if (applied.alreadyApplied === true) {
        elements.calibrationStatus.textContent = "Already applied: this exact assessed evidence was already calibrated. No further stability change (0.00 day delta). Press Exact Undo to restore the previous plan bit-for-bit.";
      } else {
        elements.calibrationStatus.textContent = "Calibration applied to " + applied.scored.courseName + ". Press Exact Undo to restore the previous plan bit-for-bit.";
      }
    } catch (error) {
      elements.calibrationStatus.textContent = "The calibration could not be applied: " + error.message;
    }
  }

  function handleUndoCalibration() {
    if (!preCalibrationWorkspace) {
      return;
    }
    state.workspace = preCalibrationWorkspace;
    preCalibrationWorkspace = null;
    calibrationPreview = null;
    calibrationSession = null;
    calibrationResponses = null;
    markUserEdit();
    renderCourseEditor();
    renderPodEditor();
    recompute(false);
    renderCalibrationForm();
    clearCalibrationStrip();
    if (elements.calibrationDeltas) {
      elements.calibrationDeltas.innerHTML = "";
    }
    elements.undoCalibrationButton.disabled = true;
    elements.applyCalibrationButton.disabled = true;
    elements.calibrationStatus.textContent = "Calibration undone. Your previous plan is restored exactly.";
  }

  function renderCalibrationPanel() {
    populateCalibrationCourseSelect();
    if (elements.applyCalibrationButton) {
      elements.applyCalibrationButton.disabled = !calibrationPreview || !calibrationPreview.ok || Boolean(preCalibrationWorkspace);
    }
    if (elements.undoCalibrationButton) {
      elements.undoCalibrationButton.disabled = !preCalibrationWorkspace;
    }
    if (elements.calibrationStartButton) {
      elements.calibrationStartButton.disabled = draftInvalid || !lastValidWorkspace;
    }
    if (draftInvalid || !lastValidWorkspace) {
      calibrationSession = null;
      invalidateCalibrationDisplay("Fix the highlighted entries to run the readiness quick-check.");
      renderCalibrationForm();
    }
  }

  function copyShareLink() {
    const validation = engine.validateWorkspace(state.workspace);
    if (!validation.valid || podDraftErrorList().length) {
      elements.shareStatus.textContent = "Fix the highlighted entries before sharing the plan.";
      return;
    }
    // The strict importer rejects finished blocks that no longer fit the schedule, so warn
    // before a link is copied that a classmate's browser would refuse to open.
    const importable = engine.validateWorkspace(validation.workspace, { strictProgress: true });
    if (!importable.valid) {
      elements.shareStatus.textContent = "This plan has finished blocks that no longer fit the schedule, so a share link would be rejected on load. Re-plan or clear progress first.";
      return;
    }
    let link;
    try {
      link = inviteBaseUrl() + engine.planShareHash(validation.workspace, state.strategy);
    } catch (error) {
      elements.shareStatus.textContent = error.message;
      return;
    }
    const protocol = window.location && window.location.protocol ? window.location.protocol : "";
    const hostname = window.location && window.location.hostname ? window.location.hostname : "";
    const fromFile = protocol === "file:";
    const localOnly = fromFile || hostname === "localhost" || hostname.endsWith(".localhost") || /^127\./.test(hostname) || hostname === "0.0.0.0" || hostname === "[::1]";
    // A file path link would show the computer's folder names, so it is copied but not displayed.
    elements.shareLinkOutput.hidden = fromFile;
    elements.shareLinkOutput.value = link;
    function copiedMessage() {
      elements.shareStatus.textContent = localOnly ?
        "Link copied, but ExamBridge is open from this computer, so the link only opens here. Share it from the hosted copy so your pod can open it." :
        "Share link copied. It holds your whole workspace and your " + strategyName(state.strategy) + " strategy inside the link itself, so your pod sees the identical schedule; nothing is uploaded.";
    }
    function selectForManualCopy() {
      elements.shareLinkOutput.hidden = false;
      elements.shareLinkOutput.focus();
      elements.shareLinkOutput.select();
      elements.shareStatus.textContent = localOnly ?
        "Copy the selected link. ExamBridge is open from this computer, so it only opens here; share it from the hosted copy." :
        "Copy the selected link and send it to your study pod. It carries your " + strategyName(state.strategy) + " strategy so they see the same schedule.";
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(link).then(copiedMessage, selectForManualCopy);
    } else {
      selectForManualCopy();
    }
  }

  // Shows a load banner for a #plan= link. Nothing changes until the student presses Load plan,
  // so a link can never overwrite a saved plan on its own, and a malformed link only ever
  // produces an accessible notice.
  function renderPlanShareBanner() {
    const banner = elements.planShareBanner;
    if (!pendingPlanShare) {
      banner.hidden = true;
      banner.innerHTML = "";
      return;
    }
    banner.hidden = false;
    if (!pendingPlanShare.valid) {
      banner.className = "invite-banner invite-error";
      banner.innerHTML = "<strong>This shared plan link could not be opened.</strong> " + escapeHtml(pendingPlanShare.errors[0] || "It is not a valid plan link.") +
        " Your saved plan is untouched. <button type='button' class='small-button' data-plan-action='dismiss'>Dismiss</button>";
      return;
    }
    banner.className = "invite-banner";
    const workspace = pendingPlanShare.workspace;
    const courseNames = workspace.courses.map(function pickName(course) { return course.name; });
    // State the baseline behavior clearly: a v2 link carries the sender's strategy and loading
    // applies it so the recipient sees the identical schedule; a v1 link carries no strategy,
    // so the recipient keeps their current one.
    const strategyNote = pendingPlanShare.strategy
      ? " It carries the sender's " + escapeHtml(strategyName(pendingPlanShare.strategy)) + " strategy, and loading applies it so you see the identical schedule."
      : " This older link carries no strategy, so loading keeps your current " + escapeHtml(strategyName(state.strategy)) + " strategy.";
    banner.innerHTML = "<strong>Shared plan link: " + escapeHtml(workspace.meta.name || "Finals week") + ".</strong> " +
      escapeHtml(courseNames.length + (courseNames.length === 1 ? " course" : " courses") + " (" + courseNames.join(", ") + "), start " + workspace.meta.startDate + ". ") +
      "Loading replaces your current workspace only when you press Load plan; your autosave is untouched until then." + strategyNote + " " +
      "<span class='action-row compact-actions'><button type='button' class='small-button primary-button' data-plan-action='load'>Load plan</button>" +
      "<button type='button' class='small-button' data-plan-action='dismiss'>Dismiss</button></span>";
  }

  function readPlanShareFromLocation() {
    const hash = window.location && typeof window.location.hash === "string" ? window.location.hash : "";
    const share = engine.planShareFromHash(hash);
    if (share) {
      pendingPlanShare = share;
      renderPlanShareBanner();
    }
  }

  function handlePlanShareClick(event) {
    const button = event.target.closest("button[data-plan-action]");
    if (!button || !pendingPlanShare) {
      return;
    }
    if (button.dataset.planAction === "load" && pendingPlanShare.valid) {
      // decodePlanShare already returned a fresh, strictly validated copy owned by this load.
      state.workspace = pendingPlanShare.workspace;
      // A v2 link carries the sender's strategy; apply it so the recipient sees the identical
      // schedule. A v1 link carries none, so the recipient keeps their current strategy.
      const loadedStrategy = pendingPlanShare.strategy;
      if (loadedStrategy) {
        state.strategy = loadedStrategy;
      }
      stressTest = null;
      state.presetId = typeof state.workspace.meta.presetId === "string" && presets.factories[state.workspace.meta.presetId] ? state.workspace.meta.presetId : state.presetId;
      pendingPlanShare = null;
      clearLocationHash();
      renderPlanShareBanner();
      markUserEdit();
      renderCourseEditor();
      renderPodEditor();
      recompute(false);
      elements.shareStatus.textContent = loadedStrategy
        ? "Loaded the shared plan with the sender's " + strategyName(loadedStrategy) + " strategy, so the schedule matches theirs exactly."
        : "Loaded the shared plan. This older link carried no strategy, so your current " + strategyName(state.strategy) + " strategy stays in force.";
      return;
    }
    pendingPlanShare = null;
    clearLocationHash();
    renderPlanShareBanner();
  }

  function downloadText(filename, text, type) {
    const blob = new Blob([text], { type: type || "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(function revoke() { URL.revokeObjectURL(url); }, 200);
  }

  function syncUtcOffsetMinutes() {
    // The engine reads the offset from the result workspace, so keep the workspace and the
    // active result in step with the browser offset when UTC export is enabled.
    const offsetMinutes = -(new Date().getTimezoneOffset());
    state.workspace.meta.utcOffsetMinutes = offsetMinutes;
    if (activeResult) {
      activeResult.workspace.meta.utcOffsetMinutes = offsetMinutes;
    }
  }

  // Advisor analysis for exports must describe the SAME workspace as the exported blocks.
  // When a what-if shock preview is active, the on-screen advisor diagnoses the preview
  // workspace, but the export must never mix that preview diagnosis into the committed
  // plan's Markdown or print output. Recompute against the committed workspace instead.
  function advisorForExport() {
    if (draftInvalid || !lastValidWorkspace) {
      return { analysis: null, recovery: null };
    }
    const shockScopeActive = Boolean(shockPreview && shockPreview.workspace && shockSelection.length);
    if (!shockScopeActive) {
      return { analysis: advisorAnalysis, recovery: advisorRecovery };
    }
    try {
      const analysis = engine.analyzeBottleneck(state.workspace, state.strategy);
      const recovery = analysisHasRecoveryTarget(analysis)
        ? engine.suggestRecovery(state.workspace, state.strategy)
        : null;
      return { analysis, recovery };
    } catch (error) {
      return { analysis: null, recovery: null };
    }
  }

  function markdownForActivePlan() {
    if (!activeResult) {
      return "";
    }
    const base = engine.exportMarkdownBrief(activeResult, podResult);
    const exported = advisorForExport();
    if (!exported.analysis) {
      return base;
    }
    const advisorMd = engine.exportBottleneckMarkdown(exported.analysis, exported.recovery);
    return base.replace(/\nGenerated offline by ExamBridge\.\n$/, "\n" + advisorMd + "\n\nGenerated offline by ExamBridge.\n");
  }

  function renderPrintBrief() {
    if (!activeResult) {
      elements.printBrief.innerHTML = "";
      return;
    }
    // Zero-capacity consistency: never print a vacuous "100% daily balance at peak 0".
    const zeroCapacity = activeResult.metrics.totalMinutes === 0;
    const metrics = zeroCapacity ? [
      ["Weakest topic", "No study time"],
      ["Exam-day recall", "No study time (decay-only estimate)"],
      ["Study", "0 min"],
      ["Daily balance", "No study"],
      ["Sleep protected", sleepHours(activeResult.metrics) + ", " + sleepDetail(activeResult.metrics).toLowerCase()]
    ] : [
      ["Weakest topic", percent(activeResult.metrics.worstTopicRecallPercent)],
      ["Exam-day recall", percent(activeResult.metrics.examRecallPercent)],
      ["Study", activeResult.metrics.totalMinutes + " min"],
      ["Daily balance", percent(activeResult.metrics.jainFairness * 100, 0) + ", peak " + activeResult.metrics.peakDailyMinutes + " min"],
      ["Sleep protected", sleepHours(activeResult.metrics) + ", " + sleepDetail(activeResult.metrics).toLowerCase()]
    ];
    const courseRows = activeResult.courseOutcomes.map(function courseRow(course) {
      return "<tr><td>" + escapeHtml(course.name) + "</td><td>" + escapeHtml(dayLabel(course.examDay)) + "</td><td>" + percent(course.recallPercent) + "</td><td>" + percent(course.targetRecall * 100, 0) + "</td></tr>";
    }).join("");
    const blocksByDay = new Map();
    activeResult.blocks.forEach(function groupBlock(block) {
      if (!blocksByDay.has(block.day)) {
        blocksByDay.set(block.day, []);
      }
      blocksByDay.get(block.day).push(block);
    });
    const blockRows = Array.from(blocksByDay.keys()).sort(function byDay(a, b) { return a - b; }).map(function dayRow(day) {
      const plan = blocksByDay.get(day).map(function blockText(block) {
        return "<span class='print-time'>" + escapeHtml((block.done ? CHECK_MARK + " " : "") + block.start + "-" + block.end) +
          "</span> " + escapeHtml(block.courseName + ": " + block.topicName);
      }).join("; ");
      return "<tr><td>" + escapeHtml(dayLabel(day)) + "</td><td>Day " + day + "</td><td>" + plan + "</td></tr>";
    }).join("");
    const podPrint = podResult && podResult.matches.length ? "<h2>Study-pod pairing sheet</h2>" +
      "<p>These pairings are independent peer-study suggestions, not reserved blocks in the solo schedule. Confirm times with your partner.</p>" +
      "<table><thead><tr><th>Day</th><th>Time</th><th>Teacher</th><th>Learner</th><th>Topic</th></tr></thead><tbody>" +
      podResult.matches.map(function matchRow(match) {
        return "<tr><td>" + escapeHtml(dayNames[match.day]) + "</td><td>" + escapeHtml(match.start + "-" + match.end) + "</td><td>" + escapeHtml(match.teacherName) + "</td><td>" + escapeHtml(match.learnerName) + "</td><td>" + escapeHtml(match.topic) + "</td></tr>";
      }).join("") + "</tbody></table>" +
      "<h2>Pod teaching load</h2><table><thead><tr><th>Student</th><th>Teaching</th><th>Learning</th></tr></thead><tbody>" +
      podResult.teachingLoads.map(function loadRow(load) {
        return "<tr><td>" + escapeHtml(load.name) + "</td><td>" + load.teachingMinutes + " min</td><td>" + load.learningMinutes + " min</td></tr>";
      }).join("") + "</tbody></table>" : "";
    let advisorPrint = "";
    const exportedAdvisor = advisorForExport();
    if (exportedAdvisor.analysis && exportedAdvisor.analysis.hasBottleneck) {
      advisorPrint = "<h2>Bottleneck advisor</h2>" +
        "<p><strong>" + escapeHtml(bottleneckTypeLabel(exportedAdvisor.analysis.reason)) + "</strong> (severity " + exportedAdvisor.analysis.severity + "): " + escapeHtml(exportedAdvisor.analysis.detail) + "</p>";
      if (exportedAdvisor.recovery && exportedAdvisor.recovery.ok && exportedAdvisor.recovery.deltas) {
        const d = exportedAdvisor.recovery.deltas;
        // Label as a proposal with the metric it improves; reserve "applied" for a recorded commit.
        const improved = [];
        if (d.examRecallPercent > 0) {
          improved.push("exam recall");
        }
        if (d.worstTopicRecallPercent > 0) {
          improved.push("weakest-topic recall");
        }
        advisorPrint += "<p>Recovery proposal (not yet applied)" + (improved.length ? ", improves " + escapeHtml(improved.join(", ")) : "") + ": " + escapeHtml(exportedAdvisor.recovery.message) + " Exam recall " +
          percent(exportedAdvisor.recovery.before.examRecallPercent) + " to " + percent(exportedAdvisor.recovery.after.examRecallPercent) +
          " (" + (d.examRecallPercent >= 0 ? "+" : "") + d.examRecallPercent.toFixed(1) + "%), weakest topic " +
          percent(exportedAdvisor.recovery.before.worstTopicRecallPercent) + " to " + percent(exportedAdvisor.recovery.after.worstTopicRecallPercent) +
          " (" + (d.worstTopicRecallPercent >= 0 ? "+" : "") + d.worstTopicRecallPercent.toFixed(1) + "%).</p>";
      } else if (exportedAdvisor.recovery && !exportedAdvisor.recovery.ok) {
        advisorPrint += "<p>" + escapeHtml(exportedAdvisor.recovery.message) + "</p>";
      }
    } else if (exportedAdvisor.analysis) {
      advisorPrint = "<h2>Bottleneck advisor</h2><p>" + escapeHtml(exportedAdvisor.analysis.message) + "</p>";
    }
    let calibrationPrint = "";
    if (calibrationPreview && calibrationPreview.ok && calibrationPreview.scored) {
      const scored = calibrationPreview.scored;
      const isSelfRated = scored.verifiedSource === "self_rated_quiz";
      const printRecallLabel = isSelfRated ? "Self-rated recall" : "Verified recall";
      const printMae = scored.meanAbsoluteError != null
        ? " Mean absolute error " + percent(scored.meanAbsoluteError * 100, 1) + " (signed bias " + (scored.overallBias > 0 ? "+" : "") + percent(scored.overallBias * 100, 1) + ")."
        : "";
      const printMixed = scored.mixedEvidence ? " Mixed evidence: large errors in both directions cancel." : "";
      calibrationPrint = "<h2>Readiness calibration: " + escapeHtml(scored.courseName) + "</h2>" +
        "<p>" + printRecallLabel + " " + percent(scored.verifiedRecall * 100) +
        " (" + (scored.hasBuiltinChecks ? "3-question concept check" : "self-rated quiz") +
        "). Overall calibration: <span class='print-calibration-badge'>" + escapeHtml(scored.overallClassification) + "</span>." +
        printMae + printMixed + " " +
        "Exam-day recall " + percent(calibrationPreview.before.examRecallPercent) + " to " + percent(calibrationPreview.after.examRecallPercent) +
        " (" + signedCalibrationPercent(calibrationPreview.deltas.examRecallPercent) + "). " +
        "Sleep guard " + (calibrationPreview.invariants.sleepGuardHolds ? "holds" : "broken") +
        ", zero clash " + (calibrationPreview.invariants.zeroClashHolds ? "holds" : "broken") + ".</p>";
    }
    elements.printBrief.innerHTML = "<h1>ExamBridge Study Brief</h1>" +
      "<div><strong>" + escapeHtml(state.workspace.meta.name || "Finals week") + "</strong> | " + escapeHtml(strategyName(state.strategy)) + " | Start " + escapeHtml(state.workspace.meta.startDate) + "</div>" +
      "<div class='print-metrics'>" + metrics.map(function metricHtml(item) {
        return "<div class='print-metric'><strong>" + item[1] + "</strong><br>" + item[0] + "</div>";
      }).join("") + "</div>" +
      "<h2>Course forecast</h2><table><thead><tr><th>Course</th><th>Exam</th><th>Recall</th><th>Target</th></tr></thead><tbody>" + courseRows + "</tbody></table>" +
      advisorPrint +
      calibrationPrint +
      podPrint +
      "<h2>Study blocks</h2><table class='print-blocks'><thead><tr><th>Date</th><th>Day</th><th>Focused plan</th></tr></thead><tbody>" + blockRows + "</tbody></table>";
  }

  function attachEvents() {
    elements.presetSelect.addEventListener("change", function onPreset() {
      // A preset replaces both the working plan and its local autosave.
      const hasChanges = storageLocked || pendingUserEdit || draftInvalid || stressTest ||
        engine.canonicalJSONStringify(state.workspace) !== engine.canonicalJSONStringify(engine.normalizeWorkspace(defaultWorkspace()));
      if (hasChanges && !window.confirm("Replace your current plan and local autosave with this preset? Cancel to keep your work.")) {
        elements.presetSelect.value = state.presetId;
        return;
      }
      window.clearTimeout(refreshTimer);
      state.presetId = elements.presetSelect.value;
      state.workspace = defaultWorkspace();
      stressTest = null;
      state.selectedDay = 0;
      progressNote = "";
      state.curveCourse = "all";
      markUserEdit();
      renderCourseEditor();
      renderPodEditor();
      recompute(false);
    });
    elements.startDate.addEventListener("change", function onStartDate() {
      const chosen = elements.startDate.value;
      if (chosen && chosen < elements.startDate.min) {
        return; // The year is still being typed, such as 0002 on the way to 2026.
      }
      // A cleared date is an empty string, which validation reports as an unsaved draft.
      state.workspace.meta.startDate = chosen ? startOfChosenWeek(chosen) : "";
      progressNote = "";
      scheduleRecompute();
    });
    elements.startDate.addEventListener("blur", function onStartDateBlur() {
      elements.startDate.value = state.workspace.meta.startDate;
    });
    elements.strategyButtons.forEach(function eachStrategy(button) {
      button.addEventListener("click", function onStrategy() {
        state.strategy = button.dataset.strategy;
        activeResult = resultForStrategy(state.strategy);
        syncControlValues();
        renderHero();
        renderNextBlockBar();
        renderMetrics();
        renderComparison();
        drawTimeline();
        drawRecallCurve();
        drawPodMap();
        renderDayInspector();
        renderPrintBrief();
        refreshShockPreview();
        refreshAdvisor();
        // Strategy changes alter the schedule, so the heatmap, check-in preview, and
        // calibration preview must all be recomputed against the new active result.
        // Stale state from a previous strategy must never survive the switch. Clear both
        // the calibration state and its visible DOM so old deltas never linger. The session
        // is cleared too, so the form rebuilds to the Start state; the message must direct
        // the student to Start, never to a Score button that no longer exists.
        checkinPreview = null;
        checkinPreviewSnapshot = { workspaceJSON: "", day: -1, strategy: "" };
        calibrationSession = null;
        invalidateCalibrationDisplay("Strategy changed. Press Start Quick-Check to score a fresh calibration against the new plan.");
        renderCheckinPanel();
        renderHeatmap();
        renderCalibrationPanel();
        renderCalibrationForm();
        refreshStressPanel();
        persistState();
      });
    });
    elements.dailyCap.addEventListener("input", function onCap() {
      state.workspace.settings.maxDailyStudyMinutes = Number(elements.dailyCap.value);
      elements.capValue.textContent = elements.dailyCap.value + " min";
      scheduleRecompute();
    });
    elements.sleepGuard.addEventListener("input", function onSleep() {
      state.workspace.settings.sleepGuardHours = Number(elements.sleepGuard.value);
      elements.sleepValue.textContent = elements.sleepGuard.value + " h";
      scheduleRecompute();
    });
    elements.blockMinutes.addEventListener("change", function onBlockMinutes() {
      state.workspace.settings.blockMinutes = Number(elements.blockMinutes.value);
      scheduleRecompute();
    });
    elements.curveCourseSelect.addEventListener("change", function onCurveCourse() {
      state.curveCourse = elements.curveCourseSelect.value;
      drawRecallCurve();
      persistState();
    });
    function inspectCurve(event) {
      if (!curvePlotMetrics || !activeResult) {
        return;
      }
      const point = canvasPoint(elements.curveCanvas, event);
      const inside = point.x >= curvePlotMetrics.left && point.x <= curvePlotMetrics.right && point.y >= curvePlotMetrics.top && point.y <= curvePlotMetrics.bottom;
      curveHover = inside ? {
        time: (point.x - curvePlotMetrics.left) / (curvePlotMetrics.right - curvePlotMetrics.left) * curvePlotMetrics.endTime,
        y: point.y,
        fromKeyboard: false
      } : null;
      drawRecallCurve();
    }
    elements.curveCanvas.addEventListener("mousemove", inspectCurve);
    elements.curveCanvas.addEventListener("click", inspectCurve);
    elements.curveCanvas.addEventListener("mouseleave", function clearCurveHover() {
      if (curveHover && curveHover.fromKeyboard) {
        return;
      }
      curveHover = null;
      drawRecallCurve();
    });
    elements.curveCanvas.addEventListener("keydown", function onCurveKey(event) {
      if (!curvePlotMetrics || !["ArrowLeft", "ArrowRight", "Home", "End", "Escape"].includes(event.key)) {
        return;
      }
      event.preventDefault();
      if (event.key === "Escape") {
        curveHover = null;
        elements.curveReadout.textContent = "";
        drawRecallCurve();
        return;
      }
      const endTime = curvePlotMetrics.endTime;
      const step = event.shiftKey ? 1 : 0.25;
      let time = curveHover && finiteTime(curveHover.time) ? curveHover.time : -step;
      if (event.key === "Home") {
        time = 0;
      } else if (event.key === "End") {
        time = endTime;
      } else {
        time += event.key === "ArrowRight" ? step : -step;
      }
      curveHover = { time: Math.max(0, Math.min(endTime, time)), y: null, fromKeyboard: true };
      drawRecallCurve();
    });
    elements.curveCanvas.addEventListener("blur", function clearCurveFocus() {
      if (curveHover && curveHover.fromKeyboard) {
        curveHover = null;
        drawRecallCurve();
      }
    });
    function inspectPodMap(event) {
      const point = canvasPoint(elements.podCanvas, event);
      const hit = podHitRegions.slice().reverse().find(function findHit(region) {
        return point.x >= region.x0 && point.x <= region.x1 && point.y >= region.y0 && point.y <= region.y1;
      });
      podFocusIndex = -1;
      podHover = hit ? { x: point.x, y: point.y, lines: hit.lines } : null;
      elements.podCanvas.style.cursor = hit ? "pointer" : "default";
      drawPodMap();
    }
    elements.podCanvas.addEventListener("mousemove", inspectPodMap);
    elements.podCanvas.addEventListener("click", inspectPodMap);
    elements.podCanvas.addEventListener("mouseleave", function clearPodHover() {
      if (podFocusIndex >= 0) {
        return;
      }
      podHover = null;
      elements.podCanvas.style.cursor = "default";
      drawPodMap();
    });
    elements.podCanvas.addEventListener("keydown", function onPodKey(event) {
      if (!["ArrowLeft", "ArrowRight", "Home", "End", "Escape"].includes(event.key) || !podHitRegions.length) {
        return;
      }
      event.preventDefault();
      if (event.key === "Escape") {
        podFocusIndex = -1;
        podHover = null;
        elements.podReadout.textContent = "";
        drawPodMap();
        return;
      }
      const last = podHitRegions.length - 1;
      if (event.key === "Home") {
        podFocusIndex = 0;
      } else if (event.key === "End") {
        podFocusIndex = last;
      } else if (event.key === "ArrowRight") {
        podFocusIndex = podFocusIndex >= last ? 0 : podFocusIndex + 1;
      } else {
        podFocusIndex = podFocusIndex <= 0 ? last : podFocusIndex - 1;
      }
      const region = podHitRegions[podFocusIndex];
      podHover = { x: (region.x0 + region.x1) / 2, y: (region.y0 + region.y1) / 2, lines: region.lines };
      elements.podReadout.textContent = region.lines.join(". ");
      drawPodMap();
    });
    elements.podCanvas.addEventListener("blur", function clearPodFocus() {
      if (podFocusIndex >= 0) {
        podFocusIndex = -1;
        podHover = null;
        drawPodMap();
      }
    });
    elements.themeToggle.addEventListener("click", function onTheme() {
      state.themeOverride = true;
      state.theme = state.theme === "dark" ? "light" : "dark";
      applyTheme();
      drawTimeline();
      drawRecallCurve();
      drawPodMap();
      // Repaint the calibration strip and heatmap so SVG colors resolve from the new
      // theme's CSS custom properties instead of leaving stale light/dark ink.
      renderHeatmap();
      if (calibrationPreview && calibrationPreview.ok) {
        renderCalibrationStrip(calibrationPreview);
      }
      persistState();
    });
    if (typeof window.matchMedia === "function") {
      const schemeQuery = window.matchMedia("(prefers-color-scheme: dark)");
      const followScheme = function onSchemeChange(event) {
        if (state.themeOverride) {
          return;
        }
        state.theme = event.matches ? "dark" : "light";
        applyTheme();
        drawTimeline();
        drawRecallCurve();
        drawPodMap();
        renderHeatmap();
        if (calibrationPreview && calibrationPreview.ok) {
          renderCalibrationStrip(calibrationPreview);
        }
      };
      if (typeof schemeQuery.addEventListener === "function") {
        schemeQuery.addEventListener("change", followScheme);
      } else if (typeof schemeQuery.addListener === "function") {
        schemeQuery.addListener(followScheme);
      }
    }
    elements.timelineCanvas.addEventListener("click", function onTimelineClick(event) {
      const x = canvasPoint(elements.timelineCanvas, event).x;
      const region = timelineRegions.find(function findRegion(item) { return x >= item.x0 && x <= item.x1; });
      if (region) {
        state.selectedDay = region.day;
        progressNote = "";
        drawTimeline();
        renderDayInspector();
      }
    });
    elements.dayInspector.addEventListener("click", handleProgressClick);
    // P1-8: quick-jump buttons on the first-screen next-block bar.
    if (elements.quickEditExams) {
      elements.quickEditExams.addEventListener("click", function jumpToExams() {
        const details = document.getElementById("course-details");
        if (details) {
          details.open = true;
          details.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      });
    }
    if (elements.quickEditAvailability) {
      elements.quickEditAvailability.addEventListener("click", function jumpToAvailability() {
        const details = document.getElementById("availability-details");
        if (details) {
          details.open = true;
          details.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      });
    }
    if (elements.quickStressTest) {
      elements.quickStressTest.addEventListener("click", function jumpToStress() {
        const panel = document.getElementById("stress-title");
        if (panel) {
          panel.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      });
    }
    elements.copyInviteButton.addEventListener("click", copyInviteLink);
    elements.inviteBanner.addEventListener("click", handleInviteClick);
    window.addEventListener("hashchange", readInviteFromLocation);
    elements.shockToggles.addEventListener("click", handleShockToggle);
    elements.applyShockButton.addEventListener("click", applyShockToWorkspace);
    elements.clearShockButton.addEventListener("click", clearShockTest);
    elements.stressCompareButton.addEventListener("click", toggleStressPanel);
    elements.stressResetButton.addEventListener("click", resetStressTest);
    elements.stressResults.addEventListener("click", handleStressApply);
    elements.applyRecoveryButton.addEventListener("click", applyRecovery);
    elements.undoRecoveryButton.addEventListener("click", undoRecovery);
    if (elements.simulateMissedDayButton) {
      elements.simulateMissedDayButton.addEventListener("click", handleSimulateMissedDay);
    }
    if (elements.applyMissedDayButton) {
      elements.applyMissedDayButton.addEventListener("click", handleApplyMissedDay);
    }
    if (elements.undoMissedDayButton) {
      elements.undoMissedDayButton.addEventListener("click", handleUndoMissedDay);
    }
    if (elements.checkinDaySelect) {
      elements.checkinDaySelect.addEventListener("change", refreshCheckinPreview);
    }
    if (elements.calibrationStartButton) {
      elements.calibrationStartButton.addEventListener("click", handleCalibrationStart);
    }
    if (elements.calibrationCourseSelect) {
      // Changing the subject invalidates any in-progress session and scored preview so a
      // stale calibration can never be applied to a different course. Clear both state and
      // visible DOM.
      elements.calibrationCourseSelect.addEventListener("change", function onCalibrationCourseChange() {
        calibrationSession = null;
        invalidateCalibrationDisplay("");
        renderCalibrationForm();
        elements.calibrationStatus.textContent = "";
      });
    }
    if (elements.applyCalibrationButton) {
      elements.applyCalibrationButton.addEventListener("click", handleApplyCalibration);
    }
    if (elements.undoCalibrationButton) {
      elements.undoCalibrationButton.addEventListener("click", handleUndoCalibration);
    }
    // Native Cmd+P / Ctrl+P fires beforeprint without passing through the Print brief
    // button, so render the print brief (including the calibration summary) here to keep
    // the native print path complete and compact.
    window.addEventListener("beforeprint", function onBeforePrint() {
      renderPrintBrief();
    });
    elements.copyShareLinkButton.addEventListener("click", copyShareLink);
    elements.planShareBanner.addEventListener("click", handlePlanShareClick);
    window.addEventListener("hashchange", readPlanShareFromLocation);
    elements.timelineCanvas.addEventListener("keydown", function onTimelineKey(event) {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") {
        return;
      }
      event.preventDefault();
      const direction = event.key === "ArrowRight" ? 1 : -1;
      state.selectedDay = Math.max(0, Math.min(examHorizon(), state.selectedDay + direction));
      progressNote = "";
      drawTimeline();
      renderDayInspector();
    });
    elements.addCourseButton.addEventListener("click", function onAddCourse() {
      const ids = new Set(state.workspace.courses.map(function pickId(course) { return course.id; }));
      state.workspace.courses.push({
        id: makeUniqueId("course", ids),
        name: "New course",
        examDay: Math.min(21, examHorizon() + 1),
        examHour: state.workspace.settings.examHour,
        weight: 1,
        targetRecall: 0.8,
        topics: [{ id: "topic_1", name: "Core topic", difficulty: 6, stability: 1.5, weight: 1, lastReviewDay: 0 }]
      });
      renderCourseEditor();
      scheduleRecompute();
    });
    elements.courseEditor.addEventListener("input", function onCourseInput(event) {
      updateCourseField(event.target);
    });
    if (elements.availabilityEditor) {
      elements.availabilityEditor.addEventListener("input", function onAvailabilityInput(event) {
        const target = event.target;
        const dayRow = target.closest("[data-availability-day]");
        if (!dayRow) {
          return;
        }
        const day = Number(dayRow.dataset.availabilityDay);
        const field = target.dataset.availabilityField;
        if (!field) {
          return;
        }
        let entry = state.workspace.availability.find(function findEntry(item) { return item.day === day; });
        if (!entry) {
          entry = { day, maxMinutes: state.workspace.settings.maxDailyStudyMinutes, windows: [] };
          state.workspace.availability.push(entry);
          state.workspace.availability.sort(function byDay(a, b) { return a.day - b.day; });
        }
        if (field === "maxMinutes") {
          entry.maxMinutes = numericInputValue(target.value, entry.maxMinutes);
        } else {
          const windowRow = target.closest("[data-window-index]");
          if (!windowRow) {
            return;
          }
          const windowIndex = Number(windowRow.dataset.windowIndex);
          const window = entry.windows[windowIndex];
          if (!window) {
            return;
          }
          const hours = timeInputToHours(target.value);
          if (hours == null) {
            return;
          }
          window[field] = hours;
        }
        scheduleRecompute();
      });
      elements.availabilityEditor.addEventListener("click", function onAvailabilityClick(event) {
        const button = event.target.closest("button[data-availability-action]");
        if (!button) {
          return;
        }
        const dayRow = button.closest("[data-availability-day]");
        if (!dayRow) {
          return;
        }
        const day = Number(dayRow.dataset.availabilityDay);
        const entry = state.workspace.availability.find(function findEntry(item) { return item.day === day; });
        const action = button.dataset.availabilityAction;
        if (action === "add-window") {
          if (!entry) {
            state.workspace.availability.push({ day, maxMinutes: state.workspace.settings.maxDailyStudyMinutes, windows: [{ start: 16, end: 18 }] });
            state.workspace.availability.sort(function byDay(a, b) { return a.day - b.day; });
          } else {
            entry.windows.push({ start: 16, end: 18 });
          }
          renderAvailabilityEditor();
          scheduleRecompute();
        } else if (action === "remove-window") {
          const windowRow = button.closest("[data-window-index]");
          if (entry && windowRow) {
            entry.windows.splice(Number(windowRow.dataset.windowIndex), 1);
            renderAvailabilityEditor();
            scheduleRecompute();
          }
        }
      });
    }
    elements.courseEditor.addEventListener("change", function onCourseChange(event) {
      if (event.target.tagName === "SELECT") {
        updateCourseField(event.target);
      }
    });
    elements.courseEditor.addEventListener("click", function onCourseClick(event) {
      if (event.target.matches("button[data-action]")) {
        handleCourseAction(event.target);
      }
    });
    elements.addStudentButton.addEventListener("click", function onAddStudent() {
      const students = state.workspace.pod.students;
      if (students.length >= 6) {
        return;
      }
      const ids = new Set(students.map(function pickId(student) { return student.id; }));
      const additions = students.length === 0 ? Math.min(2, 6 - students.length) : 1;
      for (let index = 0; index < additions; index += 1) {
        const id = makeUniqueId("student", ids);
        ids.add(id);
        students.push({
          id,
          name: "New classmate " + (students.length + 1),
          freeWindows: [{ day: 1, start: 16, end: 18 }],
          confidence: { [podTopicNames()[0] || "Calculus"]: 3 }
        });
      }
      renderPodEditor();
      scheduleRecompute();
    });
    elements.podEditor.addEventListener("input", function onPodInput(event) {
      updateStudentField(event.target);
    });
    elements.podEditor.addEventListener("click", function onPodClick(event) {
      const action = event.target.closest("button[data-pod-action]");
      if (!action) {
        return;
      }
      const card = action.closest("[data-student-index]");
      const index = Number(card.dataset.studentIndex);
      const student = state.workspace.pod.students[index];
      if (!student) {
        return;
      }
      if (action.dataset.podAction === "add-window") {
        addFreeWindow(card);
        return;
      }
      if (action.dataset.podAction === "add-confidence") {
        const current = readConfidenceRows(card);
        const nextTopic = podTopicNames().find(function unused(name) { return !Object.prototype.hasOwnProperty.call(current, name); }) || "New topic";
        current[nextTopic] = 3;
        student.confidence = current;
        renderPodEditor();
        scheduleRecompute();
        return;
      }
      if (action.dataset.podAction === "remove-confidence") {
        action.closest(".confidence-row").remove();
        student.confidence = readConfidenceRows(card);
        renderPodEditor();
        scheduleRecompute();
        return;
      }
      if (action.dataset.podAction === "remove-student" && window.confirm("Remove " + student.name + " from the study pod?")) {
        state.workspace.pod.students.splice(index, 1);
        renderPodEditor();
        scheduleRecompute();
      }
    });
    elements.exportJsonButton.addEventListener("click", function onExportJson() {
      const validation = engine.validateWorkspace(state.workspace);
      // Export a v2 plan file that carries the active strategy alongside the workspace, so
      // importing on another device reproduces the identical schedule. Bare v1 workspace JSON
      // still imports cleanly (it carries no strategy, so the current one is kept).
      elements.jsonIo.value = validation.valid ? engine.exportPlanFileJSON(validation.workspace, state.strategy) : JSON.stringify(state.workspace, null, 2);
      if (validation.valid) {
        // Import is stricter than autosave about finished blocks, so say so before the file leaves.
        const importable = engine.validateWorkspace(validation.workspace, { strictProgress: true });
        if (!importable.valid) {
          renderValidation(podDraftErrorList().concat("This export will not import again until these finished blocks match the plan.", importable.errors));
        }
      }
      elements.jsonIo.focus();
      elements.jsonIo.select();
    });
    elements.importJsonButton.addEventListener("click", function onImportJson() {
      const imported = engine.importPlanFileJSON(elements.jsonIo.value);
      if (!imported.valid) {
        renderValidation(imported.errors);
        return;
      }
      state.workspace = imported.workspace;
      // A v2 plan file carries the sender's strategy; apply it for an identical schedule. A
      // bare v1 workspace carries none, so the current strategy stays in force.
      if (imported.strategy) {
        state.strategy = imported.strategy;
      }
      stressTest = null;
      progressNote = "";
      state.presetId = typeof state.workspace.meta.presetId === "string" && presets.factories[state.workspace.meta.presetId] ? state.workspace.meta.presetId : state.presetId;
      markUserEdit();
      renderCourseEditor();
      renderPodEditor();
      recompute(false);
    });
    elements.chooseJsonFileButton.addEventListener("click", function chooseFile() {
      elements.jsonFileInput.click();
    });
    elements.jsonFileInput.addEventListener("change", function onFile() {
      const file = elements.jsonFileInput.files && elements.jsonFileInput.files[0];
      if (!file) {
        return;
      }
      const reader = new FileReader();
      reader.onload = function loaded() {
        elements.jsonIo.value = String(reader.result || "");
        elements.importJsonButton.click();
      };
      reader.readAsText(file);
      elements.jsonFileInput.value = "";
    });
    elements.downloadJsonButton.addEventListener("click", function onDownloadJson() {
      elements.exportJsonButton.click();
      downloadText("exambridge-workspace.json", elements.jsonIo.value, "application/json;charset=utf-8");
    });
    elements.downloadCsvButton.addEventListener("click", function onCsv() {
      if (activeResult) {
        downloadText("exambridge-schedule.csv", engine.exportScheduleCSV(activeResult), "text/csv;charset=utf-8");
      }
    });
    elements.downloadIcsButton.addEventListener("click", function onIcs() {
      if (activeResult) {
        const utc = Boolean(elements.utcTimesToggle && elements.utcTimesToggle.checked);
        if (utc) {
          syncUtcOffsetMinutes();
        }
        const icsOptions = { utc, studyReminders: elements.studyReminders.checked };
        if (utc) {
          // Resolve the UTC offset per event date so a plan spanning a DST transition
          // exports each block with the offset in force on that block's own date.
          icsOptions.utcOffsetForDate = function resolveUtcOffset(year, month, day, hour, minute) {
            return -(new Date(year, month - 1, day, hour, minute).getTimezoneOffset());
          };
        }
        downloadText("exambridge-study-plan.ics", engine.exportScheduleICS(activeResult, icsOptions), "text/calendar;charset=utf-8");
      }
    });
    elements.downloadMarkdownButton.addEventListener("click", function onMarkdown() {
      if (activeResult) {
        downloadText("exambridge-study-brief.md", markdownForActivePlan(), "text/markdown;charset=utf-8");
      }
    });
    elements.copyMarkdownButton.addEventListener("click", function onCopyMarkdown() {
      const markdown = markdownForActivePlan();
      if (!markdown) {
        return;
      }
      const generation = ++clipboardGeneration;
      function isCurrentCopy() {
        return generation === clipboardGeneration;
      }
      function restoreButton() {
        if (isCurrentCopy()) {
          elements.copyMarkdownButton.textContent = "Copy brief";
        }
      }
      function copied() {
        if (!isCurrentCopy()) {
          return;
        }
        elements.markdownCopyOutput.hidden = true;
        elements.markdownCopyOutput.value = "";
        elements.copyStatus.textContent = "Brief copied to the clipboard.";
        elements.copyMarkdownButton.textContent = "Brief copied";
        window.setTimeout(restoreButton, 1200);
      }
      function manualCopyFallback() {
        if (!isCurrentCopy()) {
          return;
        }
        elements.markdownCopyOutput.value = markdown;
        elements.markdownCopyOutput.hidden = false;
        elements.markdownCopyOutput.focus();
        elements.markdownCopyOutput.select();
        elements.copyStatus.textContent = "Clipboard access is blocked. The brief is selected below for manual copy.";
        elements.copyMarkdownButton.textContent = "Copy blocked";
        window.setTimeout(restoreButton, 1600);
      }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(markdown).then(copied, manualCopyFallback);
      } else {
        manualCopyFallback();
      }
    });
    elements.resetButton.addEventListener("click", function onReset() {
      if (!window.confirm("Reset the planner, local autosave, courses, and pod roster?")) {
        return;
      }
      localStorage.removeItem(STORAGE_KEY);
      state.presetId = DEFAULT_PRESET_ID;
      state.strategy = "spaced_optimal";
      state.selectedDay = 0;
      state.curveCourse = "all";
      state.workspace = defaultWorkspace();
      stressTest = null;
      stressOpen = false;
      progressNote = "";
      lastValidWorkspace = null;
      storageLocked = false;
      storageWarning = "";
      pendingUserEdit = false;
      clipboardGeneration += 1;
      elements.jsonIo.value = "";
      elements.markdownCopyOutput.value = "";
      elements.markdownCopyOutput.hidden = true;
      elements.copyStatus.textContent = "";
      elements.copyMarkdownButton.textContent = "Copy brief";
      renderCourseEditor();
      renderPodEditor();
      recompute(false);
    });
    document.getElementById("quick-export").addEventListener("click", function jumpToExport() {
      // Leave a pending plan or pod invite in the URL intact.
      const title = document.getElementById("export-title");
      title.focus({ preventScroll: true });
      title.scrollIntoView({ block: "start" });
    });
    elements.printButton.addEventListener("click", function onPrint() {
      renderPrintBrief();
      window.print();
    });
    window.addEventListener("resize", function onResize() {
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(function redraw() {
        drawTimeline();
        drawRecallCurve();
        drawPodMap();
      }, 120);
    });
  }

  initializePresetOptions();
  loadStoredState();
  applyTheme();
  attachEvents();
  renderCourseEditor();
  renderPodEditor();
  renderAvailabilityEditor();
  recompute(false);
  readInviteFromLocation();
  readPlanShareFromLocation();

  if ("serviceWorker" in navigator && window.location.protocol !== "file:") {
    window.addEventListener("load", function registerServiceWorker() {
      navigator.serviceWorker.register("./sw.js", { scope: "./" }).then(function watchWorker(registration) {
        // An installed worker may still be waiting to take control of this page.
        function showOfflineState() {
          const controller = navigator.serviceWorker.controller;
          elements.offlineState.textContent = controller && controller === registration.active ? "Ready offline." : "";
        }
        navigator.serviceWorker.addEventListener("controllerchange", showOfflineState);
        showOfflineState();
      }).catch(function showOfflineNotice() {
        elements.offlineState.textContent = "Offline mode unavailable.";
      });
    });
  }
})();

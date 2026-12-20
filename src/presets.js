/* Curated ExamBridge student presets. Zero dependencies. */
(function attachExamBridgePresets(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.ExamBridgePresets = api;
  }
})(typeof self !== "undefined" ? self : globalThis, function buildExamBridgePresets() {
  "use strict";

  function win(start, end) {
    return { start, end };
  }

  function podWin(day, start, end) {
    return { day, start, end };
  }

  function blocked(day, start, end, label) {
    return { day, start, end, label };
  }

  function topic(id, name, difficulty, stability, weight, lastReviewDay) {
    return {
      id,
      name,
      difficulty,
      stability,
      weight: weight == null ? 1 : weight,
      lastReviewDay: lastReviewDay == null ? 0 : lastReviewDay
    };
  }

  function course(id, name, examDay, weight, targetRecall, topics, examHour) {
    return {
      id,
      name,
      shortName: shortNames[id],
      examDay,
      examHour: examHour == null ? 9 : examHour,
      weight,
      targetRecall,
      topics
    };
  }

  // Short labels for exam markers on the timeline, so a narrow day column never shows a
  // clipped name such as "Exam: Calcu.".
  const shortNames = {
    ap_calc: "AP Calc",
    ap_bio: "AP Bio",
    ap_us_history: "APUSH",
    ap_lang: "AP Lang",
    ap_chem: "AP Chem",
    calc3: "Calc III",
    ochem: "O-Chem",
    data_structures: "Data Str",
    physics: "Physics",
    stats: "Stats",
    spanish: "Spanish",
    econ: "Micro",
    health: "Ex Sci",
    accounting: "Acctg",
    psych: "Psych",
    algebra: "Lin Alg",
    writing: "Writing",
    calc: "Calc",
    bio: "Bio",
    history: "Hist",
    cs: "CS",
    physics2: "Phys II",
    literature: "World Lit",
    government: "Gov"
  };

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function apFinalsCrunch() {
    const availability = [];
    const busy = [];
    for (let day = 0; day <= 10; day += 1) {
      const weekday = day % 7;
      if (weekday <= 4) {
        availability.push({ day, maxMinutes: 270, windows: [win(15.5, 22.5)] });
        busy.push(blocked(day, 8, 15.25, "School day"));
      } else {
        availability.push({ day, maxMinutes: 390, windows: [win(8, 12), win(13, 22)] });
      }
    }
    return {
      meta: {
        presetId: "ap_finals_crunch",
        name: "AP finals crunch",
        description: "High school junior balancing five AP exams across ten days.",
        startDate: "2026-04-27"
      },
      settings: {
        blockMinutes: 45,
        maxDailyStudyMinutes: 330,
        sleepGuardHours: 8,
        morningHour: 6.5,
        minSpacingMinutes: 150,
        cramWindowHours: 30,
        examHour: 9
      },
      courses: [
        course("ap_calc", "AP Calculus BC", 3, 1.25, 0.84, [
          topic("series", "Infinite series", 8, 1.4, 1.2, -1),
          topic("integrals", "Integral techniques", 7, 1.8, 1.1, -1),
          topic("parametric", "Parametric and polar", 6, 2.2, 1, 0),
          topic("applications", "Applications of derivatives", 5, 2.7, 0.9, -2)
        ]),
        course("ap_bio", "AP Biology", 4, 1.1, 0.82, [
          topic("cellular", "Cellular energetics", 7, 1.6, 1.1, -1),
          topic("genetics", "Heredity and gene expression", 8, 1.3, 1.2, 0),
          topic("ecology", "Ecology interactions", 5, 2.5, 0.9, -2),
          topic("evolution", "Natural selection", 6, 2.1, 1, -1)
        ]),
        course("ap_us_history", "AP US History", 7, 0.95, 0.8, [
          topic("periods", "Period synthesis", 7, 1.7, 1.1, -1),
          topic("dbq", "DBQ evidence and argument", 8, 1.5, 1.2, 0),
          topic("causation", "Causation and continuity", 6, 2.2, 1, -1),
          topic("sources", "Primary source analysis", 5, 2.4, 0.9, -2)
        ]),
        course("ap_lang", "AP English Language", 8, 0.85, 0.78, [
          topic("rhetoric", "Rhetorical analysis", 6, 2.1, 1.1, -1),
          topic("argument", "Argument essays", 7, 1.8, 1.1, 0),
          topic("synthesis", "Synthesis sources", 5, 2.6, 0.8, -2)
        ]),
        course("ap_chem", "AP Chemistry", 10, 1.2, 0.84, [
          topic("equilibrium", "Equilibrium systems", 9, 1.2, 1.2, 0),
          topic("acids", "Acids and bases", 8, 1.5, 1.1, -1),
          topic("thermo", "Thermodynamics", 7, 1.7, 1, -1),
          topic("kinetics", "Kinetics", 6, 2, 0.9, -2)
        ])
      ],
      availability,
      blocked: busy,
      pod: { students: [] }
    };
  }

  function stemMidterms() {
    const availability = [];
    const busy = [];
    for (let day = 0; day <= 9; day += 1) {
      const weekday = day % 7;
      if (weekday <= 4) {
        availability.push({ day, maxMinutes: 300, windows: [win(7, 9), win(14.5, 22.5)] });
        busy.push(blocked(day, 9.25, 14.25, "Lectures and lab"));
      } else {
        availability.push({ day, maxMinutes: 420, windows: [win(8.5, 12.5), win(14, 22)] });
      }
    }
    return {
      meta: {
        presetId: "stem_midterms",
        name: "STEM midterms",
        description: "College sophomore coordinating four technical midterms.",
        startDate: "2026-03-02"
      },
      settings: {
        blockMinutes: 45,
        maxDailyStudyMinutes: 360,
        sleepGuardHours: 7.75,
        morningHour: 6.75,
        minSpacingMinutes: 150,
        cramWindowHours: 32,
        examHour: 10
      },
      courses: [
        course("calc3", "Calculus III", 4, 1.2, 0.84, [
          topic("partial", "Partial derivatives", 7, 1.8, 1.1, -1),
          topic("multiple", "Multiple integrals", 8, 1.5, 1.2, 0),
          topic("vector", "Vector calculus", 8, 1.4, 1.1, -1),
          topic("optimization", "Constrained optimization", 6, 2.2, 0.9, -2)
        ]),
        course("ochem", "Organic Chemistry", 7, 1.3, 0.84, [
          topic("mechanisms", "Reaction mechanisms", 9, 1.1, 1.25, 0),
          topic("spectroscopy", "Spectroscopy", 8, 1.4, 1.1, -1),
          topic("stereochem", "Stereochemistry", 7, 1.8, 1, -1),
          topic("synthesis", "Multi-step synthesis", 9, 1.2, 1.15, 0)
        ]),
        course("data_structures", "Data Structures", 8, 1.15, 0.85, [
          topic("trees", "Balanced trees", 7, 1.9, 1, -1),
          topic("graphs", "Graph algorithms", 8, 1.5, 1.2, 0),
          topic("hashing", "Hashing and amortization", 6, 2.1, 0.9, -2),
          topic("heaps", "Heaps and priority queues", 5, 2.5, 0.8, -2)
        ]),
        course("physics", "Physics for Engineers", 9, 1.05, 0.82, [
          topic("circuits", "Circuits", 7, 1.7, 1.1, -1),
          topic("fields", "Electric fields", 8, 1.4, 1.2, 0),
          topic("magnetism", "Magnetism", 8, 1.3, 1.1, 0),
          topic("waves", "Waves and optics", 6, 2.1, 0.9, -1)
        ])
      ],
      availability,
      blocked: busy,
      pod: { students: [] }
    };
  }

  function studentAthlete() {
    const availability = [];
    const busy = [];
    for (let day = 0; day <= 8; day += 1) {
      const weekday = day % 7;
      // Lights out by 21:30 before early practice.
      availability.push({ day, maxMinutes: 180, windows: [win(6.5, 7.75), win(19, 21.5)] });
      if (weekday <= 4) {
        busy.push(blocked(day, 8, 15, "Classes"));
        busy.push(blocked(day, 15.5, 18.75, "Team practice"));
      } else {
        busy.push(blocked(day, 9, 12, "Training session"));
      }
    }
    return {
      meta: {
        presetId: "student_athlete",
        name: "Student athlete",
        description: "Daily practice blocks with a protected evening study budget.",
        startDate: "2026-05-04"
      },
      settings: {
        blockMinutes: 30,
        maxDailyStudyMinutes: 180,
        sleepGuardHours: 8.5,
        morningHour: 6.25,
        minSpacingMinutes: 120,
        cramWindowHours: 26,
        examHour: 9
      },
      courses: [
        course("stats", "Statistics", 4, 1.1, 0.82, [
          topic("inference", "Inference intervals", 7, 1.5, 1.1, 0),
          topic("regression", "Regression diagnostics", 8, 1.2, 1.2, 0),
          topic("probability", "Probability models", 6, 2.1, 0.9, -1)
        ]),
        course("spanish", "Spanish Literature", 8, 0.8, 0.78, [
          topic("poetry", "Poetry analysis", 5, 2, 1, -1),
          topic("novel", "Novel themes", 6, 1.8, 1, 0),
          topic("grammar", "Advanced grammar", 6, 1.6, 1, 0)
        ]),
        course("econ", "Microeconomics", 7, 1, 0.82, [
          topic("elasticity", "Elasticity", 6, 1.9, 1, -1),
          topic("markets", "Market structures", 8, 1.4, 1.2, 0),
          topic("game", "Game theory", 7, 1.5, 1.1, 0)
        ]),
        course("health", "Exercise Science", 9, 0.9, 0.8, [
          topic("physiology", "Exercise physiology", 6, 2.2, 1, -1),
          topic("nutrition", "Sports nutrition", 5, 2.4, 0.9, -2),
          topic("biomechanics", "Biomechanics", 7, 1.8, 1.1, 0)
        ])
      ],
      availability,
      blocked: busy,
      pod: { students: [] }
    };
  }

  function commuterPartTime() {
    const availability = [];
    const busy = [];
    for (let day = 0; day <= 8; day += 1) {
      const weekday = day % 7;
      if (weekday <= 4) {
        availability.push({ day, maxMinutes: 150, windows: [win(6.5, 7.5), win(19, 22.25)] });
        busy.push(blocked(day, 7.5, 9, "Morning commute"));
        busy.push(blocked(day, 9, 15, "Classes"));
        busy.push(blocked(day, 15.25, 18, "Part-time shift"));
        busy.push(blocked(day, 18, 19, "Evening commute"));
      } else {
        availability.push({ day, maxMinutes: 330, windows: [win(8, 12), win(14, 21.75)] });
        busy.push(blocked(day, 12.25, 13.75, "Family errands"));
      }
    }
    return {
      meta: {
        presetId: "commuter_part_time",
        name: "Commuter and part-time",
        description: "Commute and shift constraints with tight weekday study windows.",
        startDate: "2026-05-11"
      },
      settings: {
        blockMinutes: 30,
        maxDailyStudyMinutes: 150,
        sleepGuardHours: 8,
        morningHour: 6.25,
        minSpacingMinutes: 120,
        cramWindowHours: 28,
        examHour: 9.5
      },
      courses: [
        course("accounting", "Financial Accounting", 3, 1, 0.8, [
          topic("ledgers", "Ledgers and adjusting entries", 7, 1.4, 1.2, 0),
          topic("statements", "Financial statements", 6, 1.8, 1, -1),
          topic("cash", "Cash flow analysis", 7, 1.3, 1.1, 0)
        ]),
        course("psych", "Cognitive Psychology", 4, 0.9, 0.8, [
          topic("memory", "Memory systems", 6, 1.8, 1.1, -1),
          topic("attention", "Attention and perception", 5, 2.1, 1, -1),
          topic("language", "Language processing", 6, 1.7, 1, 0)
        ]),
        course("algebra", "Linear Algebra", 7, 1.2, 0.84, [
          topic("eigen", "Eigenvalues and eigenvectors", 8, 1.2, 1.2, 0),
          topic("spaces", "Vector spaces", 8, 1.3, 1.2, 0),
          topic("orthogonality", "Orthogonality", 7, 1.6, 1, -1)
        ]),
        course("writing", "Professional Writing", 9, 0.75, 0.76, [
          topic("reports", "Report structure", 4, 2.5, 0.9, -2),
          topic("editing", "Editing for clarity", 5, 2.2, 1, -1),
          topic("presentations", "Presentation design", 5, 2, 1, 0)
        ])
      ],
      availability,
      blocked: busy,
      pod: { students: [] }
    };
  }

  function studyPodFour() {
    const availability = [];
    const busy = [];
    for (let day = 0; day <= 9; day += 1) {
      const weekday = day % 7;
      // The pod agreed to stop studying by 21:15 every night so nobody trades sleep for review.
      if (weekday <= 4) {
        availability.push({ day, maxMinutes: 270, windows: [win(16, 21.25)] });
        busy.push(blocked(day, 8, 15.75, "Campus classes"));
      } else {
        availability.push({ day, maxMinutes: 390, windows: [win(9, 12.5), win(14, 21.25)] });
      }
    }
    return {
      meta: {
        presetId: "study_pod_four",
        name: "Four-person study pod",
        description: "Four classmates with complementary strengths in calculus, biology, history, and computer science.",
        startDate: "2026-05-18"
      },
      settings: {
        blockMinutes: 45,
        maxDailyStudyMinutes: 300,
        sleepGuardHours: 8,
        morningHour: 6.5,
        minSpacingMinutes: 150,
        cramWindowHours: 30,
        examHour: 9
      },
      courses: [
        course("calc", "Calculus", 4, 1.15, 0.83, [
          topic("calc_limits", "Limits and continuity", 6, 1.9, 1, -1),
          topic("calc_integrals", "Integration", 8, 1.4, 1.2, 0),
          topic("calc_series", "Series", 8, 1.3, 1.1, 0)
        ]),
        course("bio", "Biology", 7, 1.05, 0.82, [
          topic("bio_cells", "Cell structure", 5, 2.2, 0.9, -1),
          topic("bio_genetics", "Genetics", 8, 1.4, 1.2, 0),
          topic("bio_systems", "Body systems", 6, 1.8, 1, 0)
        ]),
        course("history", "History", 8, 0.85, 0.78, [
          topic("hist_sources", "Source analysis", 6, 1.8, 1, 0),
          topic("hist_eras", "Era comparison", 7, 1.5, 1.1, 0),
          topic("hist_argument", "Historical argument", 7, 1.6, 1.1, -1)
        ]),
        course("cs", "Computer Science", 10, 1.2, 0.85, [
          topic("cs_recursion", "Recursion", 7, 1.7, 1, 0),
          topic("cs_complexity", "Algorithm complexity", 8, 1.3, 1.2, 0),
          topic("cs_data", "Data structures", 8, 1.4, 1.1, -1)
        ])
      ],
      availability,
      blocked: busy,
      pod: {
        students: [
          {
            id: "maya",
            name: "Maya",
            freeWindows: [podWin(1, 16.25, 18.5), podWin(2, 17, 20), podWin(4, 16, 19), podWin(6, 10, 12)],
            confidence: { Calculus: 5, Biology: 2, History: 3, "Computer Science": 4 }
          },
          {
            id: "jonah",
            name: "Jonah",
            freeWindows: [podWin(1, 16.25, 18.5), podWin(3, 17.5, 20), podWin(4, 16, 19), podWin(6, 10, 12)],
            confidence: { Calculus: 2, Biology: 5, History: 4, "Computer Science": 2 }
          },
          {
            id: "priya",
            name: "Priya",
            freeWindows: [podWin(1, 17, 19), podWin(2, 17, 20), podWin(4, 16.25, 19), podWin(6, 10.5, 12)],
            confidence: { Calculus: 4, Biology: 3, History: 2, "Computer Science": 5 }
          },
          {
            id: "ellis",
            name: "Ellis",
            freeWindows: [podWin(1, 16.25, 18.5), podWin(2, 17.25, 20), podWin(3, 17.5, 20), podWin(6, 10, 12)],
            confidence: { Calculus: 3, Biology: 4, History: 5, "Computer Science": 2 }
          }
        ]
      }
    };
  }

  function sleepFirstRecovery() {
    const availability = [];
    const busy = [];
    for (let day = 0; day <= 7; day += 1) {
      const weekday = day % 7;
      if (weekday <= 4) {
        availability.push({ day, maxMinutes: 210, windows: [win(15.5, 23.5)] });
        busy.push(blocked(day, 8.25, 15.25, "School and activities"));
      } else {
        availability.push({ day, maxMinutes: 330, windows: [win(9, 12), win(13, 23.25)] });
      }
    }
    return {
      meta: {
        presetId: "sleep_first_recovery",
        name: "Sleep-first recovery",
        description: "A high-burnout baseline reshaped into a sleep-protected spaced plan.",
        startDate: "2026-06-01"
      },
      settings: {
        blockMinutes: 45,
        maxDailyStudyMinutes: 225,
        sleepGuardHours: 9,
        morningHour: 6.5,
        minSpacingMinutes: 180,
        cramWindowHours: 30,
        examHour: 9
      },
      courses: [
        course("physics2", "Physics II", 4, 1.2, 0.82, [
          topic("circuits", "Circuits and resistance", 8, 1.1, 1.2, 0),
          topic("magnetism", "Magnetic fields", 8, 1.2, 1.1, 0),
          topic("induction", "Induction", 7, 1.4, 1, -1)
        ]),
        course("literature", "World Literature", 7, 0.8, 0.78, [
          topic("tragedy", "Tragedy and epic", 6, 1.7, 1, 0),
          topic("modernism", "Modernism", 7, 1.5, 1.1, 0),
          topic("poetry", "Poetry close reading", 6, 1.8, 1, -1)
        ]),
        course("government", "Government", 8, 1, 0.8, [
          topic("constitution", "Constitutional principles", 7, 1.4, 1.1, 0),
          topic("courts", "Landmark court cases", 8, 1.2, 1.2, 0),
          topic("policy", "Policy making", 6, 1.8, 1, -1)
        ])
      ],
      availability,
      blocked: busy,
      pod: { students: [] }
    };
  }

  const factories = {
    ap_finals_crunch: apFinalsCrunch,
    stem_midterms: stemMidterms,
    student_athlete: studentAthlete,
    commuter_part_time: commuterPartTime,
    study_pod_four: studyPodFour,
    sleep_first_recovery: sleepFirstRecovery
  };

  function getPreset(id) {
    if (!factories[id]) {
      throw new RangeError("Unknown preset " + id);
    }
    return clone(factories[id]());
  }

  function listPresets() {
    return Object.keys(factories).map(function describe(id) {
      const workspace = factories[id]();
      return {
        id,
        name: workspace.meta.name,
        description: workspace.meta.description,
        courseCount: workspace.courses.length,
        podSize: workspace.pod.students.length
      };
    });
  }

  return {
    factories,
    getPreset,
    listPresets
  };
});

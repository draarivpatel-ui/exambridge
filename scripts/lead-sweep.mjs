#!/usr/bin/env node
/**
 * Sweep all 6 curated ExamBridge presets across 15 daily caps (90 to 300 min in
 * steps of 15 = 90 runs) and report weakest-topic lead of Spaced over Equal split.
 *
 * Run:
 *   node scripts/lead-sweep.mjs          # human-readable summary + per-preset rows
 *   node scripts/lead-sweep.mjs --json   # JSON payload for tests / reproducible graphics
 */
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const engine = require("../src/exambridge_engine.js");
const presets = require("../src/presets.js");

export const CAPS = Object.freeze(
  Array.from({ length: 15 }, (_, index) => 90 + index * 15)
);

export function runLeadSweep() {
  const rows = [];
  for (const preset of presets.listPresets()) {
    const base = presets.getPreset(preset.id);
    for (const cap of CAPS) {
      const workspace = structuredClone(base);
      workspace.settings.maxDailyStudyMinutes = cap;
      const cmp = engine.compareStrategies(workspace);
      const spaced = cmp.spaced.metrics.worstTopicRecallPercent;
      const equal = cmp.equal.metrics.worstTopicRecallPercent;
      const lead = Number((spaced - equal).toFixed(4));
      rows.push({
        presetId: preset.id,
        presetName: preset.name,
        capMinutes: cap,
        spacedWeakest: spaced,
        equalWeakest: equal,
        spacedExamRecall: cmp.spaced.metrics.examRecallPercent,
        spacedMinutes: cmp.spaced.metrics.totalMinutes,
        equalMinutes: cmp.equal.metrics.totalMinutes,
        lead
      });
    }
  }

  const leads = rows.map((row) => row.lead).sort((a, b) => a - b);
  const mid = Math.floor(leads.length / 2);
  const median =
    leads.length % 2 === 1
      ? leads[mid]
      : Number(((leads[mid - 1] + leads[mid]) / 2).toFixed(4));

  const summary = {
    presetCount: presets.listPresets().length,
    capCount: CAPS.length,
    totalRuns: rows.length,
    minLead: leads[0],
    medianLead: median,
    maxLead: leads[leads.length - 1],
    ties: rows.filter((row) => Math.abs(row.lead) < 1e-9).length,
    losses: rows.filter((row) => row.lead < -1e-9).length
  };

  return { caps: CAPS, summary, rows };
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const result = runLeadSweep();
  if (process.argv.includes("--json")) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    const { summary } = result;
    console.log(
      `ExamBridge lead sweep: ${summary.presetCount} presets x ${summary.capCount} caps = ${summary.totalRuns} runs (caps 90..300 step 15)`
    );
    console.log(
      `Weakest-topic lead (Spaced minus Equal): min=${summary.minLead.toFixed(2)} pts | median=${summary.medianLead.toFixed(2)} pts | max=${summary.maxLead.toFixed(2)} pts | ties=${summary.ties} | losses=${summary.losses}`
    );
    for (const preset of presets.listPresets()) {
      const sub = result.rows.filter((r) => r.presetId === preset.id);
      const sLeads = sub.map((r) => r.lead).sort((a, b) => a - b);
      const ties = sub.filter((r) => Math.abs(r.lead) < 1e-9).length;
      const losses = sub.filter((r) => r.lead < -1e-9).length;
      const med = sLeads[Math.floor(sLeads.length / 2)];
      console.log(
        `  ${preset.id.padEnd(22)} min=${sLeads[0].toFixed(1).padStart(4)}  med=${med.toFixed(1).padStart(4)}  max=${sLeads[sLeads.length - 1].toFixed(1).padStart(4)}  ties=${ties}  losses=${losses}`
      );
    }
  }
}

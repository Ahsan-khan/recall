// Screenshot states for design/capture.js (run from recall/):
//   node scripts/run-electron.js design/capture.js d2-flows
const RICH = "D2.project('research-agents');";
const WRITER = '5ba44da802a951ce'; // Briefhound, "Draft the report"
const SUMMARY = 'cc2084be5aae2b16'; // Briefhound, "Write the executive summary" (has a part decided when the app runs)

module.exports = [
  { name: 'home', width: 1440, height: 900, setup: RICH },
  { name: 'long-prompt', width: 1440, height: 900, setup: `${RICH} D2.open('${WRITER}'); D2.focus('.tok');` },
  {
    name: 'edit-review', width: 1440, height: 900,
    setup: `${RICH} D2.open('${WRITER}');
      D2.edit('${WRITER}', 1, 10, (v) => v.replace('Open with a one-paragraph answer to the question.', 'Open with a two-sentence answer to the question, then list the three key findings.'));
      D2.review();`,
  },
  { name: 'needs-a-look', width: 1440, height: 900, setup: `${RICH} D2.open('${SUMMARY}', 'compare');` },
  { name: 'first-scan', width: 1440, height: 900, setup: `${RICH} D2.scan(true, 18);` },
  { name: 'home-1280', width: 1280, height: 820, setup: RICH },
  { name: 'home-ultrawide', width: 2560, height: 860, setup: RICH },
];

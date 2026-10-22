// Screenshot states for direction d3 "Tracker". Run from recall/:
//   node scripts/run-electron.js design/capture.js d3-tracker
module.exports = [
  { name: 'home', width: 1440, height: 900, setup: "D3.project('research-agents');" },
  { name: 'long-prompt', width: 1440, height: 900, setup: "D3.project('research-agents'); D3.open('f3c879');" },
  {
    name: 'edit-review', width: 1440, height: 900,
    setup: "D3.project('research-agents'); D3.edit('29f570', 'three to six questions', 'three to five questions'); D3.edit('29f570', 'in an afternoon', 'in one afternoon'); D3.review();",
  },
  { name: 'needs-a-look', width: 1440, height: 900, setup: "D3.project('research-agents'); D3.open('cc2084'); D3.compare();" },
  { name: 'first-run-scan', width: 1440, height: 900, setup: "D3.project('sales-copilot'); D3.firstRun(19);" },
  { name: 'home-1280', width: 1280, height: 820, setup: "D3.project('research-agents');" },
  { name: 'home-ultrawide', width: 2560, height: 860, setup: "D3.project('research-agents');" },
];

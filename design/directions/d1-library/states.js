// Screenshot states for design/capture.js. Each setup runs in the page after load.
const RICH = "D1.project('research-agents');";
module.exports = [
  { name: 'home', width: 1440, height: 900, setup: RICH },
  { name: 'long-prompt', width: 1440, height: 900, setup: RICH + 'D1.open(D1.longest());' },
  { name: 'edit-review', width: 1440, height: 900, setup: RICH + "D1.open(D1.find('Critique the draft') || D1.longest()); D1.edit(' Be direct, and name the weakest section first.'); D1.review();" },
  { name: 'needs-a-look', width: 1440, height: 900, setup: RICH + 'D1.open(D1.mismatch()); D1.compare();' },
  { name: 'first-run', width: 1440, height: 900, setup: "D1.project('helpdesk-ai'); D1.firstRun(120, 340);" },
  { name: 'home-1280', width: 1280, height: 820, setup: RICH },
  { name: 'home-ultrawide', width: 2560, height: 860, setup: RICH },
];

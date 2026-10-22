// Screenshot states for design/capture.js. Each setup runs in the page after load.
const HOME = "D5.project('research-agents');";
const OPEN = (step) => HOME + `D5.open(D5.step(${JSON.stringify(step)}));`;
module.exports = [
  { name: 'map-nord', width: 1440, height: 900, setup: HOME + "D5.theme('nord');" },
  { name: 'map-royal', width: 1440, height: 900, setup: HOME + "D5.theme('royal');" },
  { name: 'split-nord', width: 1440, height: 900, setup: OPEN('Draft the report') + "D5.theme('nord');" },
  { name: 'edit-diff-nord', width: 1440, height: 900, setup: OPEN('Draft the report') + "D5.theme('nord'); D5.edit(' Keep every claim tied to a numbered source.'); D5.review();" },
  { name: 'compare-royal', width: 1440, height: 900, setup: "D5.project('helpdesk-ai'); D5.open(D5.look()); D5.theme('royal'); D5.compare();" },
  { name: 'map-nord-1280', width: 1280, height: 820, setup: HOME + "D5.theme('nord'); D5.hover(D5.step('Take research notes'));" },
  { name: 'split-nord-2560', width: 2560, height: 860, setup: OPEN('Revise the draft') + "D5.theme('nord');" },
];

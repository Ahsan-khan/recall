// Screenshot states for design/capture.js. Each setup runs in the page after load.
const LONG = "D4.project('research-agents'); D4.open(D4.longest());";
module.exports = [
  { name: 'long-paper', width: 1440, height: 900, setup: LONG + "D4.scheme('paper');" },
  { name: 'long-graphite', width: 1440, height: 900, setup: LONG + "D4.scheme('graphite');" },
  { name: 'long-mist', width: 1440, height: 900, setup: LONG + "D4.scheme('mist');" },
  { name: 'edit-review', width: 1440, height: 900, setup: LONG + "D4.edit(' Keep every claim tied to a source.'); D4.review();" },
  { name: 'details', width: 1440, height: 900, setup: LONG + 'D4.details();' },
  { name: 'paper-1280', width: 1280, height: 820, setup: LONG },
  { name: 'paper-2560', width: 2560, height: 860, setup: LONG },
];

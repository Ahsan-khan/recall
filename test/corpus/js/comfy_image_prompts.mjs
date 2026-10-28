// Case: image model text inputs, including short negative prompts and alternatives.
// Tests: declarative ComfyUI nodes need no imported SDK; both branches are shown separately.
// Expected: three prompt inputs, no prompt for model settings or the output filename.
const graph = {
  p: { class_type: 'CLIPTextEncode', inputs: { text: chooseKite ? 'paper kite' : 'wooden boat' } },
  n: { class_type: 'CLIPTextEncode', inputs: { text: 'blur' } },
  s: { class_type: 'KSampler', inputs: { positive: ['p', 0], negative: ['n', 0], steps: 12 } },
  out: { class_type: 'SaveImage', inputs: { images: ['s', 0], filename_prefix: 'synthetic' } },
};

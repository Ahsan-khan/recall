'use strict';

// Model input schemas, checked against ComfyUI's own node implementations. A node's
// string inputs are prompts because of where they go, regardless of text length.
const TEXT_NODES = {
  CLIPTextEncode: ['text'],
  CLIPTextEncodeSDXL: ['text_g', 'text_l'],
  CLIPTextEncodeSDXLRefiner: ['text'],
  CLIPTextEncodeFlux: ['clip_l', 't5xxl'],
};

function entries() {
  return Object.entries(TEXT_NODES).map(([name, fields]) => ({
    id: 'comfy.' + name, provider: 'comfyui', kind: 'event', label: 'Image model prompt', packages: [],
    match: { eventObject: { key: 'class_type', value: name } },
    slots: fields.map((key) => ({ arg: 'inputs.' + key, role: 'prompt', shape: 'text' })),
    modelInputs: true,
    docs: 'https://github.com/Comfy-Org/ComfyUI/blob/master/nodes.py',
  }));
}

/** A short, source-derived description, separate from the exact prompt text. */
function inputTitle(prompt, negative = false) {
  const text = prompt.parts.flatMap((p) => p.segments.map((s) => s.type === 'text' ? s.value : s.type === 'placeholder' ? `{${s.label || s.expr}}` : ''))
    .join('').replace(/\s+/g, ' ').trim();
  const clauses = text.split(/[,\n]/).map((s) => s.trim()).filter(Boolean);
  const subject = clauses.find((s) => /\b(?:close[- ]up|portrait|landscape|view|scene|picture|illustration|drawing)\b/i.test(s))
    || clauses.find((s) => !/^(?:\{[^}]+\})?(?:photo|realistic|high quality|detailed|best quality)$/i.test(s)) || clauses[0] || '';
  const label = subject.length > 70 ? subject.slice(0, 67).trimEnd() + '…' : subject;
  return (negative ? 'Avoid in image' : 'Generate image') + (label ? ': ' + label : '');
}

module.exports = { TEXT_NODES, entries, inputTitle };

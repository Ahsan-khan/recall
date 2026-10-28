# Case: short prompts entering an image model through a ComfyUI workflow.
# Tests: dictionary event nodes and both SDXL text encoder fields.
# Expected: one model input with its two text fields, no model settings or filenames.
graph = {
    "p": {"class_type": "CLIPTextEncodeSDXL", "inputs": {"text_g": "kite", "text_l": "red"}},
    "out": {"class_type": "SaveImage", "inputs": {"filename_prefix": "synthetic"}},
}

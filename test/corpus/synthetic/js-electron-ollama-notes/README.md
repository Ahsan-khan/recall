# Quillnest

A desktop notebook that keeps everything on your computer. Quillnest uses a local
[Ollama](https://ollama.com) model to summarize notes, suggest titles and tags, and answer
questions about what you have written. Nothing leaves the machine.

## Requirements

- Ollama running locally (`ollama serve`), with a model pulled: `ollama pull llama3.2`.
- Set `OLLAMA_HOST` if Ollama is not on the default address.

## Layout

- `src/main/` is the Electron main process: windows, storage, and the AI features.
- `src/main/prompts/` holds the long prompts as Markdown, so they are easy to edit.
- `src/preload.js` exposes a small `window.quill` API to the page.
- `src/renderer/` is the notebook UI. It never talks to Ollama directly.

## Development

```
npm install
npm start
```

# Pinhole Studio

A small Flask app that turns a one-line idea into a finished picture with a caption.

1. You type a subject ("a fox reading a map under a streetlamp") and pick a size and a caption tone.
2. A background worker asks Claude to check the request, renders the picture with OpenAI's image API and writes a caption.
3. The gallery shows the result.

The worker talks to both APIs over plain HTTP (`urllib` and `requests`), so the image needs no SDKs.

## Running

```
pip install -r requirements.txt
export OPENAI_API_KEY=... ANTHROPIC_API_KEY=...
flask --app studio run
flask --app studio style-preview   # renders the house-style sample
```

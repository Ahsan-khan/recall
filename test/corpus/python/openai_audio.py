# Case: openai_audio
# Tests: audio.transcriptions.create(prompt=...) and audio.speech.create(input=..., instructions=...).
# Expected: the transcription prompt is one part. For speech, instructions come first (SPEC 2:
# system/instructions first), then the input text. The audio file opened in "rb" mode is not a
# prompt, so it adds nothing.
from openai import OpenAI

client = OpenAI()

with open("meeting.mp3", "rb") as audio_file:
    transcript = client.audio.transcriptions.create(
        model="gpt-4o-transcribe",
        file=audio_file,
        prompt="The speakers discuss Kubernetes, Helm and Argo CD.",
    )

speech = client.audio.speech.create(
    model="gpt-4o-mini-tts",
    voice="coral",
    input="Your order has shipped and will arrive on Friday.",
    instructions="Speak in a cheerful, upbeat tone.",
)
speech.stream_to_file("reply.mp3")

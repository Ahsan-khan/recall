# Case: emoji_triple_quotes (adversarial)
# Tests: emoji in triple quotes: a ZWJ family, a skin-tone modifier, a flag, CJK text, a
# non-ASCII variable name, \U / \u / \x escapes next to the characters they spell, a format spec
# with an emoji fill character, and a ''' string holding """.
# Expected: values are the exact characters (escapes decoded); placeholders keep their spec.
# textSources checks the UTF-8 byte range of every text segment.
# Written by a script so the escapes stay escapes.
from anthropic import Anthropic

client = Anthropic()

SYSTEM = """You are 小助手 🤖, a bilingual helper.
Greet with 👋🏽 and sign off with 🇯🇵.
Family: 👨‍👩‍👧‍👦 — keep ZWJ sequences intact.
"""

系统提示 = '''中文回答。保留"引号"和 'apostrophes'。'''

ESCAPED = "\U0001F600 equals 😀; caf\u00e9 equals café; \x41 equals A"

QUOTES = '''She said """hello""" and left.'''


def adv_emoji_chat(name):
    return client.messages.create(
        model="claude-sonnet-4-5",
        max_tokens=400,
        system=SYSTEM + 系统提示,
        messages=[
            {"role": "user", "content": f"""Hi {name} 👋! Café ☕ at {name!s:🎉>5} — 日本語 OK."""},
            {"role": "user", "content": ESCAPED + "\n" + QUOTES},
        ],
    )

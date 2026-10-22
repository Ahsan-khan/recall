# Case: anthropic_blocks
# Tests: the text-or-blocks shape: system as a list of text blocks (one with cache_control),
# and user content as a list holding an image block and a text block.
# Expected: SPEC 3 says a list of {type: 'text', text} blocks is read block by block, and other
# block types become placeholders (label "image"). Corpus convention: the blocks are segments
# of one part (system / messages[0].content), and the image placeholder's expr is the block's
# source text exactly. The image data is not prompt text, so nothing is dynamic: complete.
import anthropic

client = anthropic.Anthropic()


def explain_clause(image_data):
    return client.messages.create(
        model="claude-sonnet-4-5",
        max_tokens=1024,
        system=[
            {"type": "text", "text": "You are a contract reviewer."},
            {"type": "text", "text": " Flag risky clauses.", "cache_control": {"type": "ephemeral"}},
        ],
        messages=[
            {
                "role": "user",
                "content": [
                    {"type": "image", "source": {"type": "base64", "media_type": "image/png", "data": image_data}},
                    {"type": "text", "text": "What does this clause mean?"},
                ],
            }
        ],
    )

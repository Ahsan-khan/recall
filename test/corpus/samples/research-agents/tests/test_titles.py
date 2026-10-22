from briefhound.features.titles import build_title_request, parse_titles, suggest_titles


def test_parse_titles_drops_numbering_quotes_and_blank_lines():
    reply = '1. Grid batteries got cheap fast\n\n2) "Storage now beats gas peakers"\n3. Why 2024 was the turning point\n'

    assert parse_titles(reply) == [
        "Grid batteries got cheap fast",
        "Storage now beats gas peakers",
        "Why 2024 was the turning point",
    ]


def test_title_request_carries_the_summary():
    assert "Prices fell." in build_title_request("Prices fell.")


def test_suggest_titles_uses_the_assigned_variant(monkeypatch):
    sent = []

    def fake_complete(system, prompt, **kwargs):
        sent.append(system)
        return "1. One\n2. Two\n3. Three\n4. Four\n5. Five"

    monkeypatch.setattr("briefhound.features.titles.complete", fake_complete)
    monkeypatch.setattr("briefhound.flags.variant_for", lambda user_id, experiment: "punchy")

    titles = suggest_titles("Lithium-ion pack prices fell 20% in 2024, and grid storage followed.", "user_7")

    assert titles == ["One", "Two", "Three", "Four", "Five"]
    assert "at most 8 words" in sent[0]

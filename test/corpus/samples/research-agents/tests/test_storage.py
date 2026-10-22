from briefhound.models import Report


def test_report_round_trip(store):
    report = Report(id="rep_test01", workspace_id="ws_1", question="How fast are grid battery costs falling?")
    store.save_report(report)

    loaded = store.get_report("rep_test01")

    assert loaded is not None
    assert loaded.question == report.question
    assert loaded.status == "queued"


def test_missing_report_is_none(store):
    assert store.get_report("rep_missing") is None


def test_workspace_setting_falls_back_to_the_default(store):
    assert store.workspace_setting("ws_1", "summary_preferences", default="None.") == "None."

    store.set_workspace_setting("ws_1", "summary_preferences", "Use British spelling.")

    assert store.workspace_setting("ws_1", "summary_preferences") == "Use British spelling."

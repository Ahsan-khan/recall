# Case: dspy_unsupported
# Tests: a DSPy program (signature docstring, field descriptions, Predict).
# Expected: SPEC 3: DSPy is recognised but not supported in v0.1, so the file gets one
# "unsupported" issue and no call sites. Corpus convention: the issue's line is the line of the
# "import dspy" statement.
import dspy

lm = dspy.LM("openai/gpt-4o-mini")
dspy.configure(lm=lm)


class ClassifyUrgency(dspy.Signature):
    """Classify the support ticket's urgency."""

    ticket: str = dspy.InputField()
    urgency: str = dspy.OutputField(desc="low, medium or high")


classify = dspy.Predict(ClassifyUrgency)

"""Operator commands: python -m desk.cli self-test"""
import sys

from desk.llm import classify_ticket


def self_test() -> int:
    """Checks that the Azure deployment answers and still sorts an obvious ticket correctly."""
    category = classify_ticket(
        "Dishwasher leaking",
        "There is water on the kitchen floor after every cycle. It is a DW-450, about two years old.",
    )
    print(f"classify_ticket -> {category}")
    return 0 if category == "repair" else 1


def main(argv: list[str]) -> int:
    if argv[1:] == ["self-test"]:
        return self_test()
    print("usage: python -m desk.cli self-test")
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))

"""arrange_options: where a generated question's correct answer goes."""

import random

from app.services.ai.base import RephrasedQuestion, arrange_options


def _question(number: int) -> RephrasedQuestion:
    return RephrasedQuestion(
        question_text=f"Question {number}?",
        correct_answer=f"Right {number}",
        distractors=[f"Wrong {number}a", f"Wrong {number}b", f"Wrong {number}c"],
    )


def test_options_hold_the_answers_with_the_index_on_the_correct_one():
    questions = [_question(number) for number in range(5)]
    for question, (options, index) in zip(
        questions, arrange_options(questions, rng=random.Random(1)), strict=True
    ):
        assert options[index] == question.correct_answer
        assert sorted(options) == sorted(question.answers)


def test_correct_answers_spread_evenly_over_all_positions():
    # Models tend to put every correct answer first; students learn that.
    questions = [_question(number) for number in range(8)]
    positions = [index for _, index in arrange_options(questions)]
    assert sorted(positions) == [0, 0, 1, 1, 2, 2, 3, 3]


def test_avoid_index_keeps_the_answer_off_one_position():
    # A rephrasing moves the answer away from the original's position.
    questions = [_question(number) for number in range(6)]
    positions = [index for _, index in arrange_options(questions, avoid_index=2)]
    assert sorted(positions) == [0, 0, 1, 1, 3, 3]


def test_distractors_come_in_random_order():
    question = _question(1)
    orders = {
        tuple(options)
        for options, _ in (
            arrange_options([question], rng=random.Random(seed))[0]
            for seed in range(30)
        )
    }
    assert len(orders) > 4

import { describe, expect, it } from "vitest";

import { block, question } from "@/lib/quiz/test-fixtures";
import {
  emptyLectureSession,
  type AnswerRecord,
  type LectureSession,
} from "@/lib/session-store";

import { ankiBack, ankiFront, ankiTag, buildAnkiTsv, escapeHtml } from "./anki";
import { collectAskedQuestions } from "./asked-questions";
import { buildCsv, CSV_COLUMNS, csvField, neutralizeFormula } from "./csv";
import { exportFileName, fileSlug } from "./download";

const recording = { courseSlug: "WiSe24ItP", tumStreamId: 54307 };

function answer(
  questionId: string,
  blockId: string,
  result: "correct" | "wrong" | "skipped",
  answeredAt = Date.UTC(2026, 10, 28, 12, 0, 0),
  selectedOptionIndex: number | null = result === "correct" ? 0 : 2,
): AnswerRecord {
  return {
    questionId,
    blockId,
    selectedOptionIndex: result === "skipped" ? null : selectedOptionIndex,
    isCorrect: result === "correct",
    skipped: result === "skipped",
    rewatchedBeforeAnswer: false,
    answeredAt,
  };
}

function sessionWith(
  blocks: LectureSession["blocks"],
  answers: AnswerRecord[],
): LectureSession {
  const session = emptyLectureSession(recording.tumStreamId);
  session.blocks = blocks;
  session.answers = Object.fromEntries(answers.map((a) => [a.questionId, a]));
  return session;
}

const questions = [
  question("q1", 700, { question_text: "What is 1?" }),
  question("q2", 900, { question_text: "What is 2?" }),
  question("q3", 2000, { question_text: "What is 3?" }),
  question("q4", 2100, { question_text: "What is 4?" }),
];

describe("collectAskedQuestions", () => {
  const session = sessionWith(
    [
      block("slot-2", 2200, ["q3", "q4"]),
      block("slot-1", 1000, ["q1", "q2"]),
      block("slot-9", 3000, ["q-never-answered"], "in_progress"),
    ],
    [
      answer("q1", "slot-1", "correct"),
      answer("q2", "slot-1", "wrong"),
      answer("q3", "slot-2", "skipped"),
      answer("q4", "slot-2", "correct"),
    ],
  );

  it("lists answers block by block in the order the blocks were asked", () => {
    const { items, unavailable } = collectAskedQuestions({
      session,
      questions,
      recording,
      startOffsetSec: 100,
    });
    expect(items.map((item) => item.question.id)).toEqual([
      "q3",
      "q4",
      "q1",
      "q2",
    ]);
    expect(items.map((item) => item.quizNumber)).toEqual([1, 1, 2, 2]);
    expect(items.map((item) => item.result)).toEqual([
      "skipped",
      "correct",
      "correct",
      "wrong",
    ]);
    expect(unavailable).toBe(0);
  });

  it("converts recording seconds to player seconds for links", () => {
    const { items } = collectAskedQuestions({
      session,
      questions,
      recording,
      startOffsetSec: 100,
    });
    const q1 = items.find((item) => item.question.id === "q1");
    expect(q1?.answerPlayerSec).toBe(600);
    expect(q1?.quizPlayerSec).toBe(900);
    expect(q1?.rewatchUrl).toBe(
      "https://live.rbg.tum.de/w/WiSe24ItP/54307?t=600",
    );
  });

  it("keeps only wrong and skipped questions with the mistakes filter", () => {
    const { items } = collectAskedQuestions({
      session,
      questions,
      recording,
      startOffsetSec: 0,
      filter: "mistakes",
    });
    expect(items.map((item) => item.question.id)).toEqual(["q3", "q2"]);
  });

  it("counts answers to questions the lecture no longer has", () => {
    const { items, unavailable } = collectAskedQuestions({
      session,
      questions: questions.filter((q) => q.id !== "q4"),
      recording,
      startOffsetSec: 0,
    });
    expect(items).toHaveLength(3);
    expect(unavailable).toBe(1);
  });

  it("appends answers without a stored block, oldest first", () => {
    const orphanSession = sessionWith(
      [block("slot-1", 1000, ["q1"])],
      [
        answer("q1", "slot-1", "correct"),
        answer("q4", "gone", "wrong", 20),
        answer("q3", "gone", "wrong", 10),
      ],
    );
    const { items } = collectAskedQuestions({
      session: orphanSession,
      questions,
      recording,
      startOffsetSec: 0,
    });
    expect(items.map((item) => [item.question.id, item.quizNumber])).toEqual([
      ["q1", 1],
      ["q3", 2],
      ["q4", 2],
    ]);
  });

  it("attaches the latest retry", () => {
    const withRetry = sessionWith(
      [block("slot-1", 1000, ["q2"])],
      [answer("q2", "slot-1", "wrong")],
    );
    withRetry.retries.q2 = {
      questionId: "q2",
      rephraseId: "r1",
      selectedOptionIndex: 1,
      isCorrect: true,
      answeredAt: 5,
    };
    const { items } = collectAskedQuestions({
      session: withRetry,
      questions,
      recording,
      startOffsetSec: 0,
    });
    expect(items[0]?.retry?.isCorrect).toBe(true);
  });
});

describe("CSV", () => {
  it("quotes fields with commas, quotes and line breaks (RFC 4180)", () => {
    expect(csvField("plain")).toBe("plain");
    expect(csvField("a,b")).toBe('"a,b"');
    expect(csvField('say "hi"')).toBe('"say ""hi"""');
    expect(csvField("line\nbreak")).toBe('"line\nbreak"');
    expect(csvField("cr\rlf")).toBe('"cr\rlf"');
    expect(csvField(null)).toBe("");
    expect(csvField(42)).toBe("42");
    expect(csvField("Größe ∑")).toBe("Größe ∑");
  });

  it("neutralizes formulas but keeps plain numbers", () => {
    expect(neutralizeFormula("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(neutralizeFormula("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(neutralizeFormula("+cmd")).toBe("'+cmd");
    expect(neutralizeFormula("-1")).toBe("-1");
    expect(neutralizeFormula("-0.5")).toBe("-0.5");
    expect(neutralizeFormula("+2,5")).toBe("+2,5");
    expect(neutralizeFormula("-x + y")).toBe("'-x + y");
    expect(csvField("=1,2")).toBe('"\'=1,2"');
  });

  it("builds a BOM, a header with every column and CRLF rows", () => {
    const session = sessionWith(
      [block("slot-1", 1000, ["q1", "q2"])],
      [answer("q1", "slot-1", "correct"), answer("q2", "slot-1", "skipped")],
    );
    const tricky = [
      question("q1", 700, {
        question_text: 'Which "loss", exactly?',
        options: ["MSE", "Cross-entropy, softmax", "Hinge", "=1+1"],
        explanation: "Line one\nline two",
        topic_tag: "Losses",
      }),
      question("q2", 900, { source: "lecturer" }),
    ];
    const { items } = collectAskedQuestions({
      session,
      questions: tricky,
      recording,
      startOffsetSec: 0,
    });
    const csv = buildCsv(items);
    expect(csv.startsWith("\uFEFFQuiz,Quiz paused at,Question,")).toBe(true);
    expect(csv.endsWith("\r\n")).toBe(true);
    const lines = csv.slice(1).split("\r\n");
    expect(lines[0]?.split(",")).toHaveLength(CSV_COLUMNS.length);
    expect(lines).toHaveLength(4); // header, two rows, trailing empty
    expect(lines[1]).toBe(
      [
        "1",
        "16:40",
        '"Which ""loss"", exactly?"',
        "MSE",
        '"Cross-entropy, softmax"',
        "Hinge",
        "'=1+1",
        "A",
        "MSE",
        "A",
        "MSE",
        "correct",
        "no",
        "",
        "",
        '"Line one\nline two"',
        "Losses",
        "AI-generated",
        "11:40",
        "700",
        "https://live.rbg.tum.de/w/WiSe24ItP/54307?t=700",
        "2026-11-28T12:00:00.000Z",
      ].join(","),
    );
    expect(lines[2]).toContain(",skipped,");
    expect(lines[2]).toContain(",Verified by lecturer,");
    // A skipped question has no chosen option.
    expect(lines[2]?.split(",").slice(9, 11)).toEqual(["", ""]);
  });

  it("is only the header for an empty selection", () => {
    expect(buildCsv([])).toBe(`\uFEFF${CSV_COLUMNS.join(",")}\r\n`);
  });
});

describe("Anki TSV", () => {
  const session = sessionWith(
    [block("slot-1", 1000, ["q1"])],
    [answer("q1", "slot-1", "wrong")],
  );
  const html = [
    question("q1", 754, {
      question_text: "Is <b>x</b> & y\ttrue?",
      options: ["a < b", 'say "yes"', "it's", "line\nbreak"],
      correct_option_index: 1,
      explanation: "Because <script>alert(1)</script>",
      topic_tag: "Bit ops & logic",
    }),
  ];
  const { items } = collectAskedQuestions({
    session,
    questions: html,
    recording,
    startOffsetSec: 54,
  });
  const item = items[0]!;

  it("escapes HTML", () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe(
      "&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;",
    );
  });

  it("puts the question and the choices on the front", () => {
    expect(ankiFront(item)).toBe(
      "Is &lt;b&gt;x&lt;/b&gt; &amp; y true?<br><br>" +
        "A) a &lt; b<br>B) say &quot;yes&quot;<br>C) it&#39;s<br>D) line<br>break",
    );
  });

  it("puts the answer, the explanation and a timestamped link on the back", () => {
    expect(ankiBack(item)).toBe(
      "<b>B) say &quot;yes&quot;</b><br><br>" +
        "Because &lt;script&gt;alert(1)&lt;/script&gt;<br><br>" +
        '<a href="https://live.rbg.tum.de/w/WiSe24ItP/54307?t=700">Rewatch on TUM Live at 11:40</a>',
    );
  });

  it("writes Anki's header lines and one tab-separated note per line", () => {
    const tsv = buildAnkiTsv(items, {
      courseSlug: "WiSe24ItP",
      lectureTitle: "W06U04:\tError handling",
    });
    const lines = tsv.split("\n");
    expect(lines.slice(0, 5)).toEqual([
      "#separator:tab",
      "#html:true",
      "#columns:Front\tBack\tTags",
      "#tags column:3",
      "#deck:TUM Live::W06U04: Error handling",
    ]);
    const note = lines[5]?.split("\t");
    expect(note).toHaveLength(3);
    expect(note?.[2]).toBe("TUM_Live WiSe24ItP Bit_ops_&_logic");
    expect(lines[6]).toBe("");
    expect(lines).toHaveLength(7);
  });

  it("makes tags without spaces", () => {
    expect(ankiTag("  Checked  exceptions\n")).toBe("Checked_exceptions");
  });
});

describe("file names", () => {
  it("folds umlauts and punctuation", () => {
    expect(fileSlug("Übung 3: Größen & Maße")).toBe("ubung-3-grossen-masse");
  });

  it("names the file after the lecture, the stream and the filter", () => {
    expect(
      exportFileName({
        lectureTitle: "W06U04 – Error handling",
        courseSlug: "WiSe24ItP",
        tumStreamId: 54307,
        kind: "anki",
        filter: "mistakes",
      }),
    ).toBe("w06u04-error-handling-54307-anki-mistakes.tsv");
    expect(
      exportFileName({
        lectureTitle: null,
        courseSlug: "WiSe24ItP",
        tumStreamId: 1,
        kind: "csv",
        filter: "all",
      }),
    ).toBe("wise24itp-1-questions.csv");
  });
});

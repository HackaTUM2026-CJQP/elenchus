# User experience

How a student uses the extension, from installing it to reviewing their results. Every step works with zero setup: the defaults give a great active-recall experience, and settings are there for students who want to customize them.

## Principles

- **Zero setup.** After installing, the next TUM Live recording just works. No account, no sign-in, no required configuration.
- **Pause at natural moments.** A quiz never cuts off a sentence or interrupts the middle of a derivation. Our AI combines transcript structure with TUM Live's speech pauses (`silences`) to pause only after a sentence and explanation conclude.
- **The student stays in control.** A quiz can always be skipped, and the video never resumes on its own while the student is reading.
- **Feedback teaches, not just grades.** Every answer comes with a clear explanation and a direct jump back to the exact moment in the lecture that covers it.
- **Private by default (GDPR / DSGVO compliant).** Personal progress and answer history stay strictly in the browser (`storage.local`). To process a lecture, the extension passes TUM Live's temporary video link (valid for 7 hours; it contains the student's TUM Live user ID so TUM Live can check access) to our backend, which uses it only in memory to download that lecture's audio and slides and never stores or logs it. "Explain what just happened" sends the current video frame, the paused position and the student's follow-up questions to the backend, which answers without storing them. Cookies, passwords and answer history never leave the device. On first attempts, only the picked option (or a skip) and whether the student rewatched first are shared anonymously to help lecturers see difficult topics. A student can also rate a question with thumbs up or down, with an optional reason and short note; that goes to the lecturer anonymously too, and the note says not to include names. Both stop with the opt-out switch in the popup, which also hides the thumbs.

## The flow

### 1. Install

1. The student installs the extension in Chrome/Chromium or Firefox.
2. A clean one-page welcome tab explains the extension in three sentences, shows the default settings, and reminds the student to pin the extension to the toolbar.

### 2. Open a recording

1. The student opens any lecture recording on `live.rbg.tum.de/w/<course>/<streamId>`.
2. If this recording has never been processed before, the backend trims pre-lecture dead air and processes the first ~25 minutes first in the background while the student starts watching right away, so the first quiz is ready before Minute 20.

### 3. Adjust settings (optional)

Clicking the extension icon opens the toolbar popup:

| Setting | Options | Default |
| --- | --- | --- |
| Quizzes on this lecture | On / Off | On |
| How often | **Every N minutes** (10, 15, **20**, 30) or **N times per lecture** (2–6) | Every 20 min |
| Questions per quiz | 1–5 | 3 |
| Share anonymous stats | On / Off | On |

- Settings apply right away without reloading the page.
- Intervals are targets: each quiz snaps to the next natural topic/speech pause so sentences and explanations are never cut off.
- Preferences are remembered across all lectures; the On/Off switch can also be toggled for just the current lecture.
- The popup also shows the live accuracy score on the current lecture (e.g. **78% correct**) and an **Open Lecture Summary** button.
- Once the student has taken a quiz on the lecture, the popup offers **Start quizzes over**: after a confirmation it deletes the lecture's answers from the browser, so every quiz pauses the video again.

### 4. Watch (and optional "Explain what just happened" on manual pause)

- While the video plays, **nothing overlays the video**—zero visual clutter.
- The player's progress bar shows where the quizzes are and how they went: a short stretch of the bar, **blue** where a quiz will still pause the video, **green** for a quiz done without mistakes, **orange** for one with a wrong answer and faint for one that was only skipped (skips don't count as mistakes). The marks take no clicks, so seeking works as before.
- If the student **manually pauses** the video (outside of a quiz), a subtle **✨ Explain what just happened** button appears in the bottom corner of the player without covering the slide. Clicking it opens a compact side/corner panel with an AI explanation of the last ~2–3 minutes + current slide and a follow-up chat input. Pressing play automatically closes the panel.

### 5. A quiz appears

1. At the natural break slot near the ~20-minute mark, the video pauses smoothly and a centered quiz overlay opens inside the Video.js player container (working identically in normal view and **Fullscreen** mode).
2. The header shows progress (**Question 1 of 3**), the current lecture score (e.g. **80%**), and a source badge (**✓ Verified by Lecturer** or **✦ AI-generated**).

### 6. Answer a question (or rewatch first)

1. **Before answering:** If the student feels unsure, clicking **Unsure? Rewatch this part** jumps the player back to the exact timestamp where the professor explained the concept and displays a floating **↩ Back to Quiz (MM:SS)** button. Returning to the quiz shuffles the answer choices so option positions cannot be memorized.
2. **Picking an answer** gives instant feedback:
   - **Correct:** the chosen option turns green with a concise explanation.
   - **Wrong:** the chosen option turns red, the correct one turns green, the explanation clarifies why, and the backend immediately pre-generates a freshly phrased variant of this question in the background for end-of-lecture review.
   - **Rewatch this part** jumps back to the explanation timestamp with the floating **↩ Back to Quiz (MM:SS)** button waiting to bring the student right back.
3. **Next question** (or **Enter**) advances through the block.
4. **Skip quiz** (or **Esc**) is always available. Skipped questions count as skipped, not wrong.

### 7. Finish a quiz

1. A compact block summary shows **2 of 3 correct** with one status dot per question.
2. **Continue watching** (or **Enter**) closes the overlay and resumes the video right where it paused.

### 8. End of the lecture

When the recording finishes (or anytime via **Open Lecture Summary** in the popup), an overview card displays:

- **Total score** (e.g. **7 of 9 correct · 78%**) and a breakdown per quiz block with timestamps.
- **Review answers:** read-only walkthrough of every asked question, the student's choice, the correct answer, explanation, and rewatch link.
- **Retry mistakes:** re-tests questions the student got wrong or skipped. Wrongly answered questions are **rephrased by the LLM** (testing the exact same concept with fresh wording and distractors so the student cannot rely on photographic memory; skipped questions shuffle options).
- **Practice weak areas:** generates 3 brand-new questions from the transcript and slides of the topics the student struggled with.
- **Rewatch at MM:SS** (in Review answers, Retry mistakes and Practice weak areas) plays the lecture from the explanation while the summary waits behind a floating **↩ Back to Retry mistakes** (or **Practice weak areas**, **Review answers**) button. It brings the student back to the same question, and the round keeps its answers so far; the **×** next to it closes the summary instead. At the end of the recording the summary comes back by itself. Quizzes already taken don't pause the video meanwhile; one not taken yet still does, and then takes over from the summary.
- **Export:** two 1-click download options (filterable by *All asked questions* vs. *Mistakes & skipped only*):
  - **Export Anki Deck (.tsv)** (Front: question + choices; Back: answer + explanation + clickable timestamped TUM Live link)
  - **Export Table (.csv)** (all columns separated)
- **Start quizzes over** (at the bottom, after a confirmation): deletes the lecture's answers, retries and rephrased questions from the browser so every quiz pauses the video again, then offers **Watch from the start**. Question feedback (thumbs) stays, and the lecturer's anonymous stats keep only the first answer, so answering again doesn't count twice. It isn't offered while the course's lecturer hasn't enabled quizzes, since no quiz would come back.
- **Close** returns to the page.

## Edge cases

| Situation | What happens |
| --- | --- |
| The student scrubs forward past a quiz point | No surprise pause. |
| The student scrubs back across a finished quiz | It is not asked again, unless the student chose **Start quizzes over**. |
| The student leaves the tab and returns later | Progress is persisted in the browser; finished quizzes stay finished. |
| The lecture is very short | Fewer quizzes, never more than one per 10 minutes of lecture content. |
| Playback speed above 1× (e.g. 1.5×, 2×) | Works identically; quiz points are tied to video time, not wall-clock time. |
| Fullscreen playback | All overlays, rewatch pills, and pause-explain panels render inside `.video-js` and remain visible and interactive in fullscreen. |
| Lecture in German vs. English | UI labels stay in English; generated questions and explanations automatically match the lecture's spoken language (`de` or `en`). |
| No quizzes can be generated for a lecture | Status in the popup notes it once; the extension stays out of the way. |
| Pressing Esc inside a quiz | Same as **Skip quiz**. |

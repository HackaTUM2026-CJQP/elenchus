# User experience

How a student uses the extension, from installing it to reviewing their results. Every step should work with zero setup: the defaults give a good experience, and settings are there for students who want to change them.

## Principles

- **Zero setup.** After installing, the next TUM Live recording just works. No account, no sign-in, no required configuration.
- **Pause at natural moments.** A quiz never cuts off a sentence. It waits for the next pause in speech near the planned time (TUM Live's silence spans).
- **The student stays in control.** A quiz can always be postponed or skipped, and the video never resumes on its own while the student is reading.
- **Feedback teaches, not just grades.** Every answer comes with a one-line explanation and a link back to the moment in the lecture that covers it.
- **Private by default.** Answers stay in the browser. Nothing tied to the student's TUM identity leaves the device.

## The flow

### 1. Install

1. The student installs the extension from the Chrome Web Store or Firefox Add-ons.
2. A one-page welcome tab explains it in three sentences, shows the defaults, and asks the student to pin the extension to the toolbar.

### 2. Open a recording

1. The student opens a recording on live.rbg.tum.de.


### 3. Adjust settings (optional)

Clicking the extension icon opens the popup:

| Setting | Options | Default |
| --- | --- | --- |
| Quizzes on this lecture | On / Off | On |
| How often | **Every N minutes** (10, 15, **20**, 30) or **N times per lecture** (2–6) | Every 20 min |
| Questions per quiz | 1–5 | 3 |

- Settings apply right away; 
- The times are targets. Each quiz moves to the nearest pause in speech, so the student sees "about every 20 minutes", not an exact time.
- The settings are remembered for all lectures. The on/off switch can also be set for just this lecture.

### 4. Watch

The student watches as usual. Nothing appears on screen until a quiz is due.

### 6. Answer a question

1. The student picks an answer by clicking the choices.
2. Instant feedback:
   - **Correct:** the answer turns green, with a one-line explanation.
   - **Wrong:** the chosen answer turns red, the correct one turns green, and the explanation says why. 
   - **"Rewatch this part"** link jumps back to where the lecture covers it; the quiz is waiting when the student comes back.
3. **Next question** (or **Enter**) moves on. Steps 1–3 repeat until the quiz is done.
4. **Skip quiz** is always available. Skipped questions count as skipped, not as wrong.

### 7. Finish a quiz

1. A short summary: **"2 of 3 correct"**, with one dot per question.
2. **Continue watching** (or **Enter**) closes the card and the video resumes where it paused.

### 8. End of the lecture

When the recording ends, an overview card shows:

- The total score, for example **"7 of 9 correct"**, and a breakdown per quiz with its timestamp.
- **Review answers:** goes through every question with the student's answer, the correct answer and the explanation. Read-only.
- **Retry mistakes:** asks only the questions the student got wrong or skipped, with the answer options shuffled. Every wrong answer gets the same feedback as in step 6, including "Rewatch this part".
- **Close** returns to the page.

The overview can also be opened from the popup at any time, so a student who stops halfway still sees their results so far.

## Edge cases

| Situation | What happens |
| --- | --- |
| The student jumps past a quiz point | No surprise pause
| The student jumps back and passes a finished quiz again | It isn't asked again. |
| The student leaves and comes back later | Progress is saved in the browser; finished quizzes stay finished. |
| The lecture is very short | Fewer quizzes, never more than one per 10 minutes. |
| Playback speed above 1× | Works the same; quiz points are tied to the video time, not the clock. |
| No quizzes can be generated for this lecture | The badge says so once; the extension stays out of the way. |
| The student closes the card with Esc | Same as **Skip quiz**. |


import { ExternalLink, Pin, Puzzle } from "lucide-react";

import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

import {
  DEFAULT_SETTINGS,
  describeFrequency,
  frequencyOf,
} from "@/lib/settings";
import { TUM_LIVE_ORIGIN } from "@/lib/tum-live";

const DEFAULT_ROWS: { setting: string; value: string }[] = [
  {
    setting: "Quizzes",
    value: DEFAULT_SETTINGS.quizzesEnabled ? "On for every lecture" : "Off",
  },
  {
    setting: "How often",
    value: describeFrequency(frequencyOf(DEFAULT_SETTINGS)),
  },
  {
    setting: "Questions per quiz",
    value: String(DEFAULT_SETTINGS.questionsPerQuiz),
  },
  {
    setting: "Share anonymous stats",
    value: DEFAULT_SETTINGS.shareAnonymousStats ? "On" : "Off",
  },
];

const PIN_STEPS = import.meta.env.FIREFOX
  ? "Click the puzzle-piece Extensions button in the toolbar, open the gear menu next to TUM Live Active Recall and choose “Pin to Toolbar”."
  : "Click the puzzle-piece Extensions button in the toolbar, then the pin next to TUM Live Active Recall.";

export default function App() {
  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col gap-6 px-4 py-12 sm:px-6">
      <header className="flex items-center gap-3">
        <img src="/icon/48.png" alt="" className="size-10" />
        <div>
          <p className="text-sm text-muted-foreground">Welcome to</p>
          <h1 className="text-2xl font-semibold tracking-tight">
            TUM Live Active Recall
          </h1>
        </div>
      </header>

      <section className="flex flex-col gap-3 text-base leading-relaxed">
        <p>
          When you watch a lecture recording on TUM Live, this extension pauses
          at a natural break about every 20 minutes and asks you a few quick
          questions on what you just heard and saw.
        </p>
        <p>
          Every answer comes with a short explanation and a jump back to the
          moment in the lecture that covers it, and you can always skip.
        </p>
        <p>
          There is nothing to set up, and your answers and progress stay in this
          browser.
        </p>
      </section>

      <Card>
        <CardHeader>
          <CardTitle>Default settings</CardTitle>
          <CardDescription>
            Change them anytime from the extension&apos;s toolbar icon; they
            apply right away.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <dl className="divide-y divide-border">
            {DEFAULT_ROWS.map((row) => (
              <div
                key={row.setting}
                className="flex items-center justify-between gap-4 py-2"
              >
                <dt className="text-muted-foreground">{row.setting}</dt>
                <dd className="font-medium">{row.value}</dd>
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Pin className="size-4" />
            Pin the extension to your toolbar
          </CardTitle>
          <CardDescription className="flex items-start gap-2">
            <Puzzle className="mt-0.5 size-4 shrink-0" />
            <span>
              {PIN_STEPS} Its popup shows your score on the current lecture,
              opens your lecture summary and holds all settings.
            </span>
          </CardDescription>
        </CardHeader>
      </Card>

      <a
        href={`${TUM_LIVE_ORIGIN}/`}
        className={buttonVariants({ size: "lg", className: "self-start" })}
      >
        <ExternalLink data-icon="inline-start" />
        Open TUM Live
      </a>
    </main>
  );
}

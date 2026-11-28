import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";

import {
  INTERVAL_MINUTE_OPTIONS,
  QUESTIONS_PER_QUIZ_OPTIONS,
  TIMES_PER_LECTURE_OPTIONS,
  updateSettings,
  type FrequencyMode,
  type Settings,
  type SettingsPatch,
} from "@/lib/settings";

import { Field, OptionGroup, SwitchRow } from "./controls";

const FREQUENCY_MODES: readonly FrequencyMode[] = ["interval", "count"];

function save(patch: SettingsPatch) {
  updateSettings(patch).catch((error: unknown) =>
    console.error("Could not save the settings:", error),
  );
}

export function SettingsCard({ settings }: { settings: Settings }) {
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>Quiz settings</CardTitle>
        <CardDescription>
          Apply right away, on every lecture. Each quiz waits for the next
          natural pause.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <SwitchRow
          label="Quizzes on all lectures"
          description="Your default; switch single lectures above."
          checked={settings.quizzesEnabled}
          onCheckedChange={(quizzesEnabled) => save({ quizzesEnabled })}
        />
        <Separator />
        <Field label="How often">
          <OptionGroup
            label="Quiz frequency mode"
            options={FREQUENCY_MODES}
            value={settings.frequencyMode}
            onChange={(frequencyMode) => save({ frequencyMode })}
            format={(mode) =>
              mode === "interval" ? "Every N minutes" : "N times per lecture"
            }
          />
          {settings.frequencyMode === "interval" ? (
            <OptionGroup
              label="Minutes between quizzes"
              options={INTERVAL_MINUTE_OPTIONS}
              value={settings.intervalMinutes}
              onChange={(intervalMinutes) => save({ intervalMinutes })}
              format={(minutes) => `${minutes} min`}
            />
          ) : (
            <OptionGroup
              label="Quizzes per lecture"
              options={TIMES_PER_LECTURE_OPTIONS}
              value={settings.timesPerLecture}
              onChange={(timesPerLecture) => save({ timesPerLecture })}
              format={(times) => `${times}×`}
            />
          )}
        </Field>
        <Field label="Questions per quiz">
          <OptionGroup
            label="Questions per quiz"
            options={QUESTIONS_PER_QUIZ_OPTIONS}
            value={settings.questionsPerQuiz}
            onChange={(questionsPerQuiz) => save({ questionsPerQuiz })}
          />
        </Field>
        <Separator />
        <SwitchRow
          label="Share anonymous stats"
          description="On your first try, the option you picked (or a skip) and whether you rewatched first are counted, so lecturers see hard topics. Thumbs up or down on a question, with an optional reason and note, also go to the lecturer. It's never linked to you."
          checked={settings.shareAnonymousStats}
          onCheckedChange={(shareAnonymousStats) =>
            save({ shareAnonymousStats })
          }
        />
      </CardContent>
    </Card>
  );
}

/**
 * The summary's two 1-click exports, "Export Anki deck (.tsv)" and "Export
 * table (.csv)", each for all asked questions or only the mistakes and
 * skipped ones. The files are built in the page and saved through a Blob
 * download; nothing is sent anywhere.
 */
import { useId, useState } from "react";

import { Download, Table } from "lucide-react";

import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

import { ANKI_MIME_TYPE, buildAnkiTsv } from "@/lib/export/anki";
import {
  isMistake,
  type AskedQuestion,
  type ExportFilter,
} from "@/lib/export/asked-questions";
import { buildCsv, CSV_MIME_TYPE } from "@/lib/export/csv";
import {
  downloadTextFile,
  exportFileName,
  type ExportKind,
} from "@/lib/export/download";
import { pluralize } from "@/lib/format";

const FILTERS: { value: ExportFilter; label: string }[] = [
  { value: "all", label: "All asked" },
  { value: "mistakes", label: "Mistakes and skipped" },
];

export function ExportPanel({
  items,
  courseSlug,
  tumStreamId,
  lectureTitle,
  container,
}: {
  /** Every asked question (the filter applies here). */
  items: readonly AskedQuestion[];
  courseSlug: string;
  tumStreamId: number;
  lectureTitle: string | null;
  /** Where the temporary download link goes (inside the shadow root). */
  container: () => HTMLElement | null;
}) {
  const [filter, setFilter] = useState<ExportFilter>("all");
  const [saved, setSaved] = useState<string | null>(null);
  const labelId = useId();
  const selected =
    filter === "mistakes"
      ? items.filter((item) => isMistake(item.result))
      : items;

  function save(kind: ExportKind) {
    const target = container();
    if (!target || selected.length === 0) {
      return;
    }
    const fileName = exportFileName({
      lectureTitle,
      courseSlug,
      tumStreamId,
      kind,
      filter,
    });
    downloadTextFile({
      fileName,
      container: target,
      ...(kind === "anki"
        ? {
            content: buildAnkiTsv(selected, {
              courseSlug,
              lectureTitle: lectureTitle ?? `Lecture ${tumStreamId}`,
            }),
            mimeType: ANKI_MIME_TYPE,
          }
        : { content: buildCsv(selected), mimeType: CSV_MIME_TYPE }),
    });
    setSaved(fileName);
  }

  return (
    <section
      aria-labelledby={labelId}
      className="flex flex-col overflow-hidden rounded-lg border"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/60 px-3 py-2">
        <h3 id={labelId} className="text-sm font-semibold">
          Export
        </h3>
        <ToggleGroup
          aria-label="Questions to export"
          variant="outline"
          size="sm"
          spacing={0}
          value={[filter]}
          onValueChange={(pressed) => {
            const next = FILTERS.find((option) => option.value === pressed[0]);
            if (next && next.value !== filter) {
              setFilter(next.value);
              setSaved(null);
            }
          }}
          className="bg-card"
        >
          {FILTERS.map((option) => (
            <ToggleGroupItem
              key={option.value}
              value={option.value}
              className="h-7 text-xs data-pressed:bg-navy data-pressed:text-card data-pressed:hover:bg-navy/90"
            >
              {option.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      <div className="flex flex-col gap-2 px-3 py-3">
        <div className="grid gap-2 @md:grid-cols-2">
          <Button
            variant="outline"
            size="lg"
            disabled={selected.length === 0}
            onClick={() => save("anki")}
          >
            <Download aria-hidden="true" />
            Export Anki deck (.tsv)
          </Button>
          <Button
            variant="outline"
            size="lg"
            disabled={selected.length === 0}
            onClick={() => save("csv")}
          >
            <Table aria-hidden="true" />
            Export table (.csv)
          </Button>
        </div>
        <p className="text-caption text-muted-foreground" role="status">
          {selected.length === 0
            ? "No wrong or skipped questions to export."
            : saved
              ? `Download started: ${saved}`
              : `${pluralize(selected.length, "question")} will be exported.`}
        </p>
      </div>
    </section>
  );
}

import { Skeleton } from "@/components/ui/skeleton";

function CardSkeleton({ rows, chart }: { rows?: number; chart?: boolean }) {
  return (
    <div className="flex flex-col rounded-xl border bg-card">
      <div className="flex flex-col gap-2 border-b px-5 py-4">
        <Skeleton className="h-5 w-56 max-w-full" />
        <Skeleton className="h-4 w-full max-w-lg" />
      </div>
      {chart && <Skeleton className="m-5 h-60" />}
      {Array.from({ length: rows ?? 0 }, (_, index) => (
        <div
          key={index}
          className="flex gap-4 border-b px-5 py-4 last:border-0"
        >
          <Skeleton className="h-5 w-12" />
          <div className="flex flex-1 flex-col gap-2">
            <Skeleton className="h-4 w-full max-w-xl" />
            <Skeleton className="h-4 w-40" />
          </div>
        </div>
      ))}
    </div>
  );
}

export default function LectureLoading() {
  return (
    <div className="flex flex-col gap-8" aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading lecture…</span>
      <div className="flex flex-col gap-6">
        <div className="flex flex-col gap-4 @3xl/main:flex-row @3xl/main:items-end @3xl/main:justify-between">
          <div className="flex flex-col gap-2">
            <Skeleton className="h-4 w-64 max-w-full" />
            <Skeleton className="h-8 w-80 max-w-full" />
            <Skeleton className="h-4 w-96 max-w-full" />
          </div>
          <div className="flex gap-2">
            <Skeleton className="h-9 w-36" />
            <Skeleton className="h-9 w-40" />
            <Skeleton className="h-9 w-32" />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3 @2xl/main:grid-cols-3 @5xl/main:grid-cols-5">
          {Array.from({ length: 5 }, (_, index) => (
            <div
              key={index}
              className="flex flex-col gap-2 rounded-xl border bg-card px-4 pt-3.5 pb-4 last:col-span-2 @2xl/main:last:col-span-2 @5xl/main:last:col-span-1"
            >
              <Skeleton className="h-4 w-20" />
              <Skeleton className="h-8 w-16" />
              <Skeleton className="h-4 w-32 max-w-full" />
            </div>
          ))}
        </div>
      </div>
      <CardSkeleton chart />
      <CardSkeleton rows={2} />
      <CardSkeleton rows={5} />
    </div>
  );
}

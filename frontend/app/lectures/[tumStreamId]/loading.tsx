import { Skeleton } from "@/components/ui/skeleton";

export default function LectureLoading() {
  return (
    <div
      className="flex flex-col gap-8 sm:gap-10"
      aria-busy="true"
      aria-live="polite"
    >
      <span className="sr-only">Loading lecture…</span>
      <div className="flex flex-col gap-6">
        <Skeleton className="h-5 w-24" />
        <div className="flex flex-col gap-3">
          <Skeleton className="h-5 w-64 max-w-full" />
          <Skeleton className="h-8 w-full max-w-md" />
          <div className="flex gap-2">
            <Skeleton className="h-6 w-24 rounded-full" />
            <Skeleton className="h-6 w-20 rounded-full" />
            <Skeleton className="h-6 w-20 rounded-full" />
          </div>
        </div>
      </div>
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
          {Array.from({ length: 4 }, (_, index) => (
            <div
              key={index}
              className="flex flex-col gap-2 rounded-xl border bg-card p-4"
            >
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-8 w-16" />
              <Skeleton className="h-4 w-32 max-w-full" />
            </div>
          ))}
        </div>
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <Skeleton className="h-96 rounded-xl" />
          <Skeleton className="h-96 rounded-xl" />
        </div>
      </div>
      <div className="flex flex-col gap-4">
        <Skeleton className="h-6 w-32" />
        <Skeleton className="h-9 w-full max-w-xl" />
        <div className="divide-y overflow-hidden rounded-xl border bg-card">
          {Array.from({ length: 5 }, (_, index) => (
            <div key={index} className="flex gap-4 px-5 py-4">
              <Skeleton className="h-5 w-12" />
              <div className="flex flex-1 flex-col gap-2">
                <Skeleton className="h-4 w-full max-w-xl" />
                <Skeleton className="h-4 w-40" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

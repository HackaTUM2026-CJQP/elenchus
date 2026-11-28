import { cn } from "@/lib/utils";

/** A titled, bordered section of a dashboard page. */
export function SectionCard({
  id,
  title,
  description,
  aside,
  className,
  children,
}: {
  id: string;
  title: string;
  description?: React.ReactNode;
  aside?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-heading`}
      className={cn(
        "flex min-w-0 scroll-mt-20 flex-col rounded-xl border bg-card",
        className,
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2 border-b px-4 py-3.5 sm:px-5">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2
            id={`${id}-heading`}
            className="text-base leading-6 font-semibold tracking-tight"
          >
            {title}
          </h2>
          {description && (
            <p className="max-w-[70ch] text-caption text-pretty text-muted-foreground">
              {description}
            </p>
          )}
        </div>
        {aside}
      </div>
      {children}
    </section>
  );
}

/** Page title, one sentence of context and the page's actions. */
export function PageHeader({
  context,
  title,
  description,
  actions,
}: {
  context?: React.ReactNode;
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-4 @3xl/main:flex-row @3xl/main:items-end @3xl/main:justify-between @3xl/main:gap-8">
      <div className="flex min-w-0 flex-col gap-1.5">
        {context}
        <h1 className="text-2xl font-semibold tracking-tight text-balance break-words @3xl/main:text-[1.75rem] @3xl/main:leading-9">
          {title}
        </h1>
        {description && (
          <p className="max-w-[70ch] text-sm text-pretty text-muted-foreground">
            {description}
          </p>
        )}
      </div>
      {actions && (
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {actions}
        </div>
      )}
    </div>
  );
}

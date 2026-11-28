import Link from "next/link";

import { buttonVariants } from "@/components/ui/button";

import { cn } from "@/lib/utils";

export default function NotFound() {
  return (
    <div className="flex flex-col items-center gap-4 rounded-xl border border-dashed px-6 py-16 text-center">
      <div className="flex max-w-md flex-col gap-1">
        <h1 className="font-medium">Page not found</h1>
        <p className="text-sm text-muted-foreground">
          There is nothing at this address.
        </p>
      </div>
      <Link href="/" className={cn(buttonVariants({ variant: "outline" }))}>
        Back to all lectures
      </Link>
    </div>
  );
}

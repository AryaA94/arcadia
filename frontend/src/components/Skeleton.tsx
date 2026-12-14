/** A grey block that pulses while something loads (and stays still for people who prefer less motion). */
export function Skeleton({ className = "" }: { className?: string }) {
  return <div aria-hidden="true" className={`rounded-lg bg-raised motion-safe:animate-pulse ${className}`} />;
}

export function ShelfSkeleton() {
  return (
    <div role="status" aria-label="Loading games" className="flex flex-col gap-3">
      <Skeleton className="h-6 w-48" />
      <div className="flex gap-4 overflow-hidden">
        {[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="aspect-[2/3] w-40 shrink-0 sm:w-44" />)}
      </div>
    </div>
  );
}

export function ErrorNote({ message, retry }: { message: string; retry?: () => void }) {
  return (
    <div role="alert" className="card flex flex-wrap items-center gap-3 p-4">
      <p className="text-fault">{message}</p>
      {retry && <button className="btn btn-quiet" onClick={retry}>Try again</button>}
    </div>
  );
}

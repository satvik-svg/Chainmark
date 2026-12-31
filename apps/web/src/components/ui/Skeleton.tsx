"use client";

export function Skeleton({ className = "" }: { className?: string }) {
  return <div aria-hidden="true" className={`cm-skeleton rounded-[8px] ${className}`} />;
}

export function WorkspaceShellSkeleton() {
  return (
    <div className="workspace flex h-screen overflow-hidden bg-[#F8F9FB]">
      {/* Sidebar skeleton */}
      <aside className="workspace-sidebar hidden w-[256px] shrink-0 flex-col border-r border-[#172235]/8 bg-white lg:flex">
        <div className="flex h-16 items-center justify-between border-b border-[#172235]/8 px-5">
          <div className="flex items-center gap-2.5">
            <Skeleton className="h-7 w-7 rounded-[8px]" />
            <Skeleton className="h-5 w-24" />
          </div>
          <Skeleton className="h-7 w-7 rounded-[8px]" />
        </div>
        <div className="border-b border-[#172235]/8 p-3">
          <Skeleton className="h-12 w-full rounded-[10px]" />
        </div>
        <div className="flex-1 space-y-5 px-3 py-4">
          <div className="space-y-1.5">
            <Skeleton className="mb-2 ml-2.5 h-3 w-16" />
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-9 w-full rounded-[8px]" />
            ))}
          </div>
          <div className="space-y-1.5">
            <Skeleton className="mb-2 ml-2.5 h-3 w-16" />
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-9 w-full rounded-[8px]" />
            ))}
          </div>
        </div>
        <div className="border-t border-[#172235]/8 p-3 space-y-2">
          <Skeleton className="h-9 w-full rounded-[8px]" />
          <Skeleton className="h-12 w-full rounded-[10px]" />
        </div>
      </aside>

      {/* Main skeleton */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-16 shrink-0 items-center justify-between border-b border-[#172235]/8 px-6 lg:px-10">
          <div className="flex items-center gap-3">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-4 w-36" />
          </div>
          <Skeleton className="h-9 w-28 rounded-[8px]" />
        </header>
        <main className="flex-1 overflow-y-auto px-6 py-8 lg:px-10">
          <div className="mx-auto max-w-[1440px] space-y-6">
            <HomeSkeleton />
          </div>
        </main>
      </div>
    </div>
  );
}

/** The shape of the home page: banner, four numbers, then two rows of cards. */
export function HomeSkeleton() {
  const card = "rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-4 sm:p-6";
  return (
    <div className="grid grid-cols-12 gap-4 xl:gap-6" aria-hidden="true">
      <div className={`${card} col-span-12 flex h-[138px] flex-col justify-center gap-3`}>
        <Skeleton className="h-8 w-80 max-w-full" />
        <Skeleton className="h-4 w-96 max-w-full" />
      </div>
      {Array.from({ length: 4 }).map((_, i) => (
        <div key={i} className={`${card} col-span-6 space-y-3 xl:col-span-3`}>
          <Skeleton className="h-3.5 w-24 max-w-full" />
          <Skeleton className="h-8 w-16" />
          <Skeleton className="h-3 w-32 max-w-full" />
        </div>
      ))}
      {["xl:col-span-8", "xl:col-span-4"].map((size) => (
        <div key={size} className={`${card} col-span-12 space-y-5 ${size}`}>
          <Skeleton className="h-4 w-28" />
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-8 w-full" />
          ))}
        </div>
      ))}
    </div>
  );
}

export function TableRowsSkeleton({ rows = 5, cols = 5 }: { rows?: number; cols?: number }) {
  return (
    <div className="w-full overflow-hidden rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8]">
      <div className="border-b border-[#172235]/8 px-5 py-3.5 flex gap-6">
        {Array.from({ length: cols }).map((_, i) => (
          <Skeleton key={i} className="h-3.5 flex-1 max-w-[120px]" />
        ))}
      </div>
      <div className="divide-y divide-[#172235]/6">
        {Array.from({ length: rows }).map((_, r) => (
          <div key={r} className="flex items-center justify-between gap-4 px-5 py-4">
            <div className="flex-1 space-y-2">
              <Skeleton className="h-4 w-44 max-w-[70%]" />
              <Skeleton className="h-3 w-28 max-w-[45%]" />
            </div>
            <Skeleton className="h-5 w-24 hidden sm:block" />
            <Skeleton className="h-5 w-20 hidden md:block" />
            <Skeleton className="h-8 w-20 rounded-[8px]" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function CardsGridSkeleton({ count = 6, cols = "md:grid-cols-2 lg:grid-cols-3" }: { count?: number; cols?: string }) {
  return (
    <div className={`grid gap-4 ${cols}`}>
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-5 space-y-3">
          <div className="flex items-center justify-between">
            <Skeleton className="h-3.5 w-24" />
            <Skeleton className="h-3.5 w-14" />
          </div>
          <Skeleton className="h-5 w-44 max-w-[85%]" />
          <Skeleton className="h-3.5 w-full" />
          <Skeleton className="h-3.5 w-3/4" />
          <div className="pt-2">
            <Skeleton className="h-9 w-28 rounded-[8px]" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function ProfileSkeleton() {
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-2">
          <Skeleton className="h-8 w-52" />
          <Skeleton className="h-4 w-72 max-w-full" />
        </div>
        <div className="flex items-center gap-2">
          <Skeleton className="h-9 w-36 rounded-[8px]" />
          <Skeleton className="h-9 w-28 rounded-[8px]" />
        </div>
      </div>
      <div className="rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-5 space-y-3">
        <div className="flex items-center justify-between">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-4 w-12" />
        </div>
        <Skeleton className="h-2 w-full rounded-full" />
      </div>
      <div className="flex flex-wrap gap-2">
        {Array.from({ length: 6 }).map((_, i) => (
          <Skeleton key={i} className="h-8 w-28 rounded-full" />
        ))}
      </div>
      <div className="space-y-3">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-5 space-y-3">
            <div className="flex items-center justify-between gap-4">
              <div className="space-y-2 flex-1">
                <Skeleton className="h-4 w-56 max-w-[80%]" />
                <Skeleton className="h-3.5 w-80 max-w-full" />
              </div>
              <Skeleton className="h-9 w-32 rounded-[8px]" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function VendorDetailSkeleton() {
  return (
    <div className="space-y-6">
      <div className="border-b border-[#172235]/8 pb-5 space-y-3">
        <Skeleton className="h-4 w-28" />
        <div className="flex items-center justify-between gap-4">
          <div className="space-y-2">
            <Skeleton className="h-8 w-64 max-w-full" />
            <Skeleton className="h-3.5 w-52" />
          </div>
          <div className="flex gap-2">
            <Skeleton className="h-9 w-24 rounded-[8px]" />
            <Skeleton className="h-9 w-24 rounded-[8px]" />
          </div>
        </div>
      </div>
      <div className="flex gap-2 overflow-hidden">
        {Array.from({ length: 6 }).map((_, i) => (
          <Skeleton key={i} className="h-9 w-24 rounded-[8px]" />
        ))}
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-5 space-y-2.5">
            <Skeleton className="h-3.5 w-24" />
            <Skeleton className="h-8 w-20" />
          </div>
        ))}
      </div>
      <TableRowsSkeleton rows={5} cols={4} />
    </div>
  );
}

export function DirectorySkeleton() {
  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-4 w-96 max-w-full" />
      </div>
      <Skeleton className="h-16 w-full rounded-[14px]" />
      <Skeleton className="h-44 w-full rounded-[18px]" />
      <TableRowsSkeleton rows={6} cols={3} />
    </div>
  );
}

export function SupplyMapSkeleton() {
  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <Skeleton className="h-8 w-40" />
        <Skeleton className="h-4 w-72 max-w-full" />
      </div>
      <Skeleton className="h-[460px] w-full rounded-[14px]" />
      <div className="flex flex-wrap gap-2 rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8] p-4">
        <Skeleton className="h-9 flex-1 min-w-[200px]" />
        <Skeleton className="h-9 w-48" />
        <Skeleton className="h-9 w-36" />
      </div>
    </div>
  );
}

export function SettingsSkeleton() {
  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <Skeleton className="h-8 w-40" />
        <Skeleton className="h-4 w-80 max-w-full" />
      </div>
      {[1, 3, 4, 2].map((rows, group) => (
        <div key={group} className="grid gap-2 lg:grid-cols-[160px_minmax(0,1fr)] lg:gap-6">
          <Skeleton className="h-4 w-24 lg:mt-5" />
          <div className="divide-y divide-[#172235]/8 rounded-[14px] border border-[#172235]/8 bg-[#F1F4F8]">
            {Array.from({ length: rows }).map((_, i) => (
              <div key={i} className="flex h-16 items-center gap-3 px-5">
                <Skeleton className="h-4 w-4" />
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-3.5 w-32" />
                  <Skeleton className="h-3 w-64 max-w-full" />
                </div>
                <Skeleton className="h-3.5 w-20" />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

export function AuthPageSkeleton() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-[#F8F9FB] p-6">
      <div className="w-full max-w-[440px] rounded-[16px] border border-[#172235]/10 bg-[#F1F4F8] p-8 space-y-5">
        <div className="flex items-center gap-2.5">
          <Skeleton className="h-6 w-6 rounded-[6px]" />
          <Skeleton className="h-5 w-24" />
        </div>
        <div className="space-y-2">
          <Skeleton className="h-7 w-48" />
          <Skeleton className="h-4 w-64 max-w-full" />
        </div>
        <div className="space-y-3 pt-2">
          <Skeleton className="h-11 w-full" />
          <Skeleton className="h-11 w-full" />
          <Skeleton className="h-11 w-full" />
        </div>
      </div>
    </div>
  );
}

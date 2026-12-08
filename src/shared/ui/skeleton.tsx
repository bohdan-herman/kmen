/** Skeleton blocks match the final layout; they appear after 300 ms and pulse (03 §21). */
export function SkeletonBlock({ className }: { className: string }) {
  return <div aria-hidden className={`animate-skeleton rounded-sm bg-fill motion-reduce:animate-none ${className}`} />;
}

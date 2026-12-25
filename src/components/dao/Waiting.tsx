/** a quiet bar where a line of text will stand; `className` gives its size */
export const Blank = ({ className }: { className: string }) => <span aria-hidden className={`block rounded bg-line motion-safe:animate-pulse ${className}`} />;

/** a card of the lists on /dao before Monad has answered, about as tall as a real one */
export function CardWaiting({ className = "" }: { className?: string }) {
  return (
    <div className={`glass flex h-[330px] flex-col p-6 ${className}`} aria-hidden>
      <Blank className="h-3.5 w-36" />
      <Blank className="mt-5 h-4 w-3/4" />
      <Blank className="mt-5 h-3 w-full" />
      <Blank className="mt-2.5 h-3 w-2/3" />
      <div className="mt-auto space-y-6">
        <Blank className="h-1.5 w-full" />
        <Blank className="h-1.5 w-full" />
        <Blank className="h-1.5 w-full" />
      </div>
    </div>
  );
}

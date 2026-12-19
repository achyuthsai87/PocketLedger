/** One label-and-amount row on a plum card. Label and value stay sibling paragraphs (tests read them that way). */
export function HeroStat({ label, value, sub, good }: { label: string; value: string; sub?: string; good?: boolean }) {
  return (
    <div className="grid grid-cols-[1fr_auto] items-baseline gap-x-3 border-t border-white/15 py-2.5 first:border-t-0">
      <p className="min-w-0 text-[14px] text-hero-muted">{label}</p>
      <p className={`tnum whitespace-nowrap text-[16px] font-bold ${good ? 'text-[#30d158]' : ''}`}>{value}</p>
      {sub && <p className="col-span-2 text-[12px] text-hero-muted opacity-80">{sub}</p>}
    </div>
  );
}

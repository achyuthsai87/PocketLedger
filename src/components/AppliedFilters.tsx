import { ChevronDown, X } from 'lucide-react';
import { useState } from 'react';
import './filters.css';

type Filter = { label: string; clear: () => void; removeLabel?: string };

export function AppliedFilters({
  filters,
  reset,
  resetLabel,
}: {
  filters: Filter[];
  reset: () => void;
  resetLabel: string;
}) {
  const [expanded, expand] = useState(false);
  const compact =
    filters.length > 2 || filters.some((f) => f.label.length > (filters.length === 1 ? 22 : 11));
  if (!filters.length) return null;
  return (
    <section
      className="applied-filters"
      aria-label="Applied filters"
      data-expanded={expanded}
      data-compact={compact}
    >
      <div className="filter-rail">
        {filters.map(({ label, clear, removeLabel }, i) => (
          <button
            type="button"
            key={label + i}
            title={label}
            aria-label={removeLabel ?? 'Remove ' + label}
            onClick={clear}
          >
            <span>{label}</span>
            <X size={14} aria-hidden />
          </button>
        ))}
      </div>
      {(expanded || compact) && (
        <button
          className="filter-expand"
          type="button"
          aria-expanded={expanded}
          aria-label={expanded ? 'Collapse filters' : 'Show all applied filters'}
          onClick={() => expand(!expanded)}
        >
          {expanded ? 'Less' : filters.length > 1 ? '+' + (filters.length - 1) + ' more' : 'More'}
          <ChevronDown size={14} aria-hidden />
        </button>
      )}
      <button type="button" className="filter-clear" aria-label={resetLabel} onClick={reset}>
        Clear
      </button>
    </section>
  );
}

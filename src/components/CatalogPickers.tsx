import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, Search, X } from 'lucide-react';
import { HOMEPAGE_SECTIONS_LIST, POSTER_BADGES_LIST } from '../storage';

export function getBadgeStyleClasses(badge: string): string {
  const up = badge.trim().toUpperCase();
  if (up === 'VVIP' || up.includes('VVIP')) {
    return 'bg-gradient-to-r from-[#f59e0b] to-[#facc15] text-black border-[#fde68a]/80';
  }
  if (up === 'FREE') {
    return 'bg-emerald-500 text-black border-emerald-300/70';
  }
  if (up === 'NEW') {
    return 'bg-rose-600 text-white border-rose-300/70';
  }
  if (up === 'VJ EMMA EXCLUSIVE') {
    return 'bg-[#4c0b82] text-[#facc15] border-[#facc15]/80';
  }
  if (up === 'LUO') {
    return 'bg-black/90 text-[#facc15] border-[#d4af37]/90';
  }
  if (up === 'FULL HD') {
    return 'bg-sky-400 text-black border-sky-200/80';
  }
  if (up === 'DATA SAVER') {
    return 'bg-teal-400 text-[#021717] border-teal-200/80';
  }
  if (up === 'TRENDING') {
    return 'bg-orange-500 text-black border-orange-300/80';
  }
  if (up === 'HOT') {
    return 'bg-red-600 text-white border-amber-300/80';
  }
  if (up === 'COMING SOON') {
    return 'bg-amber-950/95 text-amber-300 border-amber-400/80';
  }
  return 'bg-[#6a0dad] text-[#f0cf65] border-[#d4af37]/70';
}

const SHORT_CORNER_LABELS: Record<string, string> = {
  'VJ EMMA EXCLUSIVE': 'VJ EMMA EXCL.',
  'COMING SOON': 'SOON',
};

const BOTTOM_CORNER_BADGES = new Set(['LUO', 'FULL HD', 'DATA SAVER']);

const TOP_BADGE_PRIORITY = [
  'VVIP',
  'FREE',
  'NEW',
  'VJ EMMA EXCLUSIVE',
  'HOT',
  'TRENDING',
  'COMING SOON',
];

const BOTTOM_BADGE_PRIORITY = ['LUO', 'FULL HD', 'DATA SAVER'];

export function splitCornerBadges(badges: string[]): {
  topLeft: string[];
  bottomLeft: string[];
} {
  const unique = Array.from(
    new Set(
      badges
        .map((b) => b.trim().toUpperCase())
        .filter((b) => b && b !== 'VJ TRANSLATED')
    )
  );
  const topLeft: string[] = [];
  const bottomLeft: string[] = [];

  for (const b of unique) {
    if (BOTTOM_CORNER_BADGES.has(b)) {
      bottomLeft.push(b);
    } else {
      topLeft.push(b);
    }
  }

  topLeft.sort((a, b) => {
    const ia = TOP_BADGE_PRIORITY.indexOf(a);
    const ib = TOP_BADGE_PRIORITY.indexOf(b);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  });
  bottomLeft.sort((a, b) => {
    const ia = BOTTOM_BADGE_PRIORITY.indexOf(a);
    const ib = BOTTOM_BADGE_PRIORITY.indexOf(b);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  });

  return { topLeft, bottomLeft };
}

interface PosterCornerBadgesProps {
  badges: string[];
  hasBottomRating?: boolean;
  compact?: boolean;
  maxTotal?: number;
}

export const PosterCornerBadges: React.FC<PosterCornerBadgesProps> = ({
  badges,
  hasBottomRating = false,
  compact = true,
  maxTotal = 2,
}) => {
  if (!badges || badges.length === 0) return null;
  const { topLeft, bottomLeft } = splitCornerBadges(badges);

  // Enforce crisp maximum of 2 badges total (prioritize NEW + VVIP/FREE if present, else top priority)
  const limitedTop: string[] = [];
  const limitedBottom: string[] = [];
  const combinedPriority = [...topLeft, ...bottomLeft];
  const picks: string[] = [];
  const preferOrder = ['NEW', 'VVIP', 'FREE', 'VJ EMMA EXCLUSIVE', 'HOT', 'TRENDING', 'COMING SOON'];
  for (const key of preferOrder) {
    if (picks.length >= maxTotal) break;
    if (combinedPriority.includes(key) && !picks.includes(key)) {
      picks.push(key);
    }
  }
  for (const b of combinedPriority) {
    if (picks.length >= maxTotal) break;
    if (!picks.includes(b)) picks.push(b);
  }
  for (const p of picks) {
    if (BOTTOM_CORNER_BADGES.has(p)) {
      limitedBottom.push(p);
    } else {
      limitedTop.push(p);
    }
  }

  return (
    <>
      {limitedTop.length > 0 && (
        <div className="pointer-events-none absolute left-1.5 top-1.5 z-10 flex max-w-[74%] flex-col items-start gap-1">
          {limitedTop.map((b) => (
            <span
              key={`tl-${b}`}
              className={`inline-flex max-w-full items-center truncate rounded-md border px-1.5 py-0.5 text-[9px] font-black uppercase leading-none tracking-tight shadow-md ${getBadgeStyleClasses(b)}`}
              title={b}
            >
              {compact && SHORT_CORNER_LABELS[b] ? SHORT_CORNER_LABELS[b] : b}
            </span>
          ))}
        </div>
      )}
      {limitedBottom.length > 0 && (
        <div
          className={`pointer-events-none absolute left-1.5 z-10 flex max-w-[72%] flex-wrap items-center gap-1 ${
            hasBottomRating ? 'bottom-7' : 'bottom-1.5'
          }`}
        >
          {limitedBottom.map((b) => (
            <span
              key={`bl-${b}`}
              className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[9px] font-black uppercase leading-none tracking-tight shadow-md ${getBadgeStyleClasses(b)}`}
            >
              {b}
            </span>
          ))}
        </div>
      )}
    </>
  );
};

interface BadgeCheckboxGroupProps {
  selected: string[];
  onToggle: (badge: string) => void;
  label?: string;
}

export const BadgeCheckboxGroup: React.FC<BadgeCheckboxGroupProps> = ({
  selected,
  onToggle,
  label = 'Badges (Pick Multiple)',
}) => {
  const selectedSet = new Set(selected.map((s) => s.trim().toUpperCase()));
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <label className="text-xs font-bold text-[#f0cf65]">{label}</label>
        {selected.length > 0 && (
          <span className="text-[11px] font-semibold text-white/75">
            {selected.length} selected
          </span>
        )}
      </div>
      <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-[#6a0dad]/60 bg-[#0a090f] p-2.5 sm:grid-cols-3">
        {POSTER_BADGES_LIST.map((badge) => {
          const checked = selectedSet.has(badge.toUpperCase());
          return (
            <label
              key={`badge-${badge}`}
              className={`flex min-h-[38px] cursor-pointer items-center gap-2 rounded-md border px-2.5 py-1.5 text-[11px] font-black uppercase transition-colors ${
                checked
                  ? 'border-[#d4af37] bg-[#6a0dad]/70 text-[#f0cf65]'
                  : 'border-white/10 bg-[#12101b] text-white/80 hover:border-[#6a0dad]'
              }`}
            >
              <input
                type="checkbox"
                checked={checked}
                onChange={() => onToggle(badge)}
                className="h-4 w-4 shrink-0 accent-[#d4af37]"
              />
              <span className="truncate">{badge}</span>
            </label>
          );
        })}
      </div>
    </div>
  );
};

interface SectionPlacementGroupProps {
  selected: string[];
  onToggle: (section: string) => void;
  label?: string;
}

export const SectionPlacementGroup: React.FC<SectionPlacementGroupProps> = ({
  selected,
  onToggle,
  label = 'Homepage Section Placement (Pick One or More)',
}) => {
  const selectedSet = new Set(selected.map((s) => s.trim().toLowerCase()));
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <label className="text-xs font-bold text-[#f0cf65]">{label}</label>
        {selected.length > 0 && (
          <span className="text-[11px] font-semibold text-white/75">
            {selected.length} selected
          </span>
        )}
      </div>
      <div className="grid grid-cols-1 gap-1.5 rounded-lg border border-[#6a0dad]/60 bg-[#0a090f] p-2.5 sm:grid-cols-2">
        {HOMEPAGE_SECTIONS_LIST.map((section) => {
          const checked = selectedSet.has(section.toLowerCase());
          return (
            <label
              key={`sec-${section}`}
              className={`flex min-h-[38px] cursor-pointer items-center gap-2 rounded-md border px-2.5 py-1.5 text-xs font-bold transition-colors ${
                checked
                  ? 'border-[#d4af37] bg-[#6a0dad]/70 text-[#f0cf65]'
                  : 'border-white/10 bg-[#12101b] text-white/85 hover:border-[#6a0dad]'
              }`}
            >
              <input
                type="checkbox"
                checked={checked}
                onChange={() => onToggle(section)}
                className="h-4 w-4 shrink-0 accent-[#d4af37]"
              />
              <span className="truncate">{section}</span>
            </label>
          );
        })}
      </div>
    </div>
  );
};

export interface MultiSelectOptionGroup {
  group: string;
  items: readonly string[];
}

interface SearchableMultiSelectProps {
  idPrefix: string;
  placeholder: string;
  options: string[];
  groups?: readonly MultiSelectOptionGroup[];
  selected: string[];
  onToggle: (value: string) => void;
  defaultOpen?: boolean;
}

export const SearchableMultiSelect: React.FC<SearchableMultiSelectProps> = ({
  idPrefix,
  placeholder,
  options,
  groups,
  selected,
  onToggle,
  defaultOpen = false,
}) => {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(defaultOpen);

  const selectedLower = useMemo(
    () => new Set(selected.map((s) => s.trim().toLowerCase())),
    [selected]
  );

  const cleanQuery = query.trim().toLowerCase();

  const groupedDisplay = useMemo(() => {
    if (!groups || groups.length === 0) return null;
    const usedLower = new Set<string>();
    const result: { group: string; items: string[] }[] = [];

    for (const g of groups) {
      const items = g.items.filter((item) => {
        usedLower.add(item.toLowerCase());
        return !cleanQuery || item.toLowerCase().includes(cleanQuery) || g.group.toLowerCase().includes(cleanQuery);
      });
      if (items.length > 0) result.push({ group: g.group, items: [...items] });
    }

    const customItems = options.filter(
      (opt) =>
        !usedLower.has(opt.toLowerCase()) &&
        (!cleanQuery || opt.toLowerCase().includes(cleanQuery))
    );
    if (customItems.length > 0) {
      result.push({ group: 'Custom / Other', items: customItems });
    }
    return result;
  }, [groups, options, cleanQuery]);

  const flatFiltered = useMemo(() => {
    return options.filter((opt) => !cleanQuery || opt.toLowerCase().includes(cleanQuery));
  }, [options, cleanQuery]);

  const totalMatches = groupedDisplay
    ? groupedDisplay.reduce((acc, g) => acc + g.items.length, 0)
    : flatFiltered.length;

  return (
    <div className="rounded-lg border border-[#6a0dad]/60 bg-[#0a090f]">
      {/* Search + Collapse Header */}
      <div
        className={`flex items-center gap-2 p-2 ${
          open || selected.length > 0 ? 'border-b border-white/10' : ''
        }`}
      >
        <Search className="h-4 w-4 shrink-0 text-[#f0cf65]" />
        <input
          type="text"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            if (!open) setOpen(true);
          }}
          placeholder={placeholder}
          className="min-h-[34px] min-w-0 flex-1 bg-transparent text-xs text-white placeholder-white/45 focus:outline-none"
        />
        {query && (
          <button
            type="button"
            onClick={() => setQuery('')}
            aria-label="Clear search"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-white/60 hover:bg-white/10 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="inline-flex min-h-[32px] shrink-0 items-center gap-1 rounded-md border border-white/15 bg-[#140e22] px-2 py-1 text-[11px] font-bold text-[#f0cf65]"
        >
          <span>{open ? 'Hide' : `Browse (${options.length})`}</span>
          {open ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
        </button>
      </div>

      {/* Selected Removable Tags */}
      {selected.length > 0 && (
        <div className="flex flex-wrap gap-1.5 border-b border-white/10 bg-[#120d1d] p-2">
          {selected.map((val) => (
            <button
              key={`${idPrefix}-sel-${val}`}
              type="button"
              onClick={() => onToggle(val)}
              title={`Remove ${val}`}
              className="inline-flex items-center gap-1 rounded-md border border-[#d4af37] bg-[#6a0dad]/80 px-2 py-1 text-[11px] font-bold text-[#f0cf65] hover:bg-rose-900/70 hover:text-white"
            >
              <span>{val}</span>
              <X className="h-3 w-3" />
            </button>
          ))}
        </div>
      )}

      {/* Searchable Checkbox List */}
      {open && (
        <div className="max-h-[250px] overflow-y-auto p-2.5">
          {totalMatches === 0 ? (
            <p className="py-4 text-center text-xs text-white/50">
              No matches for &ldquo;{query.trim()}&rdquo;.
            </p>
          ) : groupedDisplay ? (
            <div className="space-y-3">
              {groupedDisplay.map((sec) => (
                <div key={`${idPrefix}-grp-${sec.group}`}>
                  <div className="mb-1.5 text-[10px] font-extrabold uppercase tracking-wider text-[#d4af37]/90">
                    {sec.group} ({sec.items.length})
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                    {sec.items.map((item) => {
                      const checked = selectedLower.has(item.toLowerCase());
                      return (
                        <label
                          key={`${idPrefix}-${item}`}
                          className={`flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-bold transition-colors ${
                            checked
                              ? 'border-[#d4af37] bg-[#6a0dad]/70 text-[#f0cf65]'
                              : 'border-white/10 bg-[#12101b] text-white/80 hover:border-[#6a0dad]'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => onToggle(item)}
                            className="h-3.5 w-3.5 shrink-0 accent-[#d4af37]"
                          />
                          <span className="truncate" title={item}>
                            {item}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
              {flatFiltered.map((item) => {
                const checked = selectedLower.has(item.toLowerCase());
                return (
                  <label
                    key={`${idPrefix}-${item}`}
                    className={`flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-bold transition-colors ${
                      checked
                        ? 'border-[#d4af37] bg-[#6a0dad]/70 text-[#f0cf65]'
                        : 'border-white/10 bg-[#12101b] text-white/80 hover:border-[#6a0dad]'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => onToggle(item)}
                      className="h-3.5 w-3.5 shrink-0 accent-[#d4af37]"
                    />
                    <span className="truncate" title={item}>
                      {item}
                    </span>
                  </label>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

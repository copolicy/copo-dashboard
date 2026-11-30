// Calendar quarters: Q1 is Jan to Mar, Q4 is Oct to Dec. Dates are YYYY-MM-DD.

export interface Quarter {
  year: number;
  q: 1 | 2 | 3 | 4;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export function toIso(d: Date) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function fromIso(iso: string) {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return new Date(y, m - 1, d);
}

// A timestamp's calendar date in Toronto, so late-evening times land on the right day.
export function torontoDate(timestamp: string) {
  return new Date(timestamp).toLocaleDateString("en-CA", { timeZone: "America/Toronto" });
}

export function quarterOf(d: Date): Quarter {
  return { year: d.getFullYear(), q: (Math.floor(d.getMonth() / 3) + 1) as Quarter["q"] };
}

export function quarterKey({ year, q }: Quarter) {
  return `${year}-Q${q}`;
}

export function quarterLabel({ year, q }: Quarter) {
  return `Q${q} ${year}`;
}

export function shiftQuarter({ year, q }: Quarter, by: number): Quarter {
  const index = year * 4 + (q - 1) + by;
  return { year: Math.floor(index / 4), q: ((index % 4) + 1) as Quarter["q"] };
}

export function sameQuarter(a: Quarter, b: Quarter) {
  return a.year === b.year && a.q === b.q;
}

export function quarterRange({ year, q }: Quarter) {
  const start = new Date(year, (q - 1) * 3, 1);
  const end = new Date(year, q * 3, 0);
  return { startIso: toIso(start), endIso: toIso(end) };
}

export function daysBetween(fromIsoDate: string, toIsoDate: string) {
  return Math.round((fromIso(toIsoDate).getTime() - fromIso(fromIsoDate).getTime()) / DAY_MS);
}

export function inRange(iso: string | null | undefined, startIso: string, endIso: string) {
  if (!iso) return false;
  const d = iso.slice(0, 10);
  return d >= startIso && d <= endIso;
}

// The three months of a quarter, with the day offsets they span.
export function monthsOf(range: { startIso: string; endIso: string }) {
  const months: { label: string; startIso: string; endIso: string }[] = [];
  const start = fromIso(range.startIso);
  for (let i = 0; i < 3; i++) {
    const s = new Date(start.getFullYear(), start.getMonth() + i, 1);
    const e = new Date(start.getFullYear(), start.getMonth() + i + 1, 0);
    months.push({
      label: s.toLocaleDateString("en-US", { month: "long" }),
      startIso: toIso(s),
      endIso: toIso(e),
    });
  }
  return months;
}

// Every Monday inside the range, for week gridlines.
export function mondaysIn(range: { startIso: string; endIso: string }) {
  const out: string[] = [];
  const d = fromIso(range.startIso);
  d.setDate(d.getDate() + ((8 - d.getDay()) % 7));
  while (toIso(d) <= range.endIso) {
    out.push(toIso(d));
    d.setDate(d.getDate() + 7);
  }
  return out;
}

export function shortDate(iso: string) {
  return fromIso(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export function money(n: number) {
  return n.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: n % 1 === 0 ? 0 : 2,
  });
}

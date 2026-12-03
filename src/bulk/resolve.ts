import { CATEGORIES, type BulkRequest } from "./extract";

export type Group = {
  key: string;
  category: string | null;
  label: string;
  query: string;
  is: string;
  spec: { ageMin?: number; ageMax?: number; connectivity?: "wireless" | "wired" };
  units: number;
  rows: number;
  requesters: number;
  capLevels: { capCents: number; units: number }[];
  deadline: string | null;
  variants: { text: string; count: number }[];
  colors: Record<string, number>;
  maxSpendCents: number;
  requestRows: number[];
};

export type Duplicate = { row: number; duplicateOf: number; reason: string; units: number };
export type Conflict = { kind: "spec" | "price" | "deadline" | "compatibility" | "budget" | "self"; group?: string; rows: number[]; message: string; resolution: string };

const STOP = new Set(["a", "an", "the", "for", "and", "with", "of", "to", "x", "kpl", "pcs", "please", "lapselle", "lapsille", "ja", "tai", "kids", "kid", "child", "children", "gift", "lahja", "set", "under", "max", "alle", "eur", "euroa"]);
const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\d+([.,]\d+)?\s*(€|eur|euroa|v|years?|kpl|x)?/g, " ").replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim();
const tokens = (s: string) => new Set(norm(s).split(" ").filter((t) => t.length > 2 && !STOP.has(t)).map((t) => t.replace(/(s|t|ja|ta|ita|iä)$/, "")));
const jaccard = (a: Set<string>, b: Set<string>) => {
  const inter = [...a].filter((t) => b.has(t)).length;
  return inter / (a.size + b.size - inter || 1);
};

const AGE_BANDS = [
  { label: "ages 3–6", min: 0, max: 6 },
  { label: "ages 7–9", min: 7, max: 9 },
  { label: "ages 10–12", min: 10, max: 12 },
  { label: "ages 13+", min: 13, max: 99 },
];
const bandOf = (r: BulkRequest) => {
  if (r.spec.ageMin === undefined) return null;
  const mid = (r.spec.ageMin + (r.spec.ageMax ?? r.spec.ageMin)) / 2;
  return AGE_BANDS.find((b) => mid >= b.min && mid <= b.max)!;
};

export function resolveRequests(requests: BulkRequest[]) {
  const duplicates: Duplicate[] = [];
  const conflicts: Conflict[] = [];
  const review: { row: number; text: string; reason: string }[] = [];

  const seenExact = new Map<string, number>();
  const seenIds = new Map<string, number>();
  const kept: BulkRequest[] = [];
  for (const r of requests) {
    if (r.id && seenIds.has(r.id)) {
      duplicates.push({ row: r.row, duplicateOf: seenIds.get(r.id)!, reason: `same request id ${r.id}`, units: r.quantity });
      continue;
    }
    const exact = [norm(r.requester), norm(r.contact), norm(r.text), r.quantity].join("|");
    if (seenExact.has(exact)) {
      duplicates.push({ row: r.row, duplicateOf: seenExact.get(exact)!, reason: "identical requester, recipient, item and quantity", units: r.quantity });
      continue;
    }
    if (r.id) seenIds.set(r.id, r.row);
    seenExact.set(exact, r.row);
    if (r.selfConflict) {
      conflicts.push({ kind: "self", rows: [r.row], message: `Row ${r.row} ${r.selfConflict}: "${r.text}"`, resolution: "Excluded until the requester clarifies" });
      review.push({ row: r.row, text: r.text, reason: r.selfConflict });
      continue;
    }
    if (r.confidence < 0.5) {
      review.push({ row: r.row, text: r.text, reason: r.category ? "low extraction confidence" : "no product could be identified" });
      if (!r.category) continue;
    }
    kept.push(r);
  }

  const buckets = new Map<string, BulkRequest[]>();
  const add = (key: string, r: BulkRequest) => buckets.set(key, [...(buckets.get(key) ?? []), r]);

  for (const cat of CATEGORIES) {
    const rows = kept.filter((r) => r.category === cat.key);
    if (!rows.length) continue;
    const tooYoung = cat.minAge ? rows.filter((x) => x.spec.ageMin !== undefined && (x.spec.ageMax ?? x.spec.ageMin) < cat.minAge!) : [];
    if (tooYoung.length) {
      const ages = [...new Set(tooYoung.map((r) => r.spec.ageMin))].join(", ");
      conflicts.push({
        kind: "compatibility",
        group: cat.key,
        rows: tooYoung.map((r) => r.row),
        message: `${tooYoung.length} ${cat.label} requests are for age ${ages}, below the safe minimum age (${cat.minAge}+, small parts)`,
        resolution: cat.key === "lego" ? "Routed to a separate LEGO DUPLO purchase (ages 1½+)" : "Routed to the youngest age band; check suitability",
      });
    }
    if (cat.key === "headphones") {
      const wiredRows = rows.filter((r) => r.spec.connectivity === "wired");
      const majority = wiredRows.length > rows.length / 2 ? "wired" : "wireless";
      for (const r of rows) add(`headphones:${r.spec.connectivity ?? majority}`, r);
      const byReq = new Map<string, Set<string>>();
      for (const r of rows) if (r.spec.connectivity) byReq.set(r.requester, (byReq.get(r.requester) ?? new Set()).add(r.spec.connectivity));
      for (const [req, kinds] of byReq) {
        if (kinds.size > 1) {
          const rws = rows.filter((r) => r.requester === req && r.spec.connectivity).map((r) => r.row);
          conflicts.push({ kind: "spec", group: "headphones", rows: rws, message: `${req} asks for both wireless and wired headphones`, resolution: "Kept as two purchasing groups; confirm with the requester" });
        }
      }
    } else if (cat.ageSensitive) {
      const counts = new Map<string, number>();
      for (const r of rows) {
        const b = bandOf(r);
        if (b) counts.set(b.label, (counts.get(b.label) ?? 0) + r.quantity);
      }
      const fallback = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? AGE_BANDS[1].label;
      for (const r of rows) {
        const young = cat.minAge && r.spec.ageMin !== undefined && (r.spec.ageMax ?? r.spec.ageMin) < cat.minAge;
        add(`${cat.key}:${young && cat.key === "lego" ? "duplo" : (bandOf(r)?.label ?? fallback)}`, r);
      }
    } else {
      for (const r of rows) add(cat.key, r);
    }
  }

  const unknown = kept.filter((r) => !r.category);
  const clusters: { tokens: Set<string>; rows: BulkRequest[] }[] = [];
  for (const r of unknown) {
    const t = tokens(r.text);
    const hit = clusters.find((c) => jaccard(c.tokens, t) >= 0.5);
    if (hit) hit.rows.push(r);
    else clusters.push({ tokens: t, rows: [r] });
  }
  clusters.forEach((c, i) => c.rows.forEach((r) => add(`other:${i}`, r)));

  const groups: Group[] = [...buckets].map(([key, rows]) => {
    const [catKey, sub] = key.split(":");
    const cat = CATEGORIES.find((c) => c.key === catKey);
    const caps = new Map<number, number>();
    const uncapped = rows.filter((r) => !r.maxUnitCents);
    for (const r of rows) if (r.maxUnitCents) caps.set(r.maxUnitCents, (caps.get(r.maxUnitCents) ?? 0) + r.quantity);
    const defaultCap = [...caps].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 5000;
    for (const r of uncapped) caps.set(defaultCap, (caps.get(defaultCap) ?? 0) + r.quantity);
    const variants = new Map<string, number>();
    for (const r of rows) variants.set(r.text, (variants.get(r.text) ?? 0) + 1);
    const colors: Record<string, number> = {};
    for (const r of rows) if (r.spec.color) colors[r.spec.color] = (colors[r.spec.color] ?? 0) + r.quantity;
    const ages = rows.filter((r) => r.spec.ageMin !== undefined);
    const deadlines = [...new Set(rows.map((r) => r.deadline).filter((d): d is string => !!d))].sort();
    const band = AGE_BANDS.find((b) => b.label === sub);
    const connectivity = catKey === "headphones" ? (sub as "wireless" | "wired") : undefined;
    const label =
      catKey === "other"
        ? [...variants].sort((a, b) => b[1] - a[1])[0][0]
        : sub === "duplo"
          ? "LEGO DUPLO sets (under 4)"
          : connectivity
            ? `${connectivity === "wireless" ? "Wireless" : "Wired"} headphones`
            : `${cat!.label}${band ? `, ${band.label}` : ""}`;
    const g: Group = {
      key,
      category: cat?.key ?? null,
      label,
      query: catKey === "other" ? label : sub === "duplo" ? "LEGO DUPLO" : connectivity === "wireless" ? "langattomat bluetooth kuulokkeet" : connectivity === "wired" ? "johdolliset kuulokkeet 3,5 mm" : cat!.query,
      is: catKey === "other" ? `the requested item: "${label}"` : sub === "duplo" ? "a genuine LEGO DUPLO set for ages 1½–5" : cat!.is,
      spec: {
        ...(ages.length && { ageMin: Math.min(...ages.map((r) => r.spec.ageMin!)), ageMax: Math.max(...ages.map((r) => r.spec.ageMax ?? r.spec.ageMin!)) }),
        ...(connectivity && { connectivity }),
      },
      units: rows.reduce((n, r) => n + r.quantity, 0),
      rows: rows.length,
      requesters: new Set(rows.map((r) => r.requester)).size,
      capLevels: [...caps].map(([capCents, units]) => ({ capCents, units })).sort((a, b) => a.capCents - b.capCents),
      deadline: deadlines[0] ?? null,
      variants: [...variants].map(([text, count]) => ({ text, count })).sort((a, b) => b.count - a.count),
      colors,
      maxSpendCents: [...caps].reduce((n, [c, u]) => n + c * u, 0),
      requestRows: rows.map((r) => r.row),
    };
    if (caps.size > 1) {
      const levels = g.capLevels.map((l) => `€${(l.capCents / 100).toFixed(0)} × ${l.units}`).join(", ");
      conflicts.push({ kind: "price", group: key, rows: rows.filter((r) => r.maxUnitCents && r.maxUnitCents !== defaultCap).map((r) => r.row), message: `${label}: requesters set different max unit prices (${levels})`, resolution: "Each requester's cap is enforced separately in the optimizer" });
    }
    if (uncapped.length) {
      conflicts.push({ kind: "price", group: key, rows: uncapped.map((r) => r.row), message: `${label}: ${uncapped.length} requests have no max price`, resolution: `Assumed the group's most common cap (€${(defaultCap / 100).toFixed(0)})` });
    }
    if (deadlines.length > 1) {
      conflicts.push({ kind: "deadline", group: key, rows: rows.filter((r) => r.deadline && r.deadline !== deadlines[0]).map((r) => r.row), message: `${label}: deadlines range from ${deadlines[0]} to ${deadlines.at(-1)}`, resolution: `Consolidated order must arrive by the earliest date (${deadlines[0]})` });
    }
    return g;
  });

  groups.sort((a, b) => b.units - a.units);
  const budgets = requests.map((r) => r.budgetCents).filter((b): b is number => !!b);
  const budgetCents = budgets.length ? Math.max(...budgets) : null;
  const maxSpendCents = groups.reduce((n, g) => n + g.maxSpendCents, 0);
  if (budgetCents && maxSpendCents > budgetCents) {
    conflicts.push({ kind: "budget", rows: [], message: `Requested demand at max prices (€${(maxSpendCents / 100).toFixed(0)}) exceeds the organization budget (€${(budgetCents / 100).toFixed(0)})`, resolution: "The optimizer maximizes fulfilled requests within the budget" });
  }
  return {
    groups,
    duplicates,
    conflicts,
    review,
    totals: {
      requests: requests.length,
      kept: kept.length,
      units: groups.reduce((n, g) => n + g.units, 0),
      duplicateUnits: duplicates.reduce((n, d) => n + d.units, 0),
      requesters: new Set(kept.map((r) => r.requester)).size,
      groups: groups.length,
      maxSpendCents,
      budgetCents,
    },
  };
}

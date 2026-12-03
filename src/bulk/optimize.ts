import highsLoader from "highs";
import { SHIPPING } from "../shipping";
import type { Group } from "./resolve";
import type { BulkOffer } from "./source";

export type Tier = { minUnits: number; pct: number };

export type SupplierTerms = {
  shop: string;
  parcelFeeCents: number;
  freeOverCents: number | null;
  unitsPerParcel: number;
  minOrderCents: number;
  maxUnits: number | null;
  skuCapacity: number;
  useListedStock: boolean;
  tiers: Tier[];
  feeSource: "published" | "estimated";
};

export type OptimizeOptions = { budgetCents: number | null; maxProductsPerGroup: number; handlingCents: number; terms: SupplierTerms[] };

const B2B: Record<string, Pick<SupplierTerms, "minOrderCents" | "maxUnits" | "skuCapacity" | "tiers">> = {
  "Verkkokauppa.com": { minOrderCents: 0, maxUnits: null, skuCapacity: 120, tiers: [{ minUnits: 50, pct: 4 }, { minUnits: 150, pct: 7 }] },
  Prisma: { minOrderCents: 0, maxUnits: null, skuCapacity: 100, tiers: [{ minUnits: 40, pct: 3 }] },
  Gigantti: { minOrderCents: 100000, maxUnits: null, skuCapacity: 150, tiers: [{ minUnits: 100, pct: 8 }] },
  Stockmann: { minOrderCents: 50000, maxUnits: null, skuCapacity: 60, tiers: [{ minUnits: 30, pct: 5 }] },
  "Kärkkäinen": { minOrderCents: 0, maxUnits: 120, skuCapacity: 40, tiers: [] },
};

export function defaultTerms(preset: "retail" | "b2b"): SupplierTerms[] {
  return Object.entries(SHIPPING).map(([shop, s]) => ({
    shop,
    parcelFeeCents: s.feeCents,
    freeOverCents: s.freeOverCents,
    unitsPerParcel: 6,
    feeSource: s.source ? "published" : "estimated",
    ...(preset === "b2b" ? { ...B2B[shop], useListedStock: false } : { minOrderCents: 0, maxUnits: null, skuCapacity: 25, tiers: [], useListedStock: true }),
  }));
}

export const unitsAvailable = (o: BulkOffer, t: SupplierTerms) => (t.useListedStock && o.stockUnits ? o.stockUnits : t.skuCapacity);

type Alloc = { offer: BulkOffer; capCents: number; units: number }[];

export type SupplierResult = {
  shop: string;
  units: number;
  valueCents: number;
  tier: Tier | null;
  discountCents: number;
  parcels: number;
  shippingCents: number;
  freeShipping: boolean;
  handlingCents: number;
  totalCents: number;
  violations: string[];
  lines: { offer: BulkOffer; units: number; lineCents: number }[];
};

export type PlanResult = {
  suppliers: SupplierResult[];
  totalCents: number;
  itemsCents: number;
  discountCents: number;
  shippingCents: number;
  handlingCents: number;
  fulfilled: number;
  demand: number;
  groups: { key: string; label: string; demand: number; fulfilled: number; products: number; short: { capCents: number; units: number }[] }[];
  violations: string[];
};

export function evaluatePlan(alloc: Alloc, groups: Group[], opts: OptimizeOptions): PlanResult {
  const terms = new Map(opts.terms.map((t) => [t.shop, t]));
  const byShop = new Map<string, Alloc>();
  for (const a of alloc) if (a.units > 0) byShop.set(a.offer.shop, [...(byShop.get(a.offer.shop) ?? []), a]);
  const suppliers: SupplierResult[] = [...byShop].map(([shop, items]) => {
    const t = terms.get(shop)!;
    const units = items.reduce((n, a) => n + a.units, 0);
    const valueCents = items.reduce((n, a) => n + a.units * a.offer.priceCents, 0);
    const tier = t.tiers.filter((x) => units >= x.minUnits).sort((a, b) => b.pct - a.pct)[0] ?? null;
    const discountCents = tier ? Math.round((valueCents * tier.pct) / 100) : 0;
    const parcels = Math.ceil(units / t.unitsPerParcel);
    const freeShipping = t.freeOverCents !== null && valueCents - discountCents >= t.freeOverCents;
    const shippingCents = freeShipping ? 0 : parcels * t.parcelFeeCents;
    const violations: string[] = [];
    if (t.minOrderCents && valueCents < t.minOrderCents) violations.push(`${shop} order €${(valueCents / 100).toFixed(2)} is below its €${(t.minOrderCents / 100).toFixed(0)} minimum order, so it would be rejected`);
    if (t.maxUnits && units > t.maxUnits) violations.push(`${shop} can supply at most ${t.maxUnits} units, plan needs ${units}`);
    const lines = new Map<string, { offer: BulkOffer; units: number; lineCents: number }>();
    for (const a of items) {
      const l = lines.get(a.offer.id) ?? { offer: a.offer, units: 0, lineCents: 0 };
      l.units += a.units;
      l.lineCents += a.units * a.offer.priceCents;
      lines.set(a.offer.id, l);
    }
    for (const l of lines.values()) {
      const cap = unitsAvailable(l.offer, t);
      if (l.units > cap) violations.push(`${l.offer.name} at ${shop}: ${l.units} units needed but only ${cap} available`);
    }
    return {
      shop, units, valueCents, tier, discountCents, parcels, shippingCents, freeShipping,
      handlingCents: opts.handlingCents,
      totalCents: valueCents - discountCents + shippingCents + opts.handlingCents,
      violations,
      lines: [...lines.values()].sort((a, b) => b.units - a.units),
    };
  });
  const groupResults = groups.map((g) => {
    const mine = alloc.filter((a) => a.offer.group === g.key && a.units > 0);
    const short = g.capLevels.map((l) => ({ capCents: l.capCents, units: l.units - mine.filter((a) => a.capCents === l.capCents).reduce((n, a) => n + a.units, 0) })).filter((s) => s.units > 0);
    return { key: g.key, label: g.label, demand: g.units, fulfilled: mine.reduce((n, a) => n + a.units, 0), products: new Set(mine.map((a) => a.offer.id)).size, short };
  });
  const sum = (f: (s: SupplierResult) => number) => suppliers.reduce((n, s) => n + f(s), 0);
  const totalCents = sum((s) => s.totalCents);
  const violations = suppliers.flatMap((s) => s.violations);
  if (opts.budgetCents && totalCents > opts.budgetCents) violations.push(`Total €${(totalCents / 100).toFixed(2)} exceeds the €${(opts.budgetCents / 100).toFixed(0)} budget`);
  for (const g of groupResults) if (g.products > opts.maxProductsPerGroup) violations.push(`${g.label}: ${g.products} different products, policy allows ${opts.maxProductsPerGroup}`);
  return {
    suppliers: suppliers.sort((a, b) => b.totalCents - a.totalCents),
    totalCents,
    itemsCents: sum((s) => s.valueCents),
    discountCents: sum((s) => s.discountCents),
    shippingCents: sum((s) => s.shippingCents),
    handlingCents: sum((s) => s.handlingCents),
    fulfilled: groupResults.reduce((n, g) => n + g.fulfilled, 0),
    demand: groupResults.reduce((n, g) => n + g.demand, 0),
    groups: groupResults,
    violations,
  };
}

export function naivePlan(groups: Group[], offers: BulkOffer[], opts: OptimizeOptions): Alloc {
  const terms = new Map(opts.terms.map((t) => [t.shop, t]));
  const left = new Map(offers.map((o) => [o.id, terms.has(o.shop) ? unitsAvailable(o, terms.get(o.shop)!) : 0]));
  const alloc: Alloc = [];
  for (const g of groups) {
    const eligible = offers.filter((o) => o.group === g.key && (!g.deadline || o.arrives <= g.deadline)).sort((a, b) => a.priceCents - b.priceCents);
    const used = new Set<string>();
    for (const level of g.capLevels) {
      let need = level.units;
      for (const o of eligible.filter((x) => x.priceCents <= level.capCents)) {
        if (!used.has(o.id) && used.size >= opts.maxProductsPerGroup) continue;
        const take = Math.min(need, left.get(o.id)!);
        if (take <= 0) continue;
        alloc.push({ offer: o, capCents: level.capCents, units: take });
        used.add(o.id);
        left.set(o.id, left.get(o.id)! - take);
        need -= take;
        if (!need) break;
      }
    }
  }
  return alloc;
}

class Lp {
  rows: string[] = [];
  bounds: string[] = [];
  general: string[] = [];
  binary: string[] = [];
  static expr(terms: [number, string][]) {
    const parts = terms.filter(([c]) => c !== 0).map(([c, v], i) => `${c < 0 ? "-" : i ? "+" : ""} ${Math.abs(c)} ${v}`);
    const out: string[] = [];
    for (let i = 0; i < parts.length; i += 8) out.push(parts.slice(i, i + 8).join(" "));
    return out.join("\n   ") || "0 zero";
  }
  add(name: string, terms: [number, string][], op: "<=" | ">=" | "=", rhs: number) {
    this.rows.push(` ${name}: ${Lp.expr(terms)} ${op} ${rhs}`);
  }
  build(objective: [number, string][]) {
    return [
      "Minimize",
      ` obj: ${Lp.expr(objective)}`,
      "Subject To",
      ...this.rows,
      "Bounds",
      " zero = 0",
      ...this.bounds,
      ...(this.general.length ? ["General", ...this.general.map((v) => ` ${v}`)] : []),
      ...(this.binary.length ? ["Binary", ...this.binary.map((v) => ` ${v}`)] : []),
      "End",
    ].join("\n");
  }
}

export type SolveStats = { status: string; phase1Status: string; variables: number; integerVariables: number; constraints: number; ms: number; objectiveCents: number; evaluatedCents: number };

export async function optimizePurchasing(groups: Group[], allOffers: BulkOffer[], opts: OptimizeOptions) {
  const terms = new Map(opts.terms.map((t) => [t.shop, t]));
  const excluded: { offer: BulkOffer; reason: string }[] = [];
  const offers = allOffers.filter((o) => {
    const g = groups.find((x) => x.key === o.group);
    if (!g || !terms.has(o.shop)) return false;
    if (g.deadline && o.arrives > g.deadline) {
      excluded.push({ offer: o, reason: `arrives ~${o.arrives}, after the ${g.deadline} deadline` });
      return false;
    }
    return true;
  });
  const shops = [...new Set(offers.map((o) => o.shop))];
  const cap = (o: BulkOffer) => unitsAvailable(o, terms.get(o.shop)!);

  const lp = new Lp();
  const x: { o: number; l: number; g: number; v: string }[] = [];
  const shortVars: [number, string][] = [];
  offers.forEach((o, oi) => {
    const gi = groups.findIndex((g) => g.key === o.group);
    groups[gi].capLevels.forEach((level, li) => {
      if (o.priceCents <= level.capCents) {
        const v = `x${oi}_${li}`;
        x.push({ o: oi, l: li, g: gi, v });
        lp.bounds.push(` 0 <= ${v} <= ${Math.min(cap(o), level.units)}`);
        lp.general.push(v);
      }
    });
  });
  groups.forEach((g, gi) =>
    g.capLevels.forEach((level, li) => {
      const s = `s${gi}_${li}`;
      shortVars.push([1, s]);
      lp.bounds.push(` 0 <= ${s} <= ${level.units}`);
      lp.general.push(s);
      lp.add(`dem${gi}_${li}`, [...x.filter((e) => e.g === gi && e.l === li).map((e): [number, string] => [1, e.v]), [1, s]], "=", level.units);
    }),
  );
  offers.forEach((o, oi) => {
    const mine = x.filter((e) => e.o === oi);
    if (!mine.length) return;
    lp.binary.push(`u${oi}`);
    lp.add(`cap${oi}`, [...mine.map((e): [number, string] => [1, e.v]), [-cap(o), `u${oi}`]], "<=", 0);
  });
  groups.forEach((g, gi) => {
    const us = offers.map((o, oi) => (o.group === g.key && x.some((e) => e.o === oi) ? `u${oi}` : null)).filter((v): v is string => !!v);
    if (us.length > opts.maxProductsPerGroup) lp.add(`prod${gi}`, us.map((v): [number, string] => [1, v]), "<=", opts.maxProductsPerGroup);
  });

  const cost: [number, string][] = [];
  shops.forEach((shop, si) => {
    const t = terms.get(shop)!;
    const mine = x.filter((e) => offers[e.o].shop === shop);
    const unitsTerms = mine.map((e): [number, string] => [1, e.v]);
    const valueTerms = mine.map((e): [number, string] => [offers[e.o].priceCents, e.v]);
    const maxUnits = mine.reduce((n, e) => n + Math.min(cap(offers[e.o]), groups[e.g].capLevels[e.l].units), 0);
    const maxValue = mine.reduce((n, e) => n + Math.min(cap(offers[e.o]), groups[e.g].capLevels[e.l].units) * offers[e.o].priceCents, 0);
    lp.binary.push(`y${si}`);
    lp.add(`yu${si}`, [...unitsTerms, [-maxUnits, `y${si}`]], "<=", 0);
    lp.add(`yl${si}`, [...unitsTerms, [-1, `y${si}`]], ">=", 0);
    if (t.minOrderCents) lp.add(`moq${si}`, [...valueTerms, [-t.minOrderCents, `y${si}`]], ">=", 0);
    if (t.maxUnits) lp.add(`mxu${si}`, unitsTerms, "<=", t.maxUnits);
    const discountTerms: [number, string][] = [];
    if (t.tiers.length) {
      t.tiers.forEach((tier, k) => {
        const tv = `t${si}_${k}`;
        const dv = `d${si}_${k}`;
        lp.binary.push(tv);
        lp.bounds.push(` 0 <= ${dv} <= ${maxValue}`);
        lp.add(`tu${si}_${k}`, [...unitsTerms, [-tier.minUnits, tv]], ">=", 0);
        lp.add(`dv${si}_${k}`, [[1, dv], ...valueTerms.map(([c, v]): [number, string] => [-c, v])], "<=", 0);
        lp.add(`dt${si}_${k}`, [[1, dv], [-maxValue, tv]], "<=", 0);
        discountTerms.push([-tier.pct / 100, dv]);
      });
      lp.add(`ts${si}`, t.tiers.map((_, k): [number, string] => [1, `t${si}_${k}`]), "<=", 1);
    }
    const parcels = `p${si}`;
    const maxParcels = Math.ceil(maxUnits / t.unitsPerParcel);
    lp.general.push(parcels);
    lp.bounds.push(` 0 <= ${parcels} <= ${maxParcels}`);
    lp.add(`par${si}`, [[t.unitsPerParcel, parcels], ...unitsTerms.map(([, v]): [number, string] => [-1, v])], ">=", 0);
    cost.push(...valueTerms, ...discountTerms, [opts.handlingCents, `y${si}`]);
    if (t.freeOverCents !== null) {
      const f = `f${si}`;
      const w = `w${si}`;
      lp.binary.push(f);
      lp.bounds.push(` 0 <= ${w} <= ${maxParcels * t.parcelFeeCents}`);
      lp.add(`free${si}`, [...valueTerms, ...discountTerms, [-t.freeOverCents, f]], ">=", 0);
      lp.add(`ship${si}`, [[1, w], [-t.parcelFeeCents, parcels], [maxParcels * t.parcelFeeCents, f]], ">=", 0);
      cost.push([1, w]);
    } else {
      cost.push([t.parcelFeeCents, parcels]);
    }
  });
  if (opts.budgetCents) lp.add("budget", cost, "<=", opts.budgetCents);

  const started = performance.now();
  const solve = async (model: string) => (await highsLoader()).solve(model, { time_limit: 20, mip_rel_gap: 1e-4 });
  const toAlloc = (sol: Awaited<ReturnType<typeof solve>>): Alloc =>
    x
      .map((e) => ({ offer: offers[e.o], capCents: groups[e.g].capLevels[e.l].capCents, units: Math.round(sol.Columns[e.v]?.Primal ?? 0) }))
      .filter((a) => a.units > 0);
  const baseRows = [...lp.rows];

  const phase1 = await solve(lp.build(shortVars));
  const minShort = Math.round(phase1.ObjectiveValue ?? 0);
  lp.add("lexico", shortVars, "<=", minShort);
  const phase2 = await solve(lp.build(cost));
  const optimal = evaluatePlan(toAlloc(phase2), groups, opts);

  const naive = evaluatePlan(naivePlan(groups, offers, opts), groups, opts);
  lp.rows = [...baseRows];
  groups.forEach((g, gi) => {
    const naiveShort = g.units - naive.groups[gi].fulfilled;
    lp.add(`same${gi}`, shortVars.filter(([, v]) => v.startsWith(`s${gi}_`)), "<=", naiveShort);
  });
  const phase3 = await solve(lp.build(cost));
  const sameCoverage = evaluatePlan(toAlloc(phase3), groups, opts);
  const ms = Math.round(performance.now() - started);
  const stats: SolveStats = {
    status: phase2.Status,
    phase1Status: phase1.Status,
    variables: Object.keys(phase2.Columns).length,
    integerVariables: lp.general.length + lp.binary.length,
    constraints: lp.rows.length,
    ms,
    objectiveCents: Math.round(phase2.ObjectiveValue ?? 0),
    evaluatedCents: optimal.totalCents,
  };
  return { optimal, naive, sameCoverage, stats, excluded, insights: explain(optimal, naive, sameCoverage, opts) };
}

function explain(opt: PlanResult, naive: PlanResult, same: PlanResult, opts: OptimizeOptions) {
  const out: string[] = [];
  const euro = (c: number) => `€${(c / 100).toFixed(2)}`;
  const meaningful = (saving: number, base: number) => saving >= 1000 || saving >= base * 0.005;
  if (meaningful(naive.totalCents - same.totalCents, naive.totalCents)) {
    out.push(`Same ${naive.fulfilled} gifts as the cheapest-supplier plan, but ${euro(naive.totalCents - same.totalCents)} cheaper (${euro(same.totalCents)} vs ${euro(naive.totalCents)}) once shipping, discounts and minimum orders are counted`);
  }
  if (opt.fulfilled > naive.fulfilled) out.push(`Fills ${opt.fulfilled - naive.fulfilled} more requests than the cheapest-supplier plan (${opt.fulfilled} vs ${naive.fulfilled}) by spreading demand across suppliers' capacity`);
  const naiveShops = new Map(naive.suppliers.map((s) => [s.shop, s]));
  const optShops = new Map(opt.suppliers.map((s) => [s.shop, s]));
  for (const s of opt.suppliers) {
    if (s.tier) out.push(`Consolidated ${s.units} units at ${s.shop} to unlock its ${s.tier.pct}% volume discount (≥${s.tier.minUnits} units): −${euro(s.discountCents)}`);
    if (s.freeShipping) out.push(`${s.shop} order passes the free-delivery threshold, so ${s.parcels} parcels ship free`);
  }
  for (const [shop, n] of naiveShops) {
    if (!optShops.has(shop)) out.push(`Dropped ${shop}: the cheapest-item plan sends ${n.units} units there for ${euro(n.totalCents)}${n.violations.length ? ` (${n.violations[0]})` : ", which is more expensive once shipping and handling are counted"}`);
  }
  const shortTotal = opt.demand - opt.fulfilled;
  if (shortTotal > 0) out.push(`${shortTotal} of ${opt.demand} requests can't be filled${opts.budgetCents ? " within the budget and" : ""} with available stock, price caps and deadlines; see the shortfall per group`);
  if (naive.violations.length) out.push(`The cheapest-supplier plan is not executable: ${naive.violations.length} rule violation${naive.violations.length === 1 ? "" : "s"}`);
  return out;
}

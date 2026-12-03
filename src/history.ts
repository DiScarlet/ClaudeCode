import { writeJson } from "./jsonfile";
import { readWithSchema, search } from "./keenable";

export type PricePoint = { at: string; priceCents: number };

export type MarketHistory = {
  source: string;
  url: string;
  low3mCents: number | null;
  high3mCents: number | null;
  marketLowCents: number | null;
  note?: string;
};

export type Verdict = "great" | "fair" | "high" | "fake_discount" | "unknown";

export type Deal = {
  verdict: Verdict;
  label: string;
  confidence: "high" | "medium" | "low";
  refLowCents: number | null;
  marketLowCents: number | null;
  sources: { name: string; url?: string; detail: string }[];
};

const FILE = "data/price-history.json";
const file = Bun.file(FILE);
const observed: Record<string, PricePoint[]> = (await file.exists()) ? await file.json() : {};

const key = (url: string) => url.replace(/^https?:\/\/(www\.)?/, "").replace(/[?#].*$/, "");

export async function recordPrice(url: string, priceCents: number) {
  const list = (observed[key(url)] ??= []);
  const last = list.at(-1);
  if (last && last.priceCents === priceCents && Date.now() - Date.parse(last.at) < 6 * 3600_000) return;
  list.push({ at: new Date().toISOString(), priceCents });
  await writeJson(FILE, observed);
}

export const priceHistory = (url: string) => observed[key(url)] ?? [];

const COMPARISON_SITES = [
  { site: "hinta.fi", name: "hinta.fi", productPath: /hinta\.fi\/\d+\// },
  { site: "hintaopas.fi", name: "Hintaopas", productPath: /hintaopas\.fi\/product\.php\?p=\d+/ },
];

const historySchema = (product: string) => ({
  type: "object",
  properties: {
    same_product: {
      type: "boolean",
      description: `true only if this page is about exactly this product (same model/set number, not a variant or bundle): "${product}"`,
    },
    current_lowest_price_eur: { type: "number", description: "lowest current price across shops listed, 0 if not shown" },
    lowest_price_3_months_eur: { type: "number", description: "lowest price in the last 3 months / 90 days, 0 if not shown" },
    highest_price_3_months_eur: { type: "number", description: "highest price in the last 3 months, 0 if not shown" },
    history_text: { type: "string", description: "verbatim text describing the price trend or history" },
  },
  required: ["same_product"],
});

type HistoryExtract = {
  same_product: boolean;
  current_lowest_price_eur?: number;
  lowest_price_3_months_eur?: number;
  highest_price_3_months_eur?: number;
  history_text?: string;
};

const cents = (eur?: number) => (eur && eur > 0 ? Math.round(eur * 100) : null);

export async function marketHistory(productName: string): Promise<MarketHistory[]> {
  const pages = await Promise.all(
    COMPARISON_SITES.map(async (c) => {
      const hit = (await search(productName, 4, c.site).catch(() => [])).find((h) => c.productPath.test(h.url));
      return hit ? { c, url: hit.url } : null;
    }),
  );
  const found = pages.filter((p) => p !== null);
  if (!found.length) return [];
  const read = await readWithSchema<HistoryExtract>(found.map((f) => f.url), historySchema(productName)).catch(() => []);
  return read.flatMap((p, i) => {
    const s = p.structured;
    if (!s?.same_product) return [];
    const h = {
      source: found[i].c.name,
      url: p.url,
      low3mCents: cents(s.lowest_price_3_months_eur),
      high3mCents: cents(s.highest_price_3_months_eur),
      marketLowCents: cents(s.current_lowest_price_eur),
      note: s.history_text?.slice(0, 160) || undefined,
    };
    return h.low3mCents || h.marketLowCents ? [h] : [];
  });
}

const euro = (c: number) => `€${(c / 100).toFixed(2)}`;

export function judgeDeal(o: { priceCents: number; wasPriceCents: number | null; low30Cents: number | null; url: string; shop: string }, market: MarketHistory[]): Deal {
  const sources: Deal["sources"] = [];
  const lows: number[] = [];
  for (const m of market) {
    if (m.low3mCents) {
      lows.push(m.low3mCents);
      sources.push({ name: m.source, url: m.url, detail: `3-month low ${euro(m.low3mCents)}${m.high3mCents ? `, high ${euro(m.high3mCents)}` : ""}` });
    } else if (m.marketLowCents) {
      sources.push({ name: m.source, url: m.url, detail: `lowest current price ${euro(m.marketLowCents)}` });
    }
  }
  if (o.low30Cents) {
    lows.push(o.low30Cents);
    sources.push({ name: o.shop, url: o.url, detail: `shop's own 30-day low ${euro(o.low30Cents)}` });
  }
  const seen = priceHistory(o.url).filter((p) => Date.now() - Date.parse(p.at) < 90 * 86400_000);
  if (seen.length > 1) {
    const min = Math.min(...seen.map((p) => p.priceCents));
    lows.push(min);
    sources.push({ name: "Jingle's own tracking", detail: `${seen.length} observations, lowest ${euro(min)}` });
  }
  const marketLows = market.map((m) => m.marketLowCents).filter((c): c is number => !!c);
  const marketLowCents = marketLows.length ? Math.min(...marketLows) : null;
  const refLowCents = lows.length ? Math.min(...lows) : null;
  const independent = new Set(sources.map((s) => s.name)).size;
  const confidence: Deal["confidence"] = independent >= 2 ? "high" : independent === 1 ? "medium" : "low";

  if (!refLowCents) {
    return { verdict: "unknown", label: "No price history found yet", confidence: "low", refLowCents, marketLowCents, sources };
  }
  const ratio = o.priceCents / refLowCents;
  const advertisedDiscount = o.wasPriceCents && o.wasPriceCents > o.priceCents;
  if (advertisedDiscount && ratio > 1.05) {
    return {
      verdict: "fake_discount",
      label: `Fake discount: "was ${euro(o.wasPriceCents!)}", but it sold for ${euro(refLowCents)} recently`,
      confidence, refLowCents, marketLowCents, sources,
    };
  }
  if (ratio <= 1.02) return { verdict: "great", label: `Genuinely good: at its recent low (${euro(refLowCents)})`, confidence, refLowCents, marketLowCents, sources };
  if (ratio <= 1.15) {
    return { verdict: "fair", label: `Fair: ${Math.round((ratio - 1) * 100)}% above its recent low of ${euro(refLowCents)}`, confidence, refLowCents, marketLowCents, sources };
  }
  return { verdict: "high", label: `Overpriced now: it was ${euro(refLowCents)} recently, so watch it`, confidence, refLowCents, marketLowCents, sources };
}

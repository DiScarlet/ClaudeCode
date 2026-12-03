import { writeJson } from "./jsonfile";
import { addRealProducts, canonical, decode, shopFor, SHOPS, type RealProduct } from "./finland";
import { judgeDeal, marketHistory, recordPrice, type Deal } from "./history";
import { readWithSchema, search } from "./keenable";

export type Letter = { kid: string; age?: number; city: string; letter: string };

export type Offer = Pick<RealProduct, "name" | "priceCents" | "image" | "url" | "shop" | "inStock"> & {
  wasPriceCents: number | null;
  low30Cents: number | null;
  deliveryDays: number | null;
};

export type WishResult = {
  wish: string;
  offers: Offer[];
  cheapest: Offer | null;
  alternatives: Offer[];
  medianCents: number;
  offersChecked: number;
  shopsChecked: number;
  deal: Deal | null;
  equivalent: { original: string; reason: string } | null;
};

export type KidCart = { kid: string; city: string; wishes: WishResult[] };

export type SleighOrder = {
  id: string;
  kids: KidCart[];
  totalCents: number;
  medianTotalCents: number;
  savedCents: number;
  feeCents: number;
  itemCount: number;
  unlockedBy?: "fee" | "pass";
  checkoutId?: string;
  checkoutUrl?: string;
  status: "awaiting_payment" | "paid";
  createdAt: string;
};

export const SAMPLE_LETTERS: Letter[] = [
  { kid: "Emma", age: 7, city: "Oslo", letter: "Dear Santa, I want a unicorn plush, a scooter and a bracelet making kit." },
  { kid: "Liam", age: 9, city: "Dublin", letter: "Hi Santa! A remote control monster truck please, and a coding robot." },
  { kid: "Yuki", age: 6, city: "Sapporo", letter: "Santa, I would like a penguin plush toy and a snow sled." },
  { kid: "Mateo", age: 10, city: "Madrid", letter: "Querido Santa: a football and LEGO Technic Mercedes-AMG F1 W14 42171." },
  { kid: "Aisha", age: 8, city: "Nairobi", letter: "Dear Santa, a telescope for kids and a crystal growing science kit." },
  { kid: "Noah", age: 5, city: "Toronto", letter: "SANTA!!! a dinosaur toy and a LEGO fire truck." },
  { kid: "Sofia", age: 11, city: "Rome", letter: "Ciao Santa, I want kids headphones and an instant camera." },
  { kid: "Oliver", age: 7, city: "London", letter: "Dear Father Christmas, a BRIO train set and a LEGO castle." },
  { kid: "Mia", age: 6, city: "Berlin", letter: "Lieber Weihnachtsmann, a play kitchen and a Barbie doll please." },
  { kid: "Lucas", age: 12, city: "São Paulo", letter: "Santa, a Pokemon elite trainer box and a skateboard." },
  { kid: "Freya", age: 4, city: "Reykjavik", letter: "Santa, a Moomin plush and a jigsaw puzzle." },
  { kid: "Arjun", age: 9, city: "Mumbai", letter: "Dear Santa, a keyboard piano for kids and a board game for the family." },
];

const SITES = SHOPS.map((s) => `site:${s.domain}`).join(" ");
const FEE_RATE = 0.1;
const MIN_FEE_CENTS = 100;
const CACHE_FILE = "data/wish-cache.json";
const CACHE_TTL_MS = 12 * 3600_000;
const cacheFile = Bun.file(CACHE_FILE);
const cache: Record<string, { at: number; result: WishResult }> = (await cacheFile.exists()) ? await cacheFile.json() : {};
const saveCache = () => writeJson(CACHE_FILE, cache);

export function splitWishes(letter: string): string[] {
  const body = letter.replace(/^[^,!:]*\b(santa|christmas|weihnachtsmann|claus)\b[^,!:]*[,!:]+/i, "");
  return body
    .split(/,|;|\.(?!\d)|!|\n|\band\b|\balso\b/i)
    .map((w) =>
      w
        .replace(/[()]/g, "")
        .trim()
        .replace(/^(i want|i would like|i'd like|please|can i have)\s+/i, "")
        .replace(/\s+please$/i, "")
        .replace(/^(an?|some|the)\s+/i, ""),
    )
    .filter((w) => w.replace(/\b(please|i|want|would|like|to|the)\b/gi, "").trim().length > 2);
}

export const offerProps = {
  is_product_page: { type: "boolean", description: "true only if this page sells one specific product" },
  name: { type: "string" },
  brand: { type: "string" },
  price_eur: { type: "number", description: "current selling price in euros incl. VAT; 0 if not shown" },
  was_price_eur: { type: "number", description: "crossed-out previous/regular price if the page shows a discount, else 0" },
  lowest_price_30d_eur: { type: "number", description: "the shop's stated lowest price in the last 30 days (alin hinta 30 päivän aikana), else 0" },
  in_stock: { type: "boolean", description: "true if it can be ordered online for delivery now" },
  delivery_days: { type: "number", description: "estimated delivery time in working days as stated on the page, else 0" },
  age: { type: "string", description: "recommended age, e.g. '8+'" },
  theme: { type: "string", description: "product line / theme, e.g. 'LEGO Technic', 'Barbie Dreamtopia'" },
  pieces: { type: "number", description: "piece count for building sets, else 0" },
  stock_units: { type: "number", description: "units in stock for online orders if the page states a number (e.g. 'yli 10 kpl' → 10, '5 kpl' → 5), else 0" },
};

const offerSchema = (wish: string) => ({
  type: "object",
  properties: {
    ...offerProps,
    matches_wish: {
      type: "boolean",
      description: `true only if this product IS the kind of item a child asked for with: "${wish}". It must be the real thing, not an accessory, miniature, fingerboard, LEGO model, book, costume or a different product that merely shares a theme or word.`,
    },
  },
  required: ["is_product_page", "matches_wish", "name", "price_eur"],
});

const equivalentSchema = (wish: string, o: Extract) => ({
  type: "object",
  properties: {
    ...offerProps,
    matches_wish: {
      type: "boolean",
      description: `true only if BOTH hold: (1) it IS the kind of item a child asked for with "${wish}" (not a book, accessory, LEGO model or different product type); (2) it is a genuinely equivalent gift for "${o.name}": same kind of product${o.theme ? `, same or very similar line (${o.theme})` : ""}${o.age ? `, suitable for age ${o.age} (±2 years)` : ""}${o.pieces ? `, roughly ${o.pieces} pieces (±35%)` : ""}, priced within ±40% of €${o.price_eur}. Not the same product itself.`,
    },
  },
  required: ["is_product_page", "matches_wish", "name", "price_eur"],
});

export type Extract = {
  is_product_page: boolean;
  stock_units?: number;
  matches_wish: boolean;
  name: string;
  brand?: string;
  price_eur: number;
  was_price_eur?: number;
  lowest_price_30d_eur?: number;
  in_stock?: boolean;
  delivery_days?: number;
  age?: string;
  theme?: string;
  pieces?: number;
};

const cents = (eur?: number) => (eur && eur > 0 ? Math.round(eur * 100) : null);

async function readOffers(query: string, schema: object) {
  const hits = await search(`${query} ${SITES}`, 12);
  const leads = [
    ...new Map(
      hits
        .map((h) => ({ url: h.url.replace(/\/(review|questions|reviews)$/, ""), shop: shopFor(h.url) }))
        .filter((l) => l.shop && l.shop.productPath.test(l.url.replace(/[?#].*$/, "")))
        .map((l) => [canonical(l.url).replace(/\/(fi|en)\//, "/"), l]),
    ).values(),
  ].slice(0, 8);
  const pages = leads.length ? await readWithSchema<Extract>(leads.map((l) => l.url), schema, { images: 2 }) : [];
  return pages.flatMap((p, i) => {
    const s = p.structured;
    if (!s?.is_product_page || !s.matches_wish || !(s.price_eur > 0)) return [];
    return [{ s, url: p.url, shop: leads[i].shop!.name, image: p.image ?? p.images?.[0]?.url ?? null }];
  });
}

type Read = Awaited<ReturnType<typeof readOffers>>[number];

const toOffer = ({ s, url, shop, image }: Read): Offer => ({
  name: decode(s.name)!,
  priceCents: Math.round(s.price_eur * 100),
  image,
  url,
  shop,
  inStock: s.in_stock ?? null,
  wasPriceCents: cents(s.was_price_eur),
  low30Cents: cents(s.lowest_price_30d_eur),
  deliveryDays: s.delivery_days && s.delivery_days > 0 ? s.delivery_days : null,
});

const buyable = (r: Read) => r.s.in_stock !== false && !!r.image;

export async function priceHunt(wish: string): Promise<WishResult> {
  const key = wish.toLowerCase();
  const hit = cache[key];
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.result;

  const matches = await readOffers(`${wish} toy`, offerSchema(wish));
  let offers = matches.filter(buyable).map(toOffer);
  let equivalent: WishResult["equivalent"] = null;

  const soldOut = matches.find((m) => m.s.in_stock === false);
  if (!offers.length && soldOut) {
    const o = soldOut.s;
    const alts = await readOffers([wish, o.theme ?? o.brand, o.age].filter(Boolean).join(" "), equivalentSchema(wish, o));
    const [lo, hi] = [o.price_eur * 0.6, o.price_eur * 1.4];
    offers = alts.filter((a) => buyable(a) && a.s.price_eur >= lo && a.s.price_eur <= hi).map(toOffer);
    if (offers.length) {
      equivalent = {
        original: decode(o.name)!,
        reason: `"${decode(o.name)}" is sold out, so Jingle picked an equivalent${o.theme ? ` from ${o.theme}` : ""}${o.age ? ` for age ${o.age}` : ""} at a similar price`,
      };
    }
  }

  offers.sort((a, b) => a.priceCents - b.priceCents);
  const mid = offers.length >> 1;
  const medianCents = offers.length
    ? offers.length % 2
      ? offers[mid].priceCents
      : Math.round((offers[mid - 1].priceCents + offers[mid].priceCents) / 2)
    : 0;
  await Promise.all(offers.map((o) => recordPrice(o.url, o.priceCents)));
  const cheapest = offers[0] ?? null;
  const deal = cheapest ? judgeDeal(cheapest, await marketHistory(cheapest.name).catch(() => [])) : null;

  const result: WishResult = {
    wish,
    offers,
    cheapest,
    alternatives: offers.slice(1, 5),
    medianCents,
    offersChecked: matches.length,
    shopsChecked: new Set(matches.map((m) => m.shop)).size,
    deal,
    equivalent,
  };
  if (offers.length) {
    cache[key] = { at: Date.now(), result };
    await saveCache();
    await addRealProducts(offers);
  }
  return result;
}

export type ElfJob = {
  id: string;
  running: boolean;
  unlocked: boolean;
  log: string[];
  kids: KidCart[];
  wishesDone: number;
  wishesTotal: number;
  orderId?: string;
  error?: string;
};

async function pool<T>(items: T[], width: number, fn: (item: T) => Promise<void>) {
  let next = 0;
  await Promise.all(Array.from({ length: width }, async () => { while (next < items.length) await fn(items[next++]); }));
}

export function totals(kids: KidCart[]) {
  const found = kids.flatMap((k) => k.wishes).filter((w) => w.cheapest);
  const totalCents = found.reduce((n, w) => n + w.cheapest!.priceCents, 0);
  const medianTotalCents = found.reduce((n, w) => n + w.medianCents, 0);
  const savedCents = medianTotalCents - totalCents;
  return {
    itemCount: found.length,
    totalCents,
    medianTotalCents,
    savedCents,
    feeCents: Math.max(MIN_FEE_CENTS, Math.round(savedCents * FEE_RATE)),
  };
}

const VERDICT_ICON = { great: "🟢", fair: "🟡", high: "🔴", fake_discount: "⚠️", unknown: "⚪" } as const;

export async function runElfJob(job: ElfJob, letters: Letter[]) {
  const euro = (c: number) => `€${(c / 100).toFixed(2)}`;
  job.kids = letters.map((l) => ({ kid: l.kid, city: l.city, wishes: [] }));
  const tasks = letters.flatMap((l, k) => splitWishes(l.letter).map((wish) => ({ k, wish, kid: l.kid })));
  job.wishesTotal = tasks.length;
  job.log.push(`🧝 Jingle grabs ${letters.length} letters: ${tasks.length} wishes to price-hunt across ${SHOPS.length} Finnish shops.`);
  await pool(tasks, 5, async ({ k, wish, kid }) => {
    try {
      const r = await priceHunt(wish);
      job.kids[k].wishes.push(r);
      const c = r.cheapest;
      job.log.push(
        !c
          ? `🔎 ${kid}: "${wish}": no in-stock match in Finnish shops`
          : job.unlocked
            ? `🛒 ${kid}: "${wish}" → ${c.name} at ${c.shop}, ${euro(c.priceCents)} (cheapest of ${r.offers.length}) ${VERDICT_ICON[r.deal?.verdict ?? "unknown"]}${r.equivalent ? " ♻️ equivalent" : ""}`
            : `🛒 ${kid}: "${wish}" → ${c.name} (${r.offers.length} offers compared) 🔒`,
      );
    } catch (e) {
      job.kids[k].wishes.push({ wish, offers: [], cheapest: null, alternatives: [], medianCents: 0, offersChecked: 0, shopsChecked: 0, deal: null, equivalent: null });
      job.log.push(`❌ ${kid}: "${wish}" failed: ${(e as Error).message.slice(0, 120)}`);
    }
    job.wishesDone++;
  });
  const t = totals(job.kids);
  job.log.push(`💰 Done! ${t.itemCount} gifts found, ${euro(t.savedCents)} below the median offer.`);
}

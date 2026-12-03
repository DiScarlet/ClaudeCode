import { writeJson } from "./jsonfile";
import { readWithSchema, search } from "./keenable";

export type RealProduct = {
  id: string;
  name: string;
  brand?: string;
  priceCents: number;
  inStock: boolean | null;
  age?: string;
  description?: string;
  image: string | null;
  url: string;
  shop: string;
  category: string;
  emoji: string;
};

export const SHOPS: { domain: string; name: string; productPath: RegExp }[] = [
  { domain: "verkkokauppa.com", name: "Verkkokauppa.com", productPath: /\/product\/\d+/ },
  { domain: "prisma.fi", name: "Prisma", productPath: /\/tuotteet\/\d+/ },
  { domain: "gigantti.fi", name: "Gigantti", productPath: /\/product\/.+\/\d+$/ },
  { domain: "stockmann.com", name: "Stockmann", productPath: /\/\d+\.html$/ },
  { domain: "karkkainen.com", name: "Kärkkäinen", productPath: /\/(verkkokauppa|en)\/[^/?]+-[^/?]+$/ },
];

export const shopFor = (url: string) => SHOPS.find((s) => new URL(url).hostname.replace(/^www\./, "").endsWith(s.domain));

const QUERIES = [
  { q: "LEGO rakennussarja", category: "Building", emoji: "🧱" },
  { q: "pehmolelu", category: "Plush", emoji: "🧸" },
  { q: "nukke Barbie", category: "Dolls", emoji: "👸" },
  { q: "kauko-ohjattava auto", category: "Vehicles", emoji: "🏎️" },
  { q: "BRIO puinen junarata lelu", category: "Vehicles", emoji: "🚂" },
  { q: "lautapeli perhepeli", category: "Games", emoji: "🎲" },
  { q: "palapeli lapsille", category: "Games", emoji: "🧩" },
  { q: "Pokemon kortit", category: "Games", emoji: "🃏" },
  { q: "potkulauta lapsille", category: "Outdoor", emoji: "🛴" },
  { q: "pulkka liukuri", category: "Outdoor", emoji: "🛷" },
  { q: "Nintendo Switch peli", category: "Electronics", emoji: "🎮" },
  { q: "robotti lelu ohjelmointi", category: "STEM", emoji: "🤖" },
  { q: "askartelusetti lapsille", category: "Creative", emoji: "🎨" },
  { q: "dinosaurus lelu", category: "Action", emoji: "🦖" },
  { q: "leikkikeittiö", category: "Pretend", emoji: "🍳" },
];

const SCHEMA = {
  type: "object",
  properties: {
    is_product_page: { type: "boolean", description: "true only if this page sells one specific product" },
    is_kids_gift: {
      type: "boolean",
      description: "true only if the product is a toy, game, plush, LEGO/building set, kids' sports gear or other gift meant for children; false for appliances, webcams, clothing, car electronics etc.",
    },
    name: { type: "string", description: "product name as shown" },
    brand: { type: "string" },
    price_eur: { type: "number", description: "current selling price in euros incl. VAT, e.g. 24.99; 0 if not shown" },
    in_stock: { type: "boolean" },
    age: { type: "string", description: "recommended age, e.g. '6+'" },
    short_description_en: { type: "string", description: "one short sentence in English describing the toy" },
  },
  required: ["is_product_page", "is_kids_gift", "name", "price_eur"],
};

type Extracted = {
  is_product_page: boolean;
  is_kids_gift: boolean;
  name: string;
  brand?: string;
  price_eur: number;
  in_stock?: boolean;
  age?: string;
  short_description_en?: string;
};

const ENTITIES: Record<string, string> = { amp: "&", quot: '"', apos: "'", auml: "ä", ouml: "ö", aring: "å", Auml: "Ä", Ouml: "Ö", Aring: "Å", nbsp: " " };
export const decode = (s?: string) =>
  s?.replace(/&(#\d+|[a-zA-Z]+);/g, (m, e: string) => (e[0] === "#" ? String.fromCodePoint(Number(e.slice(1))) : (ENTITIES[e] ?? m)));

const FILE = "data/finnish.json";
const file = Bun.file(FILE);

export const finland: { products: RealProduct[]; scrapedAt: string | null } = (await file.exists())
  ? await file.json()
  : { products: [], scrapedAt: null };

export const scrapeStatus = { running: false, phase: "idle", done: 0, total: 0, error: null as string | null };

async function pool<T, R>(items: T[], width: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: width }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

export const canonical = (url: string) => url.replace(/^https?:\/\/(www\.)?/, "").replace(/[?#].*$/, "");

const save = () => writeJson(FILE, finland, true);

export async function addRealProducts(offers: Pick<RealProduct, "name" | "priceCents" | "image" | "url" | "shop" | "inStock">[]) {
  const known = new Set(finland.products.map((p) => p.id));
  for (const o of offers) {
    const id = canonical(o.url);
    if (known.has(id)) continue;
    known.add(id);
    finland.products.push({ ...o, id, category: "Elf finds", emoji: "🎁" });
  }
  await save();
}

export async function scrapeFinnishShops(perQuery = 2) {
  if (scrapeStatus.running) return;
  Object.assign(scrapeStatus, { running: true, phase: "searching", done: 0, error: null });
  try {
    const jobs = QUERIES.flatMap((query) => SHOPS.map((shop) => ({ query, shop })));
    scrapeStatus.total = jobs.length;
    const leads = new Map<string, { url: string; shop: string; category: string; emoji: string }>();
    await pool(jobs, 4, async ({ query, shop }) => {
      const hits = await search(query.q, 6, shop.domain).catch(() => []);
      hits
        .filter((h) => shop.productPath.test(h.url.replace(/[?#].*$/, "")))
        .slice(0, perQuery)
        .forEach((h) => leads.set(canonical(h.url), { url: h.url, shop: shop.name, category: query.category, emoji: query.emoji }));
      scrapeStatus.done++;
    });

    const list = [...leads.values()];
    const batches = Array.from({ length: Math.ceil(list.length / 10) }, (_, i) => list.slice(i * 10, i * 10 + 10));
    Object.assign(scrapeStatus, { phase: "reading product pages", done: 0, total: list.length });
    const products: RealProduct[] = [];
    await pool(batches, 3, async (batch) => {
      const pages = await readWithSchema<Extracted>(batch.map((l) => l.url), SCHEMA, { images: 3 }).catch((e: Error) => {
        console.error("finland fetch batch failed:", e.message);
        return [];
      });
      pages.forEach((page, i) => {
        const lead = batch[i];
        const s = page.structured;
        if (lead && s?.is_product_page && s.is_kids_gift && s.price_eur > 0 && s.name) {
          products.push({
            id: canonical(page.url),
            name: decode(s.name)!,
            brand: decode(s.brand),
            priceCents: Math.round(s.price_eur * 100),
            inStock: s.in_stock ?? null,
            age: s.age,
            description: decode(s.short_description_en),
            image: page.image ?? page.images?.[0]?.url ?? null,
            url: page.url,
            shop: lead.shop,
            category: lead.category,
            emoji: lead.emoji,
          });
        }
      });
      scrapeStatus.done += batch.length;
    });

    const unique = [...new Map(products.map((p) => [p.id, p])).values()];
    if (unique.length === 0) throw new Error("Keenable returned no readable product pages");
    const elfFinds = finland.products.filter((p) => p.category === "Elf finds" && !unique.some((u) => u.id === p.id));
    finland.products = [...unique, ...elfFinds];
    finland.scrapedAt = new Date().toISOString();
    await save();
    scrapeStatus.phase = `done: ${unique.length} real products`;
  } catch (e) {
    scrapeStatus.error = (e as Error).message;
    scrapeStatus.phase = "failed";
  } finally {
    scrapeStatus.running = false;
  }
}

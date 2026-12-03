import { offerProps, type Extract } from "../elf";
import { canonical, decode, SHOPS } from "../finland";
import { writeJson } from "../jsonfile";
import { readWithSchema, search } from "../keenable";
import { arrivalDate } from "../shipping";
import type { Group } from "./resolve";

export type BulkOffer = {
  id: string;
  group: string;
  shop: string;
  name: string;
  url: string;
  image: string | null;
  priceCents: number;
  stockUnits: number | null;
  deliveryDays: number | null;
  arrives: string;
};

const FILE = "data/bulk-offers.json";
const TTL_MS = 12 * 3600_000;
const LEADS_PER_SHOP = 4;
const file = Bun.file(FILE);
const cache: Record<string, { at: number; offers: BulkOffer[] }> = (await file.exists()) ? await file.json() : {};

const groupSchema = (g: Group) => {
  const age = g.spec.ageMax !== undefined ? ` and its recommended minimum age is at most ${g.spec.ageMax} years (e.g. a 6+ or 7+ product suits ages ${g.spec.ageMin}–${g.spec.ageMax})` : "";
  const conn = g.spec.connectivity ? ` It must be ${g.spec.connectivity === "wireless" ? "wireless (Bluetooth)" : "wired (cable, no Bluetooth)"}.` : "";
  return {
    type: "object",
    properties: {
      ...offerProps,
      matches_wish: {
        type: "boolean",
        description: `true only if this product is ${g.is}${age}, sold as a single item (not a multipack, bundle, spare part or accessory).${conn}`,
      },
    },
    required: ["is_product_page", "matches_wish", "name", "price_eur"],
  };
};

export async function sourceGroup(g: Group): Promise<BulkOffer[]> {
  const key = `${g.key}|${g.query}|${g.spec.ageMin ?? ""}-${g.spec.ageMax ?? ""}`;
  const hit = cache[key];
  if (hit && Date.now() - hit.at < TTL_MS) return hit.offers.map((o) => ({ ...o, group: g.key }));

  const maxCap = Math.max(...g.capLevels.map((l) => l.capCents));
  const query = `${g.query} alle ${Math.ceil(maxCap / 100)} €`;
  const perShop = await Promise.all(
    SHOPS.map(async (shop) =>
      (await search(query, 8, shop.domain).catch(() => []))
        .map((h) => ({ url: h.url.replace(/\/(review|questions|reviews)$/, ""), shop }))
        .filter((l) => l.shop.productPath.test(l.url.replace(/[?#].*$/, "")))
        .slice(0, LEADS_PER_SHOP),
    ),
  );
  const leads = [...new Map(perShop.flat().map((l) => [canonical(l.url).replace(/\/(fi|en)\//, "/"), l])).values()];
  const batches = Array.from({ length: Math.ceil(leads.length / 10) }, (_, i) => leads.slice(i * 10, i * 10 + 10));
  const pages = (await Promise.all(batches.map((b) => readWithSchema<Extract>(b.map((l) => l.url), groupSchema(g), { images: 2 }).catch(() => [])))).flat();

  const offers = pages.flatMap((p, i): BulkOffer[] => {
    const s = p.structured;
    const image = p.image ?? p.images?.[0]?.url ?? null;
    const priceCents = s ? Math.round(s.price_eur * 100) : 0;
    if (!s?.is_product_page || !s.matches_wish || !priceCents || priceCents > maxCap || s.in_stock === false || !image) return [];
    const shop = leads[i].shop.name;
    const deliveryDays = s.delivery_days && s.delivery_days > 0 ? s.delivery_days : null;
    return [{
      id: "",
      group: g.key,
      shop,
      name: decode(s.name)!,
      url: p.url,
      image,
      priceCents,
      stockUnits: s.stock_units && s.stock_units > 0 ? Math.round(s.stock_units) : null,
      deliveryDays,
      arrives: arrivalDate(shop, deliveryDays),
    }];
  });
  offers.forEach((o, i) => (o.id = `${g.key}#${i}`));
  cache[key] = { at: Date.now(), offers };
  await writeJson(FILE, cache);
  return offers;
}

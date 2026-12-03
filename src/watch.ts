import { writeJson } from "./jsonfile";
import { priceHistory, recordPrice, type PricePoint } from "./history";
import { readWithSchema } from "./keenable";

export type Watch = {
  id: string;
  passId: string;
  wish: string;
  name: string;
  shop: string;
  url: string;
  image: string | null;
  startCents: number;
  targetCents: number | null;
  lastCents: number;
  inStock: boolean | null;
  checkedAt: string;
  alerts: { at: string; kind: "drop" | "target" | "rise" | "stock"; message: string }[];
};

const FILE = "data/watches.json";
const file = Bun.file(FILE);
export const watches: Record<string, Watch> = (await file.exists()) ? await file.json() : {};
const save = () => writeJson(FILE, watches, true);

export const watchStatus = { checking: false, lastRun: null as string | null };

const SCHEMA = {
  type: "object",
  properties: {
    price_eur: { type: "number", description: "current selling price in euros incl. VAT; 0 if not shown" },
    in_stock: { type: "boolean", description: "true if it can be ordered online now" },
  },
  required: ["price_eur"],
};

const euro = (c: number) => `€${(c / 100).toFixed(2)}`;

export async function addWatch(w: Omit<Watch, "id" | "lastCents" | "checkedAt" | "alerts" | "inStock">) {
  const existing = Object.values(watches).find((x) => x.passId === w.passId && x.url === w.url);
  if (existing) return existing;
  const watch: Watch = { ...w, id: crypto.randomUUID().slice(0, 8), lastCents: w.startCents, inStock: true, checkedAt: new Date().toISOString(), alerts: [] };
  watches[watch.id] = watch;
  await save();
  return watch;
}

export async function removeWatch(id: string, passId: string) {
  if (watches[id]?.passId !== passId) return false;
  delete watches[id];
  await save();
  return true;
}

export async function checkWatches(filter: (w: Watch) => boolean = () => true) {
  if (watchStatus.checking) return;
  watchStatus.checking = true;
  try {
    const list = Object.values(watches).filter(filter);
    for (let i = 0; i < list.length; i += 10) {
      const batch = list.slice(i, i + 10);
      const pages = await readWithSchema<{ price_eur: number; in_stock?: boolean }>(batch.map((w) => w.url), SCHEMA, { maxAgeHours: 0 }).catch(
        (e: Error) => {
          console.error("watch check failed:", e.message);
          return [];
        },
      );
      pages.forEach((p, j) => {
        const w = batch[j];
        const s = p.structured;
        if (!w || !s) return;
        const now = new Date().toISOString();
        const price = s.price_eur > 0 ? Math.round(s.price_eur * 100) : null;
        if (price !== null) {
          recordPrice(w.url, price);
          if (price < w.lastCents) w.alerts.unshift({ at: now, kind: "drop", message: `📉 Dropped ${euro(w.lastCents)} → ${euro(price)} at ${w.shop}` });
          if (price > w.lastCents) w.alerts.unshift({ at: now, kind: "rise", message: `📈 Went up ${euro(w.lastCents)} → ${euro(price)}` });
          if (w.targetCents && price <= w.targetCents && w.lastCents > w.targetCents && s.in_stock !== false) {
            w.alerts.unshift({ at: now, kind: "target", message: `🎯 Target ${euro(w.targetCents)} reached. Buy now!` });
          }
          w.lastCents = price;
        }
        if (s.in_stock === false && w.inStock !== false) w.alerts.unshift({ at: now, kind: "stock", message: `🚫 Sold out at ${w.shop}` });
        if (s.in_stock === true && w.inStock === false) w.alerts.unshift({ at: now, kind: "stock", message: `✅ Back in stock at ${w.shop}` });
        w.inStock = s.in_stock ?? w.inStock;
        w.checkedAt = now;
      });
      await save();
    }
  } finally {
    watchStatus.checking = false;
    watchStatus.lastRun = new Date().toISOString();
  }
}

export const watchView = (w: Watch) => ({ ...w, history: priceHistory(w.url) as PricePoint[] });

const INTERVAL_MIN = Number(process.env.WATCH_INTERVAL_MINUTES || 360);
setInterval(() => checkWatches(), INTERVAL_MIN * 60_000);

import type { KidCart, Offer } from "./elf";
import { arrivalDate, SHIPPING, shippingCents } from "./shipping";

export type BasketOptions = { budgetCents?: number; deadline?: string };

export type BasketItem = { kid: string; wish: string; offer: Offer; arrives: string };

export type BasketShop = { shop: string; items: BasketItem[]; subtotalCents: number; shippingCents: number; freeOverCents: number | null; estimated: boolean };

export type Basket = {
  shops: BasketShop[];
  itemsCents: number;
  shippingCents: number;
  totalCents: number;
  naiveTotalCents: number;
  naiveShippingCents: number;
  basketSavingsCents: number;
  late: { kid: string; wish: string; earliest: string | null }[];
  dropped: { kid: string; wish: string; priceCents: number }[];
  missing: { kid: string; wish: string }[];
  budgetCents: number | null;
  deadline: string | null;
};

type Need = { kid: string; wish: string; offers: (Offer & { arrives: string })[] };

function priceShops(choice: BasketItem[]) {
  const byShop = new Map<string, BasketItem[]>();
  for (const item of choice) byShop.set(item.offer.shop, [...(byShop.get(item.offer.shop) ?? []), item]);
  const shops: BasketShop[] = [...byShop].map(([shop, items]) => {
    const subtotalCents = items.reduce((n, i) => n + i.offer.priceCents, 0);
    return {
      shop,
      items,
      subtotalCents,
      shippingCents: shippingCents(shop, subtotalCents),
      freeOverCents: SHIPPING[shop]?.freeOverCents ?? null,
      estimated: !SHIPPING[shop]?.source,
    };
  });
  const itemsCents = shops.reduce((n, s) => n + s.subtotalCents, 0);
  const ship = shops.reduce((n, s) => n + s.shippingCents, 0);
  return { shops, itemsCents, shippingCents: ship, totalCents: itemsCents + ship };
}

function bestCombination(needs: Need[]) {
  const allShops = [...new Set(needs.flatMap((n) => n.offers.map((o) => o.shop)))];
  let best: (ReturnType<typeof priceShops> & { covered: number }) | null = null;
  for (let mask = 1; mask < 1 << allShops.length; mask++) {
    const allowed = new Set(allShops.filter((_, i) => mask & (1 << i)));
    const choice: BasketItem[] = [];
    for (const n of needs) {
      const o = n.offers.find((x) => allowed.has(x.shop));
      if (o) choice.push({ kid: n.kid, wish: n.wish, offer: o, arrives: o.arrives });
    }
    const priced = { ...priceShops(choice), covered: choice.length };
    if (!best || priced.covered > best.covered || (priced.covered === best.covered && priced.totalCents < best.totalCents)) best = priced;
  }
  return best ?? { ...priceShops([]), covered: 0 };
}

export function optimizeBasket(kids: KidCart[], opts: BasketOptions = {}): Basket {
  const deadline = opts.deadline ?? null;
  const late: Basket["late"] = [];
  const missing: Basket["missing"] = [];
  let needs: Need[] = [];
  for (const k of kids) {
    for (const w of k.wishes) {
      if (!w.offers.length) {
        missing.push({ kid: k.kid, wish: w.wish });
        continue;
      }
      const dated = w.offers.map((o) => ({ ...o, arrives: arrivalDate(o.shop, o.deliveryDays) })).sort((a, b) => a.priceCents - b.priceCents);
      const onTime = deadline ? dated.filter((o) => o.arrives <= deadline) : dated;
      if (!onTime.length) {
        late.push({ kid: k.kid, wish: w.wish, earliest: dated.map((o) => o.arrives).sort()[0] ?? null });
        continue;
      }
      needs.push({ kid: k.kid, wish: w.wish, offers: onTime });
    }
  }

  const naiveChoice = needs.map((n) => ({ kid: n.kid, wish: n.wish, offer: n.offers[0], arrives: n.offers[0].arrives }));
  const naive = priceShops(naiveChoice);

  const dropped: Basket["dropped"] = [];
  let best = bestCombination(needs);
  while (opts.budgetCents && best.totalCents > opts.budgetCents && needs.length) {
    const giftsPerKid = new Map<string, number>();
    for (const i of best.shops.flatMap((s) => s.items)) giftsPerKid.set(i.kid, (giftsPerKid.get(i.kid) ?? 0) + 1);
    const victim = best.shops
      .flatMap((s) => s.items)
      .toSorted((a, b) => (giftsPerKid.get(b.kid) ?? 0) - (giftsPerKid.get(a.kid) ?? 0) || b.offer.priceCents - a.offer.priceCents)[0];
    if (!victim) break;
    dropped.push({ kid: victim.kid, wish: victim.wish, priceCents: victim.offer.priceCents });
    needs = needs.filter((n) => !(n.kid === victim.kid && n.wish === victim.wish));
    best = bestCombination(needs);
  }

  return {
    shops: best.shops.toSorted((a, b) => b.subtotalCents - a.subtotalCents),
    itemsCents: best.itemsCents,
    shippingCents: best.shippingCents,
    totalCents: best.totalCents,
    naiveTotalCents: naive.totalCents,
    naiveShippingCents: naive.shippingCents,
    basketSavingsCents: dropped.length ? 0 : Math.max(0, naive.totalCents - best.totalCents),
    late,
    dropped,
    missing,
    budgetCents: opts.budgetCents ?? null,
    deadline,
  };
}

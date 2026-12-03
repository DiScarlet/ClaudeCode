// Pickup-point parcel fees researched with Keenable from each shop's delivery page (2026-12-03).
// Verkkokauppa.com publishes no parcel fee Keenable could read, so its row is an estimate (source: null).
export type Shipping = {
  feeCents: number;
  freeOverCents: number | null;
  daysMax: number;
  source: { url: string; quote: string } | null;
};

export const SHIPPING: Record<string, Shipping> = {
  Prisma: {
    feeCents: 595,
    freeOverCents: 12900,
    daysMax: 7,
    source: { url: "https://www.prisma.fi/tuki/toimitustavat", quote: "Nouto Postin pakettiautomaatista tai palvelupisteeltä: 5,95 €" },
  },
  Gigantti: {
    feeCents: 590,
    freeOverCents: null,
    daysMax: 5,
    source: { url: "https://www.gigantti.fi/asiakaspalvelu/tietoa-toimituksesta/toimitus-kuljetus", quote: "Normaali toimitusaika on 2–5 arkipäivää." },
  },
  Stockmann: {
    feeCents: 490,
    freeOverCents: 12000,
    daysMax: 7,
    source: {
      url: "https://info.stockmann.com/info/hp-toimitustavat-ja-maksut/?lang=en",
      quote: "Toimitus noutopisteeseen tai pakettiautomaattiin veloituksetta, kun tilattavien tuotteiden loppusumma ylittää 120 euroa (norm. 4,90 €).",
    },
  },
  "Kärkkäinen": {
    feeCents: 495,
    freeOverCents: null,
    daysMax: 5,
    source: { url: "https://www.karkkainen.com/verkkokauppa/shipping-info", quote: "Hinta alkaen 4,95 €, toimitusaika arviolta 2-5 arkipäivää" },
  },
  "Verkkokauppa.com": { feeCents: 590, freeOverCents: null, daysMax: 5, source: null },
};

export function shippingCents(shop: string, subtotalCents: number) {
  const s = SHIPPING[shop];
  if (!s) return 0;
  return s.freeOverCents !== null && subtotalCents >= s.freeOverCents ? 0 : s.feeCents;
}

export function arrivalDate(shop: string, deliveryDays: number | null, from = new Date()) {
  let days = deliveryDays && deliveryDays > 0 ? deliveryDays : (SHIPPING[shop]?.daysMax ?? 7);
  const d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()));
  while (days > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) days--;
  }
  return d.toISOString().slice(0, 10);
}

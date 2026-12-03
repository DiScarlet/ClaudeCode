import { optimizeBasket } from "./src/basket";
import { extractRequests, mapColumns } from "./src/bulk/extract";
import { parseUpload } from "./src/bulk/ingest";
import { defaultTerms, optimizePurchasing, type SupplierTerms } from "./src/bulk/optimize";
import { resolveRequests } from "./src/bulk/resolve";
import { sourceGroup, type BulkOffer } from "./src/bulk/source";
import { createCheckout, creemMode, getCheckout } from "./src/creem";
import { runElfJob, SAMPLE_LETTERS, totals, type ElfJob, type KidCart, type Letter, type SleighOrder } from "./src/elf";
import { finland, scrapeFinnishShops, scrapeStatus, SHOPS } from "./src/finland";
import { answerAs, type Persona } from "./src/keenable";
import { market, researchMarket } from "./src/market";
import { SHIPPING } from "./src/shipping";
import { db, save, type Question, type Subscription } from "./src/store";
import { addWatch, checkWatches, removeWatch, watches, watchStatus, watchView } from "./src/watch";

const APP_URL = (process.env.APP_URL ?? "http://localhost:8010").replace(/\/$/, "");
const PORT = Number(process.env.PORT || new URL(APP_URL).port || 8010);
const DONATION_PRODUCT = process.env.CREEM_DONATION_PRODUCT_ID ?? process.env.CREEM_PRODUCT_ID ?? "";
const FEE_PRODUCT = process.env.CREEM_FEE_PRODUCT_ID ?? DONATION_PRODUCT;
const PLANS: Record<Subscription["plan"], { product: string; cents: number }> = {
  elf_pass: { product: process.env.CREEM_ELF_PASS_PRODUCT_ID ?? "", cents: 499 },
  workshop: { product: process.env.CREEM_WORKSHOP_PRODUCT_ID ?? "", cents: 2900 },
};
const LETTER_LIMIT = { free: 12, workshop: 200 };
const PRICES: Record<Persona, number> = { elf: 200, santa: 500 };

const json = (data: unknown, status = 200) => Response.json(data, { status });
const fail = (message: string, status = 400) => json({ error: message }, status);
const newId = () => crypto.randomUUID().slice(0, 8);

const answering = new Map<string, Promise<void>>();
const jobs = new Map<string, ElfJob>();
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

type BulkAnalysis = ReturnType<typeof resolveRequests> & {
  id: string;
  filename: string;
  format: string;
  rowsRead: number;
  columns: { header: string; field: string | null }[];
  preview: ReturnType<typeof extractRequests>["requests"];
  avgConfidence: number;
};
type BulkJob = {
  id: string;
  analysisId: string;
  running: boolean;
  log: string[];
  groupsDone: number;
  groupsTotal: number;
  offers: BulkOffer[];
  result?: Awaited<ReturnType<typeof optimizePurchasing>>;
  error?: string;
};
const bulkAnalyses = new Map<string, BulkAnalysis>();
const bulkJobs = new Map<string, BulkJob>();

function analyzeUpload(filename: string, bytes: Uint8Array): BulkAnalysis {
  const table = parseUpload(filename, bytes);
  if (!table.rows.length) throw new Error("The file has no data rows");
  const { cols, requests } = extractRequests(table);
  if (cols.text === undefined && cols.requester === undefined) throw new Error("Couldn't find a request/product column; add a header row such as 'request' or 'product'");
  const fieldOf = Object.fromEntries(Object.entries(mapColumns(table.headers)).map(([f, i]) => [i, f]));
  const analysis: BulkAnalysis = {
    ...resolveRequests(requests),
    id: newId(),
    filename,
    format: table.format,
    rowsRead: table.rows.length,
    columns: table.headers.map((header, i) => ({ header, field: fieldOf[i] ?? null })),
    preview: requests.filter((r) => r.category).slice(0, 6),
    avgConfidence: Math.round((requests.reduce((n, r) => n + r.confidence, 0) / requests.length) * 100) / 100,
  };
  bulkAnalyses.set(analysis.id, analysis);
  return analysis;
}

async function runBulkJob(job: BulkJob, a: BulkAnalysis, opts: Parameters<typeof optimizePurchasing>[2]) {
  job.log.push(`🔎 Sourcing ${a.groups.length} purchasing groups across ${SHOPS.length} Finnish shops with Keenable…`);
  for (let i = 0; i < a.groups.length; i += 2) {
    await Promise.all(
      a.groups.slice(i, i + 2).map(async (g) => {
        const offers = await sourceGroup(g).catch((e: Error) => {
          job.log.push(`❌ ${g.label}: ${e.message.slice(0, 120)}`);
          return [];
        });
        job.offers.push(...offers);
        job.groupsDone++;
        const shops = new Set(offers.map((o) => o.shop)).size;
        job.log.push(`🛒 ${g.label}: ${offers.length} matching offers from ${shops} shop${shops === 1 ? "" : "s"} within the price caps`);
      }),
    );
  }
  job.log.push(`🧮 Building the mixed-integer program and solving with HiGHS (lexicographic: fulfilment first, then cost)…`);
  job.result = await optimizePurchasing(a.groups, job.offers, opts);
  const s = job.result.stats;
  job.log.push(`✅ ${s.status}: ${s.variables} variables, ${s.constraints} constraints, solved in ${s.ms} ms`);
}

const parseTerms = (raw: unknown): SupplierTerms[] | null =>
  Array.isArray(raw)
    ? raw.map((t) => ({
        shop: String(t.shop),
        parcelFeeCents: Math.max(0, Math.round(Number(t.parcelFeeCents) || 0)),
        freeOverCents: t.freeOverCents === null || t.freeOverCents === "" ? null : Math.max(0, Math.round(Number(t.freeOverCents))),
        unitsPerParcel: Math.max(1, Math.round(Number(t.unitsPerParcel) || 1)),
        minOrderCents: Math.max(0, Math.round(Number(t.minOrderCents) || 0)),
        maxUnits: t.maxUnits ? Math.max(1, Math.round(Number(t.maxUnits))) : null,
        skuCapacity: Math.max(1, Math.round(Number(t.skuCapacity) || 1)),
        useListedStock: Boolean(t.useListedStock),
        tiers: (Array.isArray(t.tiers) ? t.tiers : [])
          .map((x: { minUnits: unknown; pct: unknown }) => ({ minUnits: Math.round(Number(x.minUnits)), pct: Number(x.pct) }))
          .filter((x: { minUnits: number; pct: number }) => x.minUnits > 0 && x.pct > 0 && x.pct < 100),
        feeSource: t.feeSource === "published" ? "published" : "estimated",
      }))
    : null;

async function refreshQuestion(q: Question) {
  if (q.status === "awaiting_payment") {
    const checkout = await getCheckout(q.checkoutId);
    if (checkout.status !== "completed") return;
    q.status = "paid";
    await save();
  }
  if (q.status !== "paid") return;
  if (!answering.has(q.id)) {
    answering.set(
      q.id,
      answerAs(q.persona, q.name, q.question)
        .then((r) => {
          q.answer = r.answer;
          q.sources = r.sources;
          q.status = "answered";
          q.error = undefined;
        })
        .catch((e: Error) => {
          q.error = e.message;
          console.error(`answer ${q.id} failed:`, e.message);
        })
        .finally(async () => {
          answering.delete(q.id);
          await save();
        }),
    );
  }
  await answering.get(q.id);
}

async function refreshOrder(id: string) {
  const order = db.orders[id];
  if (!order || order.status === "paid" || !order.checkoutId) return order;
  if ((await getCheckout(order.checkoutId)).status === "completed") {
    order.status = "paid";
    order.unlockedBy = "fee";
    await save();
  }
  return order;
}

async function refreshSubscription(id: string) {
  const sub = db.subscriptions[id];
  if (!sub || sub.status === "active") return sub;
  if ((await getCheckout(sub.checkoutId)).status === "completed") {
    sub.status = "active";
    await save();
  }
  return sub;
}

async function activePass(passId: string | null | undefined) {
  if (!passId) return null;
  const sub = await refreshSubscription(passId);
  return sub?.status === "active" ? sub : null;
}

const passFrom = (req: Request) => new URL(req.url).searchParams.get("pass");

async function unlocked(order: SleighOrder, passId: string | null | undefined) {
  return order.status === "paid" || !!(await activePass(passId));
}

function redact(kids: KidCart[]): KidCart[] {
  return kids.map((k) => ({
    ...k,
    wishes: k.wishes.map((w) => ({
      ...w,
      offers: [],
      alternatives: [],
      medianCents: 0,
      deal: null,
      cheapest: w.cheapest && { ...w.cheapest, url: "", shop: "", priceCents: 0, wasPriceCents: null, low30Cents: null },
    })),
  }));
}

async function orderView(order: SleighOrder, passId: string | null | undefined) {
  const { checkoutId, ...rest } = order;
  return (await unlocked(order, passId)) ? { ...rest, locked: false } : { ...rest, totalCents: 0, kids: redact(order.kids), locked: true };
}

function stats() {
  const questions = Object.values(db.questions);
  const orders = Object.values(db.orders);
  const paidQ = questions.filter((q) => q.status !== "awaiting_payment");
  const feeOrders = orders.filter((o) => o.status === "paid" && o.unlockedBy !== "pass");
  const subs = Object.values(db.subscriptions).filter((s) => s.status === "active");
  const hunted = orders.filter((o) => o.medianTotalCents > 0);
  const medianTotal = hunted.reduce((n, o) => n + o.medianTotalCents, 0);
  const deals = orders.flatMap((o) => o.kids.flatMap((k) => k.wishes.map((w) => w.deal?.verdict).filter(Boolean)));
  return {
    mode: creemMode,
    realProducts: finland.products.filter((p) => p.image).length,
    shops: SHOPS.length,
    donatedCents: paidQ.reduce((s, q) => s + q.cents, 0),
    questionsAnswered: questions.filter((q) => q.status === "answered").length,
    wishListsHunted: orders.length,
    giftsFound: orders.reduce((n, o) => n + o.itemCount, 0),
    savedCents: orders.reduce((n, o) => n + o.savedCents, 0),
    savedPct: medianTotal ? Math.round((hunted.reduce((n, o) => n + o.savedCents, 0) / medianTotal) * 100) : 0,
    badDealsFlagged: deals.filter((v) => v === "high" || v === "fake_discount").length,
    feesPaid: feeOrders.length,
    feesCents: feeOrders.reduce((n, o) => n + o.feeCents, 0),
    activeSubscriptions: subs.length,
    mrrCents: subs.reduce((n, s) => n + PLANS[s.plan].cents, 0),
    watches: Object.keys(watches).length,
    payingCustomers: feeOrders.length + subs.length + paidQ.length,
  };
}

const publicQuestion = ({ checkoutId, ...q }: Question) => q;

async function finishJob(job: ElfJob) {
  const t = totals(job.kids);
  if (t.itemCount === 0) {
    job.error = "Jingle could not find any of these wishes in Finnish shops";
    return;
  }
  const id = newId();
  const base = { id, kids: job.kids, ...t, createdAt: new Date().toISOString() };
  if (job.unlocked) {
    db.orders[id] = { ...base, feeCents: 0, status: "paid", unlockedBy: "pass" };
  } else {
    const checkout = await createCheckout({
      productId: FEE_PRODUCT,
      cents: t.feeCents,
      requestId: `fee_${id}`,
      successUrl: `${APP_URL}/?order=${id}`,
      metadata: { kind: "finder_fee", order_id: id, saved_cents: String(t.savedCents), items: String(t.itemCount) },
    });
    db.orders[id] = { ...base, checkoutId: checkout.id, checkoutUrl: checkout.checkout_url, status: "awaiting_payment" };
  }
  await save();
  job.orderId = id;
}

const csvCell = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;

Bun.serve({
  port: PORT,
  idleTimeout: 120,
  routes: {
    "/": Bun.file("public/index.html"),
    "/ask": Bun.file("public/ask.html"),
    "/pricing": Bun.file("public/pricing.html"),
    "/bulk": Bun.file("public/bulk.html"),

    "/api/stats": () => json(stats()),
    "/api/letters": () => json(SAMPLE_LETTERS),
    "/api/market": () => json(market),
    "/api/shipping": () => json(SHIPPING),

    "/api/finland": (req) => {
      const u = new URL(req.url).searchParams;
      const q = (u.get("q") ?? "").toLowerCase().trim();
      const [shop, category] = [u.get("shop"), u.get("category")];
      const withImage = finland.products.filter((p) => p.image);
      const items = withImage.filter(
        (p) =>
          (!shop || p.shop === shop) &&
          (!category || p.category === category) &&
          (!q || `${p.name} ${p.brand ?? ""} ${p.description ?? ""}`.toLowerCase().includes(q)),
      );
      return json({
        scrapedAt: finland.scrapedAt,
        shops: SHOPS.map((s) => ({ name: s.name, domain: s.domain, count: withImage.filter((p) => p.shop === s.name).length })),
        categories: [...new Set(withImage.map((p) => p.category))].sort(),
        total: items.length,
        items,
        status: scrapeStatus,
      });
    },

    "/api/finland/scrape": {
      POST: () => {
        scrapeFinnishShops();
        return json(scrapeStatus, 202);
      },
    },

    "/api/elf/shop": {
      POST: async (req) => {
        const { letters, passId } = (await req.json()) as { letters: Letter[]; passId?: string };
        const pass = await activePass(passId);
        const limit = pass?.plan === "workshop" ? LETTER_LIMIT.workshop : LETTER_LIMIT.free;
        const clean = Array.isArray(letters) ? letters.filter((l) => l?.kid && l?.letter?.trim()) : [];
        if (clean.length === 0) return fail("Send at least one letter");
        if (clean.length > limit) return fail(`Up to ${limit} letters per batch on your plan. Bulk batches need the Workshop plan.`, 402);
        const job: ElfJob = { id: newId(), running: true, unlocked: !!pass, log: [], kids: [], wishesDone: 0, wishesTotal: 0 };
        jobs.set(job.id, job);
        runElfJob(job, clean)
          .then(() => finishJob(job))
          .catch((e: Error) => {
            job.error = e.message;
            console.error("elf job failed:", e);
          })
          .finally(() => (job.running = false));
        return json({ jobId: job.id }, 202);
      },
    },

    "/api/elf/jobs/:id": (req) => {
      const job = jobs.get(req.params.id);
      if (!job) return fail("No such elf job", 404);
      return json(job.unlocked ? job : { ...job, kids: redact(job.kids) });
    },

    "/api/orders/:id": async (req) => {
      const order = await refreshOrder(req.params.id);
      return order ? json(await orderView(order, passFrom(req))) : fail("No such wish list", 404);
    },

    "/api/orders/:id/basket": {
      POST: async (req) => {
        const order = await refreshOrder(req.params.id);
        if (!order) return fail("No such wish list", 404);
        const body = (await req.json()) as { passId?: string; budgetCents?: number; deadline?: string };
        if (!(await unlocked(order, body.passId))) return fail("Unlock this wish list to plan the basket", 402);
        const budget = Number(body.budgetCents) > 0 ? Math.round(Number(body.budgetCents)) : undefined;
        const deadline = /^\d{4}-\d{2}-\d{2}$/.test(body.deadline ?? "") ? body.deadline : undefined;
        return json(optimizeBasket(order.kids, { budgetCents: budget, deadline }));
      },
    },

    "/api/orders/:id/report.csv": async (req) => {
      const order = db.orders[req.params.id];
      if (!order) return fail("No such wish list", 404);
      if ((await activePass(passFrom(req)))?.plan !== "workshop") return fail("CSV reports are part of the Workshop plan", 402);
      const basket = optimizeBasket(order.kids);
      const rows = [["kid", "wish", "product", "shop", "price_eur", "median_eur", "deal", "arrives", "url"]];
      for (const s of basket.shops) {
        for (const i of s.items) {
          const w = order.kids.find((k) => k.kid === i.kid)?.wishes.find((x) => x.wish === i.wish);
          rows.push([i.kid, i.wish, i.offer.name, s.shop, (i.offer.priceCents / 100).toFixed(2), ((w?.medianCents ?? 0) / 100).toFixed(2), w?.deal?.label ?? "", i.arrives, i.offer.url]);
        }
      }
      rows.push([], ["items_total_eur", (basket.itemsCents / 100).toFixed(2)], ["shipping_eur", (basket.shippingCents / 100).toFixed(2)], ["total_eur", (basket.totalCents / 100).toFixed(2)], ["saved_vs_median_eur", (order.savedCents / 100).toFixed(2)]);
      return new Response("\uFEFF" + rows.map((r) => r.map(csvCell).join(";")).join("\r\n"), {
        headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="jingle-report-${order.id}.csv"` },
      });
    },

    "/api/bulk/analyze": {
      POST: async (req) => {
        const body = (await req.json()) as { filename?: string; data?: string; sample?: "csv" | "xlsx" };
        if (body.sample) {
          const path = `public/samples/gift-requests.${body.sample === "xlsx" ? "xlsx" : "csv"}`;
          return json(analyzeUpload(path.split("/").pop()!, new Uint8Array(await Bun.file(path).arrayBuffer())));
        }
        if (!body.filename || !body.data) return fail("Upload a .csv or .xlsx file");
        const bytes = Uint8Array.from(atob(body.data), (c) => c.charCodeAt(0));
        if (bytes.length > MAX_UPLOAD_BYTES) return fail("Files up to 5 MB, please", 413);
        try {
          return json(analyzeUpload(body.filename, bytes));
        } catch (e) {
          return fail((e as Error).message, 422);
        }
      },
    },

    "/api/bulk/terms": (req) => json(defaultTerms(new URL(req.url).searchParams.get("preset") === "b2b" ? "b2b" : "retail")),

    "/api/bulk/:id/optimize": {
      POST: async (req) => {
        const a = bulkAnalyses.get(req.params.id);
        if (!a) return fail("Analysis expired; upload the file again", 404);
        const body = (await req.json()) as { passId?: string; budgetCents?: number; maxProductsPerGroup?: number; handlingCents?: number; terms?: unknown };
        if ((await activePass(body.passId))?.plan !== "workshop") return fail("Sourcing and purchase optimization are part of the Workshop plan", 402);
        const terms = parseTerms(body.terms) ?? defaultTerms("retail");
        const job: BulkJob = { id: newId(), analysisId: a.id, running: true, log: [], groupsDone: 0, groupsTotal: a.groups.length, offers: [] };
        bulkJobs.set(job.id, job);
        runBulkJob(job, a, {
          budgetCents: Number(body.budgetCents) > 0 ? Math.round(Number(body.budgetCents)) : null,
          maxProductsPerGroup: Math.min(5, Math.max(1, Math.round(Number(body.maxProductsPerGroup) || 2))),
          handlingCents: Math.max(0, Math.round(Number(body.handlingCents) || 0)),
          terms,
        })
          .catch((e: Error) => {
            job.error = e.message;
            console.error("bulk job failed:", e);
          })
          .finally(() => (job.running = false));
        return json({ jobId: job.id }, 202);
      },
    },

    "/api/bulk/jobs/:id": (req) => {
      const job = bulkJobs.get(req.params.id);
      return job ? json(job) : fail("No such optimization", 404);
    },

    "/api/bulk/jobs/:id/po.csv": async (req) => {
      const job = bulkJobs.get(req.params.id);
      if (!job?.result) return fail("No finished optimization", 404);
      if ((await activePass(passFrom(req)))?.plan !== "workshop") return fail("Purchase orders are part of the Workshop plan", 402);
      const shop = new URL(req.url).searchParams.get("shop");
      const suppliers = job.result.optimal.suppliers.filter((s) => !shop || s.shop === shop);
      const rows = [["supplier", "product", "purchasing_group", "units", "unit_price_eur", "line_total_eur", "url"]];
      for (const s of suppliers) {
        for (const l of s.lines) rows.push([s.shop, l.offer.name, l.offer.group, String(l.units), (l.offer.priceCents / 100).toFixed(2), (l.lineCents / 100).toFixed(2), l.offer.url]);
        rows.push([s.shop, s.tier ? `Volume discount ${s.tier.pct}%` : "Volume discount", "", "", "", (-s.discountCents / 100).toFixed(2), ""]);
        rows.push([s.shop, `Shipping (${s.parcels} parcels)`, "", "", "", (s.shippingCents / 100).toFixed(2), ""]);
        rows.push([s.shop, "Order total", "", String(s.units), "", (s.totalCents / 100).toFixed(2), ""]);
      }
      return new Response("\uFEFF" + rows.map((r) => r.map(csvCell).join(";")).join("\r\n"), {
        headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="purchase-orders-${shop ?? "all"}-${job.id}.csv"` },
      });
    },

    "/api/watches": {
      GET: async (req) => {
        const pass = await activePass(passFrom(req));
        if (!pass) return fail("Price watching is part of the Elf Pass", 402);
        return json({ status: watchStatus, items: Object.values(watches).filter((w) => w.passId === pass.id).map(watchView) });
      },
      POST: async (req) => {
        const body = (await req.json()) as { passId?: string; orderId?: string; kid?: string; wish?: string; targetCents?: number };
        const pass = await activePass(body.passId);
        if (!pass) return fail("Price watching is part of the Elf Pass", 402);
        const w = db.orders[body.orderId ?? ""]?.kids.find((k) => k.kid === body.kid)?.wishes.find((x) => x.wish === body.wish);
        if (!w?.cheapest) return fail("That wish has no offer to watch", 404);
        const c = w.cheapest;
        const target = Number(body.targetCents) > 0 ? Math.round(Number(body.targetCents)) : (w.deal?.refLowCents ?? null);
        return json(
          await addWatch({ passId: pass.id, wish: w.wish, name: c.name, shop: c.shop, url: c.url, image: c.image, startCents: c.priceCents, targetCents: target }),
        );
      },
    },

    "/api/watches/check": {
      POST: async (req) => {
        const { passId } = (await req.json()) as { passId?: string };
        const pass = await activePass(passId);
        if (!pass) return fail("Price watching is part of the Elf Pass", 402);
        await checkWatches((w) => w.passId === pass.id);
        return json({ status: watchStatus, items: Object.values(watches).filter((w) => w.passId === pass.id).map(watchView) });
      },
    },

    "/api/watches/:id": {
      DELETE: async (req) => json({ removed: await removeWatch(req.params.id, passFrom(req) ?? "") }),
    },

    "/api/subscribe": {
      POST: async (req) => {
        const { plan } = (await req.json()) as { plan: Subscription["plan"] };
        if (!(plan in PLANS)) return fail("Unknown plan");
        const id = newId();
        const checkout = await createCheckout({
          productId: PLANS[plan].product,
          requestId: `sub_${id}`,
          successUrl: `${APP_URL}/pricing?sub=${id}`,
          metadata: { kind: "subscription", plan, subscription_ref: id },
        });
        db.subscriptions[id] = { id, plan, checkoutId: checkout.id, status: "awaiting_payment", createdAt: new Date().toISOString() };
        await save();
        return json({ checkoutUrl: checkout.checkout_url });
      },
    },

    "/api/subscriptions/:id": async (req) => {
      const sub = await refreshSubscription(req.params.id);
      if (!sub) return fail("No such subscription", 404);
      const { checkoutId, ...rest } = sub;
      return json(rest);
    },

    "/api/ask": {
      POST: async (req) => {
        const body = (await req.json()) as { name?: string; question?: string; persona?: Persona };
        const question = body.question?.trim().slice(0, 400);
        const persona: Persona = body.persona === "santa" ? "santa" : "elf";
        if (!question || question.length < 4) return fail("Please write a question for the North Pole");
        const id = newId();
        const cents = PRICES[persona];
        const checkout = await createCheckout({
          productId: DONATION_PRODUCT,
          cents,
          requestId: `letter_${id}`,
          successUrl: `${APP_URL}/ask?q=${id}`,
          metadata: { kind: "question", question_id: id, persona },
        });
        db.questions[id] = {
          id,
          name: body.name?.trim().slice(0, 40) || "A kind stranger",
          question,
          persona,
          cents,
          checkoutId: checkout.id,
          status: "awaiting_payment",
          createdAt: new Date().toISOString(),
        };
        await save();
        return json({ id, checkoutUrl: checkout.checkout_url });
      },
    },

    "/api/questions/:id": async (req) => {
      const q = db.questions[req.params.id];
      if (!q) return fail("No such letter", 404);
      await refreshQuestion(q);
      return json(publicQuestion(q));
    },

    "/api/wall": () =>
      json(
        Object.values(db.questions)
          .filter((q) => q.status === "answered")
          .toSorted((a, b) => b.createdAt.localeCompare(a.createdAt))
          .slice(0, 12)
          .map(publicQuestion),
      ),
  },

  async fetch(req) {
    const path = new URL(req.url).pathname;
    const file = Bun.file(`public${path}`);
    if (!path.includes("..") && (await file.exists())) return new Response(file);
    return fail("Not found", 404);
  },

  error(err) {
    console.error(err);
    return fail(err.message, 502);
  },
});

if (finland.products.length === 0) scrapeFinnishShops();
if (market.facts.length === 0) researchMarket().catch((e) => console.error("market research failed:", e.message));

console.log(`🎅 North Pole HQ on ${APP_URL} (CREEM ${creemMode} mode, ${finland.products.length} real Finnish products)`);

# 🎅 North Pole HQ: Santa's AI Elf Shopper

Arctic Express Hackathon, Main Track (Keenable × CREEM).

**The story:** Santa can't shop for 2 billion kids in one night, and he can't afford to overpay either. His AI elf **Jingle**
reads the kids' letters, finds every wish in **real Finnish web shops**, checks whether each "deal" is real against
**3-month price history**, and plans the **cheapest basket including shipping** that still **arrives before Christmas**.
Families, charities and companies pay through **CREEM**.

## What makes it worth paying for

| Feature | What Jingle does | Built with |
|---|---|---|
| 🏷️ **Best current offer** | One search across Verkkokauppa.com, Prisma, Gigantti, Stockmann and Kärkkäinen, then reads up to 8 product pages per wish into price / stock / photo and keeps only real matches | Keenable Search (`site:` operators) + Fetch with a JSON schema |
| 📉 **Deal confidence** | Compares the pick with its **3-month low/high on hinta.fi and Hintaopas**, the shop's own **30-day low** (EU Omnibus), and Jingle's own price tracking. Verdicts: 🟢 genuinely good, 🟡 fair, 🔴 overpriced (watch it), ⚠️ **fake discount** ("was €X" but it sold for less recently). Confidence = number of independent sources | Keenable Search + Fetch schema on price-comparison pages |
| 🧮 **Cheapest basket** | Tries every combination of shops (2⁵) with each shop's **real parcel fee and free-delivery threshold** (researched from the shops' delivery pages) and shows the saving vs buying the cheapest item everywhere | `src/basket.ts`, `src/shipping.ts` |
| 💶 **Budget** | "Here's €400": keeps the most gifts that fit, dropping second gifts before anyone's only gift | `src/basket.ts` |
| 🎄 **Christmas deadline** | Estimates arrival from each shop's delivery time (working days) and flags or excludes gifts that can't arrive by your date | `src/shipping.ts` |
| ♻️ **Equivalent alternatives** | If the wished product is sold out everywhere, Jingle reads its line, age and price and finds an in-stock equivalent (same kind of product, similar age, ±40% price) instead of saying "out of stock" | Keenable Search + Fetch schema |
| 👁 **Price watch + alerts** | Re-reads watched product pages **live** (`retrieval.max_age_hours: 0`) every 6 h or on demand and alerts on drops, target prices and stock changes | Keenable Fetch (live) |

## 📦 Bulk Order Intelligence (`/bulk`, Workshop plan)

Charities, schools and companies upload a **CSV or Excel (.xlsx)** file with hundreds of gift requests. The included sample has 366 rows from 20 organizations
in mixed English/Finnish (`public/samples/gift-requests.csv` / `.xlsx`).

**1. Ingestion** (`src/bulk/ingest.ts`): RFC-4180 CSV with delimiter detection (`,` `;` tab), plus a dependency-free **.xlsx reader**
(it walks the zip central directory, inflates entries with `Bun.inflateSync`, and resolves shared or inline strings and the first sheet through the workbook rels).

**2. Structured extraction** (`src/bulk/extract.ts`):
- Headers map to fields through English/Finnish synonyms (`määrä`, `enimmäishinta`, `tarvitaan`…).
- From the columns *or the free text* it extracts quantity (`5 x`, `12 kpl`), max unit price (`alle 30€`, `max 25 €`), age (`7–9 v`), wireless/wired, color, theme, deadline (ISO, `16.12.2026` or Excel serial dates) and budget.
- Each row gets a confidence score, and self-contradicting rows are caught ("wireless headphones" + note "ilman bluetoothia").
- Extraction is deterministic (a keyword taxonomy plus parsers), so it's explainable, instant and free. No LLM API is involved.

**3. Entity resolution and dedup** (`src/bulk/resolve.ts`):
- **Grouping:** requests merge into purchasing groups by category and the specs that matter, split by connectivity for headphones and by age band for LEGO/STEM. Unknown products cluster by token Jaccard similarity.
- **Duplicates:** exact duplicates (same requester, recipient, item and quantity) and repeated request IDs.
- **Conflicts:** different price caps (each cap is kept as its own demand level), wired vs wireless from the same requester, deadline spreads, unsafe ages (LEGO for a 3-year-old is routed to DUPLO), and demand at max price over the organization budget.
- **Totals:** demand per group.

**4. Sourcing** (`src/bulk/source.ts`): one Keenable search per shop per group, then Fetch with a JSON schema that checks the group's spec and price cap and reads price, stock count and delivery days.

**5. Optimization** (`src/bulk/optimize.ts`): a **mixed-integer linear program solved with HiGHS** (WebAssembly, in-process).
- **Variables:** units per offer × requester price-cap level, product-use binaries, supplier-activation binaries, volume-tier binaries with linearized discounts, integer parcel counts, and free-shipping binaries.
- **Constraints:** stock / per-product capacity, max units per supplier, minimum order values, max distinct products per group (uniform gifts), each requester's price cap, delivery deadline, and the organization budget.
- **Lexicographic objective:** first maximize fulfilled requests, then minimize products − discounts + shipping + per-supplier handling.
- **Fair baseline:** a third solve prices *the same gifts* the cheapest-supplier-per-item plan delivers. Both plans are re-checked by an independent cost evaluator, and the objective must match it to the cent.
- **Output:** consolidated purchase orders per supplier (CSV), fulfilment per group with shortfall reasons, plus insights such as "Consolidated 150 units at Gigantti to unlock its 8% tier" and "Fills 33 more requests than the cheapest-supplier plan".

Shipping fees are the shops' published fees. Volume tiers, minimum orders and capacities are **contract terms** you edit in the UI; the "Example B2B" preset is an illustration, not published data.

OR-Tools was the first choice, but Windows Application Control blocked the unsigned pandas DLLs that OR-Tools imports on this machine. HiGHS (the MILP solver used by SciPy) runs as WebAssembly inside the Bun server, so nothing native needs to load.

## Plans (all payments through CREEM)

| Plan | Price | Main value |
|---|---|---|
| Free | €0 | Create wish lists (≤12 letters) and preview matched products with photos and total savings; prices, shops and deal checks are hidden |
| One-time hunt | **10% of verified savings** (min €1) | Unlocks one wish list: best prices + shop links, deal confidence, cheapest basket with shipping, budget and deadline, equivalents |
| Elf Pass | **€4.99 / month** (CREEM subscription) | Unlimited hunts with no fee, plus price watching and alerts |
| Workshop | **€29 / month** (CREEM subscription) | Bulk Order Intelligence (CSV/Excel upload, extraction, dedup, conflicts), MILP purchase optimization across suppliers, purchase orders, bulk letter batches (≤200), CSV reports |

The server enforces gating: locked orders are redacted, and basket, watches, bulk and CSV return `402` without the right plan.
A plan is verified with CREEM (`GET /v1/checkouts` → `completed`) before it counts.

## Evidence for the judges (`/pricing`)

- **Traction from verified CREEM payments:** paying customers, finder fees, MRR, donations, savings found, bad deals flagged, watches.
- **Market facts researched by Keenable, each with a verbatim quote and source link:** Finns spend about **€241 on Christmas gifts** (Matkahuolto),
  **99%** say price strongly affects what they buy (Sanoma), and about **809k children under 15** live in Finland.
- **Honest numbers:** savings are measured against the **median** matching offer, matches must be the real product, sold-out items are never picked,
  and wishes with no match say so.

## Notes

- **Keenable Time Machine** (past captures of a page) would give exact historical prices, but it is Early Access and returns `403 time_machine_not_enabled` for this organization.
  Jingle uses hinta.fi / Hintaopas history, the shops' 30-day lows and its own tracking instead. To enable Time Machine, email support@keenable.ai.
- Verkkokauppa.com publishes no parcel fee Keenable could read, so its €5.90 is marked *estimated* in the basket.
- Data lives in `data/*.json` (serialized, atomic writes). No npm dependencies. Runs on Bun.

## Run

```bash
bun server.ts        # http://localhost:8010
```

Config is in `.env` (see `.env.example`). `WATCH_INTERVAL_MINUTES` (default 360) sets how often watched prices are re-read.
Test card: `4111 1111 1111 1111`, any future expiry, any CVC.

## 3-minute demo script

1. `/` on the **Free plan**: click **🧝 Price-hunt 12 letters**. Real products with photos stream in, and prices and shops stay 🔒. "Jingle found €350 in savings."
2. Click **🔓 Unlock for €35 (10% of savings)** and pay in CREEM. Back on the site:
   - Every gift shows the cheapest shop, with the others crossed out.
   - **Deal verdicts**: open a 🔴 one. "Hintaopas says this scooter was €27.90 in the last 3 months, so don't buy it at €39.99. Watch it."
3. **🧮 Cheapest basket**: set a €400 budget and "arrive by 23 Dec" to show shops, shipping and arrival dates, and which gifts were dropped to fit.
4. `/pricing`: traction numbers, Keenable market facts, the 4 plans. Buy the **Elf Pass**, return to `/`, press **👁 Watch** on a gift, then **Check prices now**.
   Live alerts appear (for example, "Sold out at Verkkokauppa.com").
5. `/bulk` with the Workshop plan: **Try the sample (366 rows)**.
   - Show the pipeline (366 rows → 18 duplicates → 8 purchasing groups → 14 conflicts) and the consolidated demand table.
   - Click **Source offers & optimize**: HiGHS proves an optimal plan in under a second, with 595/595 requests fulfilled.
   - Show the 3 consolidated purchase orders and their volume discounts, the comparison with the cheapest-supplier plan, and download a purchase order CSV.
   - Change a contract term (e.g. Gigantti's minimum order) and re-optimize.
6. `/ask`: donate €5 for a web-grounded reply from Santa.

## Design with Lovable

To restyle in Lovable, paste this prompt and keep the `/api/*` endpoints:

> A festive Arctic night-sky web app "North Pole HQ": navy-to-indigo gradient with aurora glows, falling snow, candy-cane dividers, "Mountains of Christmas" headings, parchment letter cards, gold prices, red pill buttons. Workshop page: kids' letters, a streaming "elf shopper" log with a progress bar, a cart of real product photos with the cheapest shop in green, pricier shops crossed out and a colored deal-confidence badge (green good / yellow fair / red overpriced / orange fake discount), a basket planner with budget and "arrive by" inputs showing per-shop cards with shipping, and a price-watch list with sparklines and alerts. Pricing page: traction stats, savings calculator, four plan cards (Free, One-time hunt, Elf Pass featured, Workshop) and quoted market-fact cards.

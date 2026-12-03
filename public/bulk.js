import { api, esc, euro, pass, renderPassBadge } from "./shared.js";

const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const plan = await renderPassBadge();
const FIELD_LABELS = { id: "Request ID", requester: "Requester", contact: "Recipient", text: "Request text", quantity: "Quantity", maxUnit: "Max unit price", budget: "Total budget", age: "Age", deadline: "Needed by", notes: "Notes / specs" };
let analysis = null;
let terms = [];

async function analyze(body) {
  $("upload-status").innerHTML = `<div class="banner wait">🧠 Reading, extracting and resolving requests…</div>`;
  try {
    analysis = await api("/api/bulk/analyze", body);
    $("upload-status").innerHTML = "";
    renderAnalysis();
    $("analysis").hidden = false;
    $("analysis").scrollIntoView({ behavior: "smooth" });
  } catch (err) {
    $("upload-status").innerHTML = `<div class="banner err">${esc(err.message)}</div>`;
  }
}

async function uploadFile(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  analyze({ filename: file.name, data: btoa(bin) });
}

$("file").addEventListener("change", (e) => e.target.files[0] && uploadFile(e.target.files[0]));
document.querySelectorAll("[data-sample]").forEach((b) => b.addEventListener("click", () => analyze({ sample: b.dataset.sample })));
const drop = $("drop");
drop.addEventListener("dragover", (e) => (e.preventDefault(), drop.classList.add("over")));
drop.addEventListener("dragleave", () => drop.classList.remove("over"));
drop.addEventListener("drop", (e) => {
  e.preventDefault();
  drop.classList.remove("over");
  if (e.dataTransfer.files[0]) uploadFile(e.dataTransfer.files[0]);
});

const capText = (levels) => levels.map((l) => `${euro(l.capCents)}${levels.length > 1 ? ` × ${l.units}` : ""}`).join(" · ");
const specText = (s) => [s.ageMin !== undefined ? `ages ${s.ageMin}${s.ageMax !== s.ageMin ? `–${s.ageMax}` : ""}` : "", s.connectivity ?? ""].filter(Boolean).join(", ");

function renderAnalysis() {
  const a = analysis;
  const t = a.totals;
  $("pipeline").innerHTML = [
    ["📥", "Ingested", `${a.rowsRead} rows`, `${a.format.toUpperCase()} · ${a.columns.filter((c) => c.field).length}/${a.columns.length} columns mapped`],
    ["🔍", "Extracted", `${t.requests} requests`, `avg confidence ${Math.round(a.avgConfidence * 100)}%`],
    ["🧬", "Deduplicated", `${a.duplicates.length} duplicates`, `${t.duplicateUnits} units removed`],
    ["🧩", "Resolved", `${t.groups} purchasing groups`, `${t.units} units from ${t.requesters} organizations`],
    ["⚔️", "Conflicts", `${a.conflicts.length} found`, `${a.review.length} rows need review`],
  ]
    .map(([i, k, v, d], n) => `<div class="step"><span class="step-n">${n + 1}</span><div class="step-i">${i}</div><b>${k}</b><div class="step-v">${v}</div><small>${d}</small></div>`)
    .join(`<div class="step-arrow">→</div>`);

  $("mapping").innerHTML = `<div class="map-grid">${a.columns
    .map((c) => `<div class="map ${c.field ? "" : "off"}"><code>${esc(c.header)}</code> → <b>${c.field ? FIELD_LABELS[c.field] : "ignored"}</b></div>`)
    .join("")}</div>
    <h4>Extraction examples</h4>
    <div class="table-wrap"><table class="demand small"><tr><th>Row</th><th>Raw request</th><th>Product</th><th>Qty</th><th>Max €</th><th>Spec</th><th>Confidence</th></tr>
    ${a.preview
      .map((r) => `<tr><td>${r.row}</td><td>${esc(r.text)}</td><td>${esc(r.category)}</td><td>${r.quantity}</td><td>${r.maxUnitCents ? euro(r.maxUnitCents) : "–"}</td><td>${esc(specText(r.spec))}</td><td>${Math.round(r.confidence * 100)}%</td></tr>`)
      .join("")}</table></div>`;

  $("demand-sub").textContent = `Instead of processing ${t.requests} separate requests, Jingle prepares ${t.groups} consolidated purchasing groups.`;
  $("demand").innerHTML = `<tr><th>Purchasing group</th><th>Quantity</th><th>Max unit price</th><th>Spec</th><th>Requesters</th><th>Requests merged</th><th>Deliver by</th><th>Max spend</th></tr>
    ${a.groups
      .map(
        (g) => `<tr>
          <td><b>${esc(g.label)}</b><details class="variants"><summary>${g.variants.length} wordings merged</summary>${g.variants
            .slice(0, 12)
            .map((v) => `<div>"${esc(v.text)}" × ${v.count}</div>`)
            .join("")}${Object.keys(g.colors).length ? `<div class="sub">Color wishes: ${Object.entries(g.colors).map(([c, n]) => `${c} ${n}`).join(", ")}</div>` : ""}</details></td>
          <td class="num"><b>${g.units}</b></td><td>${capText(g.capLevels)}</td><td>${esc(specText(g.spec))}</td>
          <td class="num">${g.requesters}</td><td class="num">${g.rows}</td><td>${g.deadline ?? "–"}</td><td class="num">${euro(g.maxSpendCents)}</td></tr>`,
      )
      .join("")}
    <tr class="total"><td>Total</td><td class="num">${t.units}</td><td colspan="5">${t.budgetCents ? `Organization budget: <b>${euro(t.budgetCents)}</b>` : ""}</td><td class="num">${euro(t.maxSpendCents)}</td></tr>`;

  $("dup-count").textContent = `(${a.duplicates.length})`;
  $("dups").innerHTML = a.duplicates.length
    ? `<ul class="issue-list">${a.duplicates.map((d) => `<li>Row ${d.row} duplicates row ${d.duplicateOf}: ${esc(d.reason)} <small>(${d.units} unit${d.units === 1 ? "" : "s"})</small></li>`).join("")}</ul>`
    : `<p class="sub">No duplicates.</p>`;
  $("conf-count").textContent = `(${a.conflicts.length})`;
  const ICON = { spec: "🔌", price: "💶", deadline: "📅", compatibility: "🧸", budget: "📉", self: "❓" };
  $("conflicts").innerHTML = a.conflicts.length
    ? `<ul class="issue-list">${a.conflicts.map((c) => `<li>${ICON[c.kind]} ${esc(c.message)}<div class="resolution">→ ${esc(c.resolution)}</div></li>`).join("")}</ul>`
    : `<p class="sub">No conflicts.</p>`;
  $("rev-count").textContent = `(${a.review.length})`;
  $("review").innerHTML = a.review.length
    ? `<ul class="issue-list">${a.review.map((r) => `<li>Row ${r.row}: "${esc(r.text)}" <small>${esc(r.reason)}</small></li>`).join("")}</ul>`
    : `<p class="sub">Every row was understood.</p>`;

  $("budget").value = t.budgetCents ? t.budgetCents / 100 : "";
  $("results").innerHTML = "";
  setupOptimizer();
}

function termsRow(t, i) {
  const tiers = t.tiers.map((x) => `${x.minUnits}:${x.pct}`).join(", ");
  return `<tr data-i="${i}">
    <td><b>${esc(t.shop)}</b>${t.feeSource === "estimated" ? ` <i class="sub">estimated</i>` : ""}</td>
    <td><input data-k="parcelFeeCents" type="number" step="0.05" value="${(t.parcelFeeCents / 100).toFixed(2)}" /></td>
    <td><input data-k="freeOverCents" type="number" step="1" value="${t.freeOverCents === null ? "" : t.freeOverCents / 100}" placeholder="none" /></td>
    <td><input data-k="unitsPerParcel" type="number" min="1" value="${t.unitsPerParcel}" /></td>
    <td><input data-k="minOrderCents" type="number" step="10" value="${t.minOrderCents / 100}" /></td>
    <td><input data-k="maxUnits" type="number" value="${t.maxUnits ?? ""}" placeholder="∞" /></td>
    <td><input data-k="skuCapacity" type="number" min="1" value="${t.skuCapacity}" /></td>
    <td><input data-k="tiers" value="${tiers}" placeholder="none" /></td>
  </tr>`;
}

async function loadTerms() {
  terms = await api(`/api/bulk/terms?preset=${$("preset").value}`);
  $("terms").innerHTML = `<tr><th>Supplier</th><th>Parcel fee €</th><th>Free over €</th><th>Units / parcel</th><th>Min order €</th><th>Max units</th><th>Units per product</th><th>Volume tiers</th></tr>${terms.map(termsRow).join("")}`;
}

function readTerms() {
  return terms.map((t, i) => {
    const row = $("terms").querySelector(`tr[data-i="${i}"]`);
    const v = (k) => row.querySelector(`[data-k="${k}"]`).value.trim();
    return {
      ...t,
      parcelFeeCents: Math.round(Number(v("parcelFeeCents")) * 100),
      freeOverCents: v("freeOverCents") === "" ? null : Math.round(Number(v("freeOverCents")) * 100),
      unitsPerParcel: Number(v("unitsPerParcel")),
      minOrderCents: Math.round(Number(v("minOrderCents") || 0) * 100),
      maxUnits: v("maxUnits") ? Number(v("maxUnits")) : null,
      skuCapacity: Number(v("skuCapacity")),
      tiers: v("tiers")
        .split(",")
        .map((s) => s.split(":").map(Number))
        .filter(([u, p]) => u > 0 && p > 0)
        .map(([minUnits, pct]) => ({ minUnits, pct })),
    };
  });
}

function setupOptimizer() {
  const workshop = plan?.plan === "workshop";
  $("opt-locked").innerHTML = workshop
    ? ""
    : `<div class="banner wait">🏭 Sourcing and purchase optimization are part of the <a href="/pricing">Workshop plan</a> (€29/month). You can still explore the terms below.</div>`;
  $("run").disabled = !workshop;
  if (!terms.length) loadTerms();
}
$("preset").addEventListener("change", loadTerms);

const SUPPLIER_TONES = ["#3ef0b1", "#ffc94d", "#7b5cff", "#ff7eb6", "#3a7bd5"];

function planColumn(title, p, highlight) {
  return `<div class="cmp ${highlight ? "win" : ""}">
    <h4>${title}</h4>
    <div class="cmp-row"><span>Gifts delivered</span><b>${p.fulfilled} / ${p.demand}</b></div>
    <div class="cmp-row"><span>Products</span><b>${euro(p.itemsCents)}</b></div>
    <div class="cmp-row"><span>Volume discounts</span><b>${p.discountCents ? `−${euro(p.discountCents)}` : "–"}</b></div>
    <div class="cmp-row"><span>Shipping</span><b>${euro(p.shippingCents)}</b></div>
    <div class="cmp-row"><span>Supplier handling</span><b>${euro(p.handlingCents)}</b></div>
    <div class="cmp-row total"><span>Total</span><b>${euro(p.totalCents)}</b></div>
    <div class="cmp-row"><span>Suppliers</span><b>${p.suppliers.length}</b></div>
    ${p.violations.length ? `<ul class="viol">${p.violations.map((v) => `<li>⛔ ${esc(v)}</li>`).join("")}</ul>` : `<div class="ok">✅ Satisfies every constraint</div>`}
  </div>`;
}

function renderResults(job) {
  const r = job.result;
  const o = r.optimal;
  const s = r.stats;
  const tone = Object.fromEntries(o.suppliers.map((x, i) => [x.shop, SUPPLIER_TONES[i % SUPPLIER_TONES.length]]));
  const extra = o.fulfilled - r.naive.fulfilled;
  const sameSave = r.naive.totalCents - r.sameCoverage.totalCents;
  $("results").innerHTML = `
    <div class="stats kpis">
      <div class="stat"><b>${o.fulfilled}/${o.demand}</b><span>requests fulfilled${extra > 0 ? ` (+${extra} vs cheapest-supplier)` : ""}</span></div>
      <div class="stat"><b>${euro(o.totalCents)}</b><span>total incl. shipping${job.budgetCents ? ` · budget ${euro(job.budgetCents)}` : ""}</span></div>
      <div class="stat"><b>${o.suppliers.length}</b><span>consolidated purchase orders</span></div>
      <div class="stat"><b>${s.ms} ms</b><span>HiGHS ${esc(s.status)} · ${s.variables} vars · ${s.constraints} constraints</span></div>
    </div>
    <div class="panel insights"><h3>💡 What the optimizer found</h3><ul>${r.insights.map((i) => `<li>${esc(i)}</li>`).join("")}</ul>
      <small class="sub">Lexicographic MILP: first maximize fulfilled requests (subject to budget, capacity, price caps, deadlines, minimum orders and product policy), then minimize total cost. Objective ${euro(s.objectiveCents)} is re-checked by an independent cost evaluation: ${euro(s.evaluatedCents)}.</small>
    </div>
    <h3 class="h3">⚖️ Compared with buying from the cheapest supplier per item</h3>
    <div class="compare-plans">
      ${planColumn("🛒 Cheapest supplier per item", r.naive, false)}
      ${planColumn(`🧮 Jingle, same ${r.naive.fulfilled} gifts`, r.sameCoverage, sameSave >= 1000)}
      ${planColumn("🧮 Jingle, maximum coverage", o, true)}
    </div>
    <h3 class="h3">📦 Consolidated purchase orders</h3>
    <div class="pos">${o.suppliers
      .map(
        (sup) => `<div class="po" style="--tone:${tone[sup.shop]}">
          <div class="po-head"><b>${esc(sup.shop)}</b><span>${sup.units} units</span></div>
          ${sup.lines
            .map(
              (l) => `<div class="bitem"><img src="${esc(l.offer.image)}" alt="" referrerpolicy="no-referrer" />
                <div><a class="bname" href="${esc(l.offer.url)}" target="_blank" rel="noopener">${esc(l.offer.name)}</a><small>${l.units} × ${euro(l.offer.priceCents)} · arrives ~${l.offer.arrives}</small></div>
                <span class="price">${euro(l.lineCents)}</span></div>`,
            )
            .join("")}
          <div class="bfoot">
            <span>Products ${euro(sup.valueCents)}</span>
            ${sup.tier ? `<span class="tier">−${sup.tier.pct}% volume (≥${sup.tier.minUnits}): −${euro(sup.discountCents)}</span>` : ""}
            <span>${sup.freeShipping ? `🚚 Free shipping (${sup.parcels} parcels)` : `Shipping ${sup.parcels} × parcel = ${euro(sup.shippingCents)}`}</span>
            <span>Handling ${euro(sup.handlingCents)}</span>
            <b>Order total ${euro(sup.totalCents)}</b>
          </div>
          <a class="btn ghost po-dl" href="/api/bulk/jobs/${job.id}/po.csv?shop=${encodeURIComponent(sup.shop)}&pass=${encodeURIComponent(pass() ?? "")}">⬇ Purchase order CSV</a>
        </div>`,
      )
      .join("")}</div>
    <div class="center"><a class="btn" href="/api/bulk/jobs/${job.id}/po.csv?pass=${encodeURIComponent(pass() ?? "")}">⬇ All purchase orders (CSV)</a></div>
    <h3 class="h3">🎯 Fulfilment by purchasing group</h3>
    <div class="fulfil">${o.groups
      .map((g) => {
        const pct = g.demand ? Math.round((g.fulfilled / g.demand) * 100) : 0;
        const why = g.short.length ? `Short: ${g.short.map((x) => `${x.units} at ≤${euro(x.capCents)}`).join(", ")} (no more stock or offers within cap, deadline and budget)` : "Fully covered";
        return `<div class="frow"><div class="flabel"><b>${esc(g.label)}</b><small>${g.fulfilled}/${g.demand} · ${g.products} product${g.products === 1 ? "" : "s"}</small></div>
          <div class="fbar"><div style="width:${pct}%"></div></div><small class="fwhy">${esc(why)}</small></div>`;
      })
      .join("")}</div>
    ${r.excluded.length ? `<details class="panel"><summary>⏰ ${r.excluded.length} offers excluded by delivery deadline</summary><ul>${r.excluded.map((e) => `<li>${esc(e.offer.name)} (${esc(e.offer.shop)}): ${esc(e.reason)}</li>`).join("")}</ul></details>` : ""}`;
}

$("run").addEventListener("click", async () => {
  if (!analysis) return;
  $("run").disabled = true;
  $("opt-progress").hidden = false;
  $("opt-log").innerHTML = "";
  $("results").innerHTML = "";
  const budgetCents = Math.round(Number($("budget").value || 0) * 100);
  try {
    const { jobId } = await api(`/api/bulk/${analysis.id}/optimize`, {
      passId: pass(),
      budgetCents,
      maxProductsPerGroup: Number($("maxprod").value),
      handlingCents: Math.round(Number($("handling").value || 0) * 100),
      terms: readTerms(),
    });
    let shown = 0;
    let job;
    do {
      await sleep(800);
      job = await api(`/api/bulk/jobs/${jobId}`);
      for (const line of job.log.slice(shown)) {
        const div = document.createElement("div");
        div.textContent = line;
        $("opt-log").append(div);
      }
      shown = job.log.length;
      $("opt-bar").style.width = `${job.groupsTotal ? ((job.groupsDone + (job.result ? 1 : 0)) / (job.groupsTotal + 1)) * 100 : 5}%`;
    } while (job.running);
    if (job.error) throw new Error(job.error);
    renderResults({ ...job, budgetCents });
    $("results").scrollIntoView({ behavior: "smooth" });
  } catch (err) {
    $("opt-log").insertAdjacentHTML("beforeend", `<div>❌ ${esc(err.message)}</div>`);
  } finally {
    $("run").disabled = plan?.plan !== "workshop";
  }
});

import { api, esc, euro, offerCard, pass, renderPassBadge, renderStats } from "./shared.js";

const STAMPS = ["🎄", "⛄", "🦌", "🎁", "❄️", "🔔", "🍪", "⭐"];
const VERDICT = {
  great: ["🟢", "deal-great"],
  fair: ["🟡", "deal-fair"],
  high: ["🔴", "deal-high"],
  fake_discount: ["⚠️", "deal-fake"],
  unknown: ["⚪", "deal-unknown"],
};
const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fmtDate = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short" });

let letters = [];
const skipped = new Set();
let currentOrder = null;
const plan = await renderPassBadge();

function drawLetters() {
  $("letter-grid").innerHTML = letters
    .map(
      (l, i) => `<article class="letter ${skipped.has(i) ? "off" : ""}" data-i="${i}" style="--tilt:${((i * 37) % 7) - 3}deg">
        <span class="stamp">${STAMPS[i % STAMPS.length]}</span>
        <h4>${esc(l.kid)}${l.age ? `, ${l.age}` : ""}</h4>
        <small>📍 ${esc(l.city || "Somewhere on Earth")}</small>
        <p>"${esc(l.letter)}"</p>
      </article>`,
    )
    .join("");
  const active = letters.length - skipped.size;
  $("go").textContent = `🧝 Price-hunt ${active} letter${active === 1 ? "" : "s"}`;
}

$("letter-grid").addEventListener("click", (e) => {
  const card = e.target.closest(".letter");
  if (!card) return;
  const i = Number(card.dataset.i);
  skipped.has(i) ? skipped.delete(i) : skipped.add(i);
  drawLetters();
});

function addLetters(newOnes) {
  letters = [...newOnes, ...letters];
  const shifted = [...skipped].map((i) => i + newOnes.length);
  skipped.clear();
  shifted.forEach((i) => skipped.add(i));
  drawLetters();
}

$("compose").addEventListener("submit", (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  addLetters([{ kid: f.get("kid"), city: f.get("city"), letter: f.get("letter") }]);
  e.target.reset();
});

$("bulk-note").innerHTML =
  plan?.plan === "workshop"
    ? "🏭 Workshop plan: up to 200 letters per batch."
    : `Free, One-time and Elf Pass: up to 12 letters per batch. <a href="/pricing">Workshop</a> unlocks 200.`;
$("bulk-add").addEventListener("click", () => {
  const parsed = $("bulk").value
    .split("\n")
    .map((line) => line.match(/^\s*([^,:]+?)\s*(?:,\s*([^:]+?))?\s*:\s*(.+)$/))
    .filter(Boolean)
    .map(([, kid, city, letter]) => ({ kid, city: city ?? "", letter }));
  if (!parsed.length) return;
  addLetters(parsed);
  $("bulk").value = "";
  $("bulk-status").textContent = `Added ${parsed.length} letters.`;
});

function dealBadge(d) {
  if (!d) return "";
  const [icon, cls] = VERDICT[d.verdict];
  const sources = d.sources.map((s) => `<li>${s.url ? `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.name)}</a>` : esc(s.name)}: ${esc(s.detail)}</li>`).join("");
  return `<details class="deal ${cls}">
    <summary>${icon} ${esc(d.label)} <span class="conf">${d.confidence} confidence</span></summary>
    ${sources ? `<ul>${sources}</ul>` : ""}
    ${d.marketLowCents ? `<div class="mkt">Lowest price anywhere in Finland right now: ${euro(d.marketLowCents)}</div>` : ""}
  </details>`;
}

function wishRow(w, kid, locked) {
  if (!w.cheapest) return `<div class="wish-miss">🔎 "${esc(w.wish)}": no in-stock match in Finnish shops</div>`;
  const c = w.cheapest;
  if (locked) {
    return `<div class="wish locked">
      <div class="thumb"><img src="${esc(c.image)}" alt="" loading="lazy" referrerpolicy="no-referrer" /></div>
      <div class="wish-body"><div class="why">wish: "${esc(w.wish)}"</div><div><b>${esc(c.name)}</b></div>
      <div class="compare"><span class="lock-chip">🔒 best price, shop and deal check hidden</span></div></div>
      <div class="wish-price"><span class="price blur">€00.00</span></div>
    </div>`;
  }
  const saved = w.medianCents - c.priceCents;
  const canWatch = !!plan;
  return `<div class="wish">
    <a class="thumb" href="${esc(c.url)}" target="_blank" rel="noopener"><img src="${esc(c.image)}" alt="" loading="lazy" referrerpolicy="no-referrer" /></a>
    <div class="wish-body">
      <div class="why">wish: "${esc(w.wish)}"</div>
      <div><b>${esc(c.name)}</b></div>
      ${w.equivalent ? `<div class="equiv">♻️ ${esc(w.equivalent.reason)}</div>` : ""}
      <div class="compare">
        <a class="best" href="${esc(c.url)}" target="_blank" rel="noopener">✅ ${esc(c.shop)} ${euro(c.priceCents)}</a>
        ${w.alternatives.map((a) => `<a class="alt" href="${esc(a.url)}" target="_blank" rel="noopener">${esc(a.shop)} ${euro(a.priceCents)}</a>`).join("")}
      </div>
      ${dealBadge(w.deal)}
    </div>
    <div class="wish-price">
      <span class="price">${euro(c.priceCents)}</span>
      ${saved > 0 ? `<span class="saved">−${euro(saved)} vs median</span>` : ""}
      ${
        canWatch
          ? `<button class="watch-btn" data-kid="${esc(kid)}" data-wish="${esc(w.wish)}">👁 Watch</button>`
          : `<a class="watch-btn" href="/pricing">👁 Watch · Elf Pass</a>`
      }
    </div>
  </div>`;
}

function drawCart(kids, order) {
  const locked = order ? order.locked : !plan;
  const html = kids
    .filter((k) => k.wishes.length)
    .map((k) => `<div class="cart-kid"><h4>🎁 ${esc(k.kid)} <small style="color:var(--frost)">· ${esc(k.city)}</small></h4>${k.wishes.map((w) => wishRow(w, k.kid, locked)).join("")}</div>`)
    .join("");
  let bar = "";
  if (order?.locked) {
    bar = `<div class="checkout-bar unlock">
      <div>
        <div class="total">Jingle found <span class="saved-big">${euro(order.savedCents)}</span> in savings</div>
        <small>${order.itemCount} gifts matched in real Finnish shops. Unlock exact prices, shop links, deal checks and the cheapest basket with shipping.</small>
      </div>
      <div class="unlock-actions">
        <a class="btn" href="${esc(order.checkoutUrl)}">🔓 Unlock for ${euro(order.feeCents)} (10% of savings)</a>
        <a class="btn ghost" href="/pricing">🎟️ Or get Elf Pass €4.99/mo</a>
      </div>
    </div>`;
  } else if (order) {
    bar = `<div class="checkout-bar">
      <div>
        <div class="total">${euro(order.totalCents)} <small class="strike">${euro(order.medianTotalCents)}</small></div>
        <small>${order.itemCount} gifts · Jingle saved you <b class="saved-big">${euro(order.savedCents)}</b> vs the median offer</small>
      </div>
      <span class="banner" style="margin:0">✅ Unlocked${order.unlockedBy === "pass" ? " with your pass" : ""}. Plan your basket below.</span>
    </div>`;
  }
  $("cart").innerHTML = (html || `<p class="sub">Jingle is running through the aisles…</p>`) + bar;
  $("planner").hidden = !order || order.locked;
}

$("cart").addEventListener("click", async (e) => {
  const b = e.target.closest("button.watch-btn");
  if (!b || !currentOrder) return;
  b.disabled = true;
  try {
    await api("/api/watches", { passId: pass(), orderId: currentOrder.id, kid: b.dataset.kid, wish: b.dataset.wish });
    b.textContent = "👁 Watching";
    loadWatches();
  } catch (err) {
    b.textContent = err.message;
  }
});

$("go").addEventListener("click", async () => {
  const batch = letters.filter((_, i) => !skipped.has(i));
  if (!batch.length) return;
  $("go").disabled = true;
  $("stage").hidden = false;
  $("planner").hidden = true;
  $("log").innerHTML = "";
  drawCart([]);
  try {
    const { jobId } = await api("/api/elf/shop", { letters: batch, passId: pass() });
    let shown = 0;
    let job;
    do {
      await sleep(800);
      job = await api(`/api/elf/jobs/${jobId}`);
      for (const line of job.log.slice(shown)) {
        const div = document.createElement("div");
        div.textContent = line;
        $("log").append(div);
      }
      shown = job.log.length;
      $("log").scrollTop = $("log").scrollHeight;
      $("bar").style.width = `${job.wishesTotal ? (job.wishesDone / job.wishesTotal) * 100 : 3}%`;
      drawCart(job.kids);
    } while (job.running);
    if (job.error) throw new Error(job.error);
    await showOrder(job.orderId);
    history.replaceState(null, "", `/?order=${job.orderId}`);
    renderStats($("stats"));
    loadFinland();
  } catch (err) {
    $("log").insertAdjacentHTML("beforeend", `<div>❌ ${esc(err.message)}</div>`);
  } finally {
    $("go").disabled = false;
  }
});

async function showOrder(id) {
  currentOrder = await api(`/api/orders/${id}?pass=${encodeURIComponent(pass() ?? "")}`);
  drawCart(currentOrder.kids, currentOrder);
  $("report").hidden = plan?.plan !== "workshop";
  if (!currentOrder.locked) planBasket();
}

function basketHtml(b) {
  const shops = b.shops
    .map(
      (s) => `<div class="bshop">
        <div class="bshop-head"><b>${esc(s.shop)}</b><span>${s.items.length} gift${s.items.length === 1 ? "" : "s"}</span></div>
        ${s.items
          .map(
            (i) => `<div class="bitem"><img src="${esc(i.offer.image)}" alt="" referrerpolicy="no-referrer" />
              <div><div class="bname">${esc(i.offer.name)}</div><small>${esc(i.kid)} · arrives ~${fmtDate(i.arrives)}</small></div>
              <span class="price">${euro(i.offer.priceCents)}</span></div>`,
          )
          .join("")}
        <div class="bfoot">
          <span>Subtotal ${euro(s.subtotalCents)}</span>
          <span>${s.shippingCents ? `Shipping ${euro(s.shippingCents)}${s.estimated ? " (est.)" : ""}` : "🚚 Free shipping"}${
            s.freeOverCents && s.shippingCents ? ` · free over ${euro(s.freeOverCents)}` : ""
          }</span>
        </div>
      </div>`,
    )
    .join("");
  const notes = [
    ...b.dropped.map((d) => `💸 Left out to stay on budget: ${esc(d.kid)}'s "${esc(d.wish)}" (${euro(d.priceCents)})`),
    ...b.late.map((l) => `⏰ ${esc(l.kid)}'s "${esc(l.wish)}" can't arrive by ${fmtDate(b.deadline)}${l.earliest ? ` (earliest ~${fmtDate(l.earliest)})` : ""}`),
    ...b.missing.map((m) => `🔎 ${esc(m.kid)}'s "${esc(m.wish)}" wasn't found in stock`),
  ];
  return `<div class="bsummary">
      <div><span>Gifts</span><b>${euro(b.itemsCents)}</b></div>
      <div><span>Shipping (${b.shops.length} shop${b.shops.length === 1 ? "" : "s"})</span><b>${euro(b.shippingCents)}</b></div>
      <div><span>Total to pay</span><b class="saved-big">${euro(b.totalCents)}</b></div>
      ${
        b.basketSavingsCents > 0
          ? `<div class="bwin"><span>vs cheapest-per-item (${euro(b.naiveTotalCents)} incl. ${euro(b.naiveShippingCents)} shipping)</span><b>−${euro(b.basketSavingsCents)}</b></div>`
          : ""
      }
    </div>
    ${b.budgetCents ? `<div class="banner ${b.totalCents <= b.budgetCents ? "" : "err"}">💶 Budget ${euro(b.budgetCents)}: ${b.totalCents <= b.budgetCents ? `fits, with ${euro(b.budgetCents - b.totalCents)} to spare` : "can't fit everything"}</div>` : ""}
    ${notes.length ? `<ul class="bnotes">${notes.map((n) => `<li>${n}</li>`).join("")}</ul>` : ""}
    <div class="bshops">${shops}</div>`;
}

async function planBasket() {
  if (!currentOrder || currentOrder.locked) return;
  $("basket").innerHTML = `<p class="sub">Jingle is trying every shop combination…</p>`;
  try {
    const b = await api(`/api/orders/${currentOrder.id}/basket`, {
      passId: pass(),
      budgetCents: Math.round(Number($("budget").value || 0) * 100),
      deadline: $("deadline").value,
    });
    $("basket").innerHTML = basketHtml(b);
  } catch (err) {
    $("basket").innerHTML = `<div class="banner err">${esc(err.message)}</div>`;
  }
}
$("plan-form").addEventListener("submit", (e) => {
  e.preventDefault();
  planBasket();
});
$("report").addEventListener("click", () => {
  if (currentOrder) location.href = `/api/orders/${currentOrder.id}/report.csv?pass=${encodeURIComponent(pass() ?? "")}`;
});

function sparkline(history) {
  if (history.length < 2) return "";
  const ps = history.map((h) => h.priceCents);
  const [min, max] = [Math.min(...ps), Math.max(...ps)];
  const pts = ps.map((p, i) => `${(i / (ps.length - 1)) * 100},${max === min ? 15 : 28 - ((p - min) / (max - min)) * 26}`).join(" ");
  return `<svg class="spark" viewBox="0 0 100 30" preserveAspectRatio="none"><polyline points="${pts}" /></svg>`;
}

async function loadWatches(check = false) {
  if (!plan) {
    $("watchlist").innerHTML = `<div class="panel locked-panel">👁 Price watching and alerts are part of the <a href="/pricing">Elf Pass</a>. Jingle re-reads each product page live and tells you when to buy.</div>`;
    return;
  }
  const data = check ? await api("/api/watches/check", { passId: pass() }) : await api(`/api/watches?pass=${encodeURIComponent(pass())}`);
  $("watch-run").textContent = data.status.lastRun ? `Last check ${new Date(data.status.lastRun).toLocaleString("fi-FI")}` : "";
  $("watchlist").innerHTML = data.items.length
    ? data.items
        .map(
          (w) => `<div class="watch">
            <img src="${esc(w.image)}" alt="" referrerpolicy="no-referrer" />
            <div class="watch-body">
              <div><b>${esc(w.name)}</b> <small>· ${esc(w.shop)}</small></div>
              <div class="watch-prices">Now <b>${euro(w.lastCents)}</b> · started ${euro(w.startCents)}${w.targetCents ? ` · 🎯 target ${euro(w.targetCents)}` : ""} · ${w.history.length} price points</div>
              ${sparkline(w.history)}
              ${w.alerts.slice(0, 3).map((a) => `<div class="alert alert-${a.kind}">${esc(a.message)} <small>${new Date(a.at).toLocaleString("fi-FI")}</small></div>`).join("")}
            </div>
            <a class="watch-link" href="${esc(w.url)}" target="_blank" rel="noopener">Open ↗</a>
          </div>`,
        )
        .join("")
    : `<p class="sub">No watches yet. Press 👁 Watch on any gift in an unlocked cart.</p>`;
}
$("watch-check").addEventListener("click", async () => {
  $("watch-check").disabled = true;
  $("watch-check").textContent = "⏳ Re-reading shop pages live…";
  await loadWatches(true).catch((err) => ($("watchlist").innerHTML = `<div class="banner err">${esc(err.message)}</div>`));
  $("watch-check").disabled = false;
  $("watch-check").textContent = "🔄 Check prices now";
});
$("watch-check").hidden = !plan;

async function checkReturningOrder() {
  const id = new URLSearchParams(location.search).get("order");
  if (!id) return;
  const banner = $("order-banner");
  try {
    let order = await api(`/api/orders/${id}?pass=${encodeURIComponent(pass() ?? "")}`);
    for (let i = 0; i < 5 && order.locked && new URLSearchParams(location.search).has("checkout_id"); i++) {
      banner.innerHTML = `<div class="banner wait">⏳ Waiting for CREEM to confirm the payment…</div>`;
      await sleep(2000);
      order = await api(`/api/orders/${id}?pass=${encodeURIComponent(pass() ?? "")}`);
    }
    banner.innerHTML = order.locked
      ? `<div class="banner wait">🔒 This wish list is waiting to be unlocked.</div>`
      : order.unlockedBy === "fee"
        ? `<div class="banner">🎉 Unlocked with CREEM for ${euro(order.feeCents)}. You saved ${euro(order.savedCents)} on ${order.itemCount} gifts. Ho ho ho!</div>`
        : "";
    $("stage").hidden = false;
    $("log").innerHTML = `<div>🧝 Wish list ${esc(order.id)} restored.</div>`;
    await showOrder(id);
    renderStats($("stats"));
  } catch (err) {
    banner.innerHTML = `<div class="banner err">${esc(err.message)}</div>`;
  }
}

const fi = { q: "", shop: "", category: "" };
let fiPolling = false;

async function loadFinland() {
  const data = await api(`/api/finland?${new URLSearchParams(fi)}`);
  const st = data.status;
  const shopsWithItems = data.shops.filter((s) => s.count > 0);
  $("fi-shops").innerHTML = [{ name: "", count: shopsWithItems.reduce((n, s) => n + s.count, 0) }, ...shopsWithItems]
    .map((s) => `<button class="chip ${s.name === fi.shop ? "on" : ""}" data-shop="${esc(s.name)}">${s.name ? esc(s.name) : "All shops"} · ${s.count}</button>`)
    .join("");
  $("fi-cat").innerHTML =
    `<option value="">All categories</option>` +
    data.categories.map((c) => `<option ${c === fi.category ? "selected" : ""}>${esc(c)}</option>`).join("");
  $("fi-sub").textContent = data.scrapedAt
    ? `${data.total} real products with photos from ${shopsWithItems.length} Finnish shops, read by Keenable (last scrape ${new Date(data.scrapedAt).toLocaleString("fi-FI")}).`
    : "Keenable is searching real Finnish web shops for the first time…";
  $("fi-status").innerHTML = st.running
    ? `<div class="banner wait">🔎 Keenable is ${esc(st.phase)}… ${st.done}/${st.total}</div>`
    : st.error
      ? `<div class="banner err">Scrape failed: ${esc(st.error)}</div>`
      : "";
  $("fi-scrape").disabled = st.running;
  $("fi-products").innerHTML = data.items.map(offerCard).join("");
  if (st.running && !fiPolling) {
    fiPolling = true;
    while ((await api("/api/finland")).status.running) await sleep(3000);
    fiPolling = false;
    loadFinland();
  }
}

$("fi-shops").addEventListener("click", (e) => {
  if (e.target.dataset.shop === undefined) return;
  fi.shop = e.target.dataset.shop;
  loadFinland();
});
$("fi-cat").addEventListener("change", (e) => ((fi.category = e.target.value), loadFinland()));
let fiT;
$("fi-q").addEventListener("input", (e) => {
  clearTimeout(fiT);
  fiT = setTimeout(() => ((fi.q = e.target.value), loadFinland()), 250);
});
$("fi-scrape").addEventListener("click", async () => {
  await api("/api/finland/scrape", {});
  loadFinland();
});

renderStats($("stats"));
letters = await api("/api/letters");
drawLetters();
loadFinland();
loadWatches();
checkReturningOrder();

import { api, esc, euro, renderPassBadge, renderStats, savePass } from "./shared.js";

const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FALLBACK_SAVED_PCT = 15;

async function renderTraction() {
  const stats = await api("/api/stats");
  renderStats($("stats"));
  $("traction").innerHTML = [
  ["💳", stats.payingCustomers, "paying customers"],
  ["🧝", euro(stats.feesCents), `finder fees from ${stats.feesPaid} wish lists`],
  ["🎟️", euro(stats.mrrCents), `MRR from ${stats.activeSubscriptions} subscriptions`],
  ["🎅", euro(stats.donatedCents), "donated on Ask Santa"],
  ["💰", euro(stats.savedCents), `saved across ${stats.wishListsHunted} hunted wish lists`],
  ["📉", `${stats.savedPct || "-"}%`, "average saving vs. median offer"],
  ["⚠️", stats.badDealsFlagged, "overpriced or fake discounts flagged"],
  ["👁", stats.watches, "products under price watch"],
  ["🎁", stats.giftsFound, "gifts matched in real shops"],
]
    .map(([e, b, t]) => `<div class="stat"><span class="t-emoji">${e}</span><b>${b}</b><span>${t}</span></div>`)
    .join("");
  return stats;
}
const stats = await renderTraction();

const pct = stats.savedPct || FALLBACK_SAVED_PCT;
$("calc-sub").textContent = stats.savedPct
  ? `Jingle's real wish-list runs land ${pct}% below the median matching offer. Move the slider to your gift budget.`
  : `Assuming a ${pct}% saving until Jingle has run some wish lists. Move the slider to your gift budget.`;
function calc() {
  const budget = Number($("budget").value) * 100;
  const saved = Math.round((budget * pct) / 100);
  const fee = Math.max(100, Math.round(saved * 0.1));
  $("budget-out").textContent = euro(budget);
  $("c-saved").textContent = euro(saved);
  $("c-fee").textContent = euro(fee);
  $("c-keep").textContent = euro(saved - fee);
}
$("budget").addEventListener("input", calc);
calc();

document.querySelectorAll("[data-plan]").forEach((b) =>
  b.addEventListener("click", async () => {
    b.disabled = true;
    try {
      const { checkoutUrl } = await api("/api/subscribe", { plan: b.dataset.plan });
      location.href = checkoutUrl;
    } catch (err) {
      $("plan-error").innerHTML = `<div class="banner err">${esc(err.message)}</div>`;
      b.disabled = false;
    }
  }),
);

async function loadFacts() {
  const m = await api("/api/market");
  if (!m.facts.length) {
    $("facts").innerHTML = `<p class="sub">Keenable is researching the market… refresh in a minute.</p>`;
    return;
  }
  $("market-sub").textContent = `Keenable searched the web and quoted each fact straight from the source page (researched ${new Date(m.at).toLocaleDateString("fi-FI")}).`;
  $("facts").innerHTML = m.facts
    .map(
      (f) => `<article class="fact">
        <b class="fig">${esc(f.figure)}</b>
        <p>${esc(f.claim)}</p>
        <blockquote>"${esc(f.quote)}"</blockquote>
        <a href="${esc(f.url)}" target="_blank" rel="noopener">${esc(f.title || new URL(f.url).hostname)} ↗</a>
      </article>`,
    )
    .join("");
}
loadFacts();

const subId = new URLSearchParams(location.search).get("sub");
if (subId) {
  let sub = await api(`/api/subscriptions/${subId}`);
  for (let i = 0; i < 5 && sub.status !== "active"; i++) {
    $("sub-banner").innerHTML = `<div class="banner wait">⏳ Confirming your subscription with CREEM…</div>`;
    await sleep(2000);
    sub = await api(`/api/subscriptions/${subId}`);
  }
  if (sub.status === "active") savePass(sub.id);
  $("sub-banner").innerHTML =
    sub.status === "active"
      ? `<div class="banner">🎉 Welcome aboard! Your ${sub.plan === "elf_pass" ? "Elf Pass" : "Workshop plan"} is active, paid via CREEM.</div>`
      : `<div class="banner wait">💳 We haven't received this subscription payment yet.</div>`;
  renderTraction();
}
renderPassBadge();

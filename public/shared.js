export const euro = (cents) => `€${(cents / 100).toLocaleString("en-IE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

export async function api(path, body) {
  const res = await fetch(path, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {});
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
  return data;
}

const PASS_KEY = "npq_pass";
export const pass = () => localStorage.getItem(PASS_KEY);
export const savePass = (id) => localStorage.setItem(PASS_KEY, id);

export async function renderPassBadge() {
  const id = pass();
  const sub = id ? await api(`/api/subscriptions/${id}`).catch(() => null) : null;
  const active = sub?.status === "active" ? sub : null;
  if (id && !active) localStorage.removeItem(PASS_KEY);
  document.querySelectorAll("[data-pass]").forEach((el) => {
    el.textContent = active ? (active.plan === "workshop" ? "🏭 Workshop" : "🎟️ Elf Pass") : "Free plan";
    el.classList.toggle("on", !!active);
  });
  return active;
}

export async function renderStats(el) {
  const s = await api("/api/stats");
  document.querySelectorAll("[data-mode]").forEach((m) => (m.textContent = `CREEM ${s.mode} mode`));
  el.innerHTML = [
    [s.realProducts.toLocaleString(), `real products from ${s.shops} Finnish shops`],
    [euro(s.savedCents), `saved by Jingle${s.savedPct ? ` (${s.savedPct}% below median)` : ""}`],
    [s.payingCustomers.toLocaleString(), "paying customers via CREEM"],
    [euro(s.donatedCents), "donated to Santa's fund"],
  ]
    .map(([b, t]) => `<div class="stat"><b>${b}</b><span>${t}</span></div>`)
    .join("");
}

export const offerCard = (p) => `<div class="product real">
  <div class="art"><img src="${esc(p.image)}" alt="${esc(p.name)}" loading="lazy" referrerpolicy="no-referrer" onerror="this.closest('.product').remove()"><span class="flag">${esc(p.shop)}</span></div>
  <div class="name">${esc(p.name)}</div>
  <div class="desc">${esc(p.description ?? "")}</div>
  <div class="meta">${esc(p.category)}${p.age ? ` · ${esc(p.age)}` : ""}</div>
  <div class="row"><span class="price">${euro(p.priceCents)}</span>
  ${p.inStock === false ? `<span class="stock-low">out of stock</span>` : p.inStock ? `<span class="in-stock">in stock</span>` : ""}</div>
  <a class="shop" href="${esc(p.url)}" target="_blank" rel="noopener">View at ${esc(p.shop)} ↗</a>
</div>`;

function snow() {
  const canvas = document.getElementById("snow");
  const ctx = canvas.getContext("2d");
  let flakes = [];
  const resize = () => {
    canvas.width = innerWidth * devicePixelRatio;
    canvas.height = innerHeight * devicePixelRatio;
    const count = Math.min(220, Math.round(innerWidth / 6));
    flakes = Array.from({ length: count }, () => ({
      x: Math.random() * canvas.width,
      y: Math.random() * canvas.height,
      r: (Math.random() * 2.4 + 0.6) * devicePixelRatio,
      v: Math.random() * 0.8 + 0.3,
      d: Math.random() * Math.PI * 2,
    }));
  };
  const tick = () => {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "rgba(255,255,255,0.85)";
    for (const f of flakes) {
      f.y += f.v * devicePixelRatio;
      f.d += 0.01;
      f.x += Math.sin(f.d) * 0.4 * devicePixelRatio;
      if (f.y > canvas.height) { f.y = -5; f.x = Math.random() * canvas.width; }
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      ctx.fill();
    }
    requestAnimationFrame(tick);
  };
  addEventListener("resize", resize);
  resize();
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches) tick();
}
snow();

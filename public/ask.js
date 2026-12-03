import { api, esc, euro, renderStats } from "./shared.js";

const $ = (id) => document.getElementById(id);
const WHO = { santa: { face: "🎅", name: "Santa", amount: "€5" }, elf: { face: "🧝", name: "Jingle", amount: "€2" } };
const IDEAS = [
  "How do the reindeer fly?",
  "How many cookies do you eat on Christmas Eve?",
  "How fast does the sleigh go?",
  "What's the weather like at the North Pole?",
  "Am I on the nice list?",
  "Why do we hang stockings?",
];
let persona = "elf";

function setPersona(p) {
  persona = p;
  document.querySelectorAll(".persona").forEach((b) => b.classList.toggle("on", b.dataset.p === p));
  $("send").textContent = `✉️ Donate ${WHO[p].amount} & send to ${WHO[p].name}`;
}
document.querySelectorAll(".persona").forEach((b) => b.addEventListener("click", () => setPersona(b.dataset.p)));

$("ideas").innerHTML = IDEAS.map((q) => `<button type="button" class="chip">${esc(q)}</button>`).join("");
$("ideas").addEventListener("click", (e) => {
  if (e.target.classList.contains("chip")) $("ask").question.value = e.target.textContent;
});

$("ask").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  $("send").disabled = true;
  $("ask-error").innerHTML = "";
  try {
    const { checkoutUrl } = await api("/api/ask", { name: f.get("name"), question: f.get("question"), persona });
    location.href = checkoutUrl;
  } catch (err) {
    $("ask-error").innerHTML = `<div class="banner err">${esc(err.message)}</div>`;
    $("send").disabled = false;
  }
});

const letterHtml = (q) => `<article class="reply">
  <p class="q">${esc(q.name)} asked ${WHO[q.persona].name} (${euro(q.cents)} donated): "${esc(q.question)}"</p>
  <p class="a">${esc(q.answer)}</p>
  ${q.sources?.length ? `<div class="src">🔎 Elf research notes via Keenable: ${q.sources.map((s) => `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.title)}</a>`).join(" · ")}</div>` : ""}
</article>`;

async function showResult(id) {
  const box = $("result");
  box.hidden = false;
  const waiting = (msg) =>
    (box.innerHTML = `<div class="center"><span class="envelope">✉️</span><h2>${msg}</h2><p class="sub">This takes a few seconds. Reindeer are fast, but not that fast.</p></div>`);
  waiting("Checking your donation with CREEM…");
  for (let attempt = 0; attempt < 40; attempt++) {
    const q = await api(`/api/questions/${id}`);
    if (q.status === "answered") {
      box.innerHTML = `<h2>${WHO[q.persona].face} ${WHO[q.persona].name} wrote back!</h2>${letterHtml(q)}
        <div class="center"><a class="btn ghost" href="/ask">✍️ Ask another question</a></div>`;
      renderStats($("stats"));
      loadWall();
      return;
    }
    if (q.status === "awaiting_payment" && attempt > 4) {
      box.innerHTML = `<div class="banner wait">💳 We haven't received the donation for this letter yet. Finished paying? Refresh in a moment.</div>`;
      return;
    }
    if (q.error && attempt > 2) {
      box.innerHTML = `<div class="banner err">🌨️ A blizzard knocked out the elf research desk: ${esc(q.error)}. Refresh to try again, your donation is safe.</div>`;
      return;
    }
    waiting(q.status === "awaiting_payment" ? "Checking your donation with CREEM…" : `${WHO[q.persona].name} is researching your answer…`);
    await new Promise((r) => setTimeout(r, 2000));
  }
}

async function loadWall() {
  const wall = await api("/api/wall");
  $("wall").innerHTML = wall.length ? wall.map(letterHtml).join("") : `<p class="sub">No letters yet. Be the first!</p>`;
}

renderStats($("stats"));
loadWall();
const qid = new URLSearchParams(location.search).get("q");
if (qid) showResult(qid);

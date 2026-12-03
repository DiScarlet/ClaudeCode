import type { Table } from "./ingest";

export type Field = "id" | "requester" | "contact" | "text" | "quantity" | "maxUnit" | "budget" | "age" | "deadline" | "notes";

export type Spec = { ageMin?: number; ageMax?: number; connectivity?: "wireless" | "wired"; color?: string; theme?: string };

export type BulkRequest = {
  row: number;
  id: string | null;
  requester: string;
  contact: string;
  text: string;
  category: string | null;
  quantity: number;
  maxUnitCents: number | null;
  budgetCents: number | null;
  deadline: string | null;
  spec: Spec;
  confidence: number;
  missing: string[];
  selfConflict: string | null;
};

export type Category = { key: string; label: string; keywords: string[]; query: string; ageSensitive: boolean; minAge?: number; is: string };

export const CATEGORIES: Category[] = [
  { key: "lego", label: "LEGO building sets", keywords: ["lego", "duplo", "rakennussarja", "rakennuslelu", "building set", "building blocks", "brick set", "palikat", "rakennuspalikat"], query: "LEGO rakennussarja", ageSensitive: true, minAge: 4, is: "a genuine LEGO-brand building set" },
  { key: "headphones", label: "Headphones", keywords: ["headphones", "headset", "kuulokkeet", "earbuds", "nappikuulokkeet", "kuulokkeita"], query: "kuulokkeet", ageSensitive: false, is: "a pair of headphones (over-ear, on-ear or earbuds; kids' or regular models are both fine)" },
  { key: "stem", label: "STEM kits", keywords: ["stem", "science kit", "tiedesetti", "tiedepakkaus", "robot kit", "robotics", "robotti", "coding", "ohjelmointi", "koodaus", "chemistry set", "kemiasetti", "experiment kit", "kokeilusetti", "science set"], query: "tiedesarja kokeilusarja STEM science kit", ageSensitive: true, minAge: 5, is: "a science, experiment, robotics or coding kit (NOT a regular construction toy such as LEGO, and not a book)" },
  { key: "plush", label: "Plush toys", keywords: ["plush", "pehmolelu", "soft toy", "teddy", "nalle", "pehmo", "cuddly toy", "stuffed animal"], query: "pehmolelu", ageSensitive: false, is: "a plush / soft toy" },
  { key: "boardgame", label: "Board games", keywords: ["board game", "lautapeli", "perhepeli", "family game", "card game", "korttipeli"], query: "lautapeli perhepeli", ageSensitive: false, is: "a board game" },
  { key: "puzzle", label: "Jigsaw puzzles", keywords: ["jigsaw", "puzzle", "palapeli"], query: "palapeli lapsille", ageSensitive: false, is: "a jigsaw puzzle" },
  { key: "art", label: "Art & craft kits", keywords: ["art kit", "craft kit", "askartelu", "askartelusetti", "crayons", "värikynät", "drawing set", "piirustus", "maalaus"], query: "askartelusetti lapsille", ageSensitive: false, is: "an art or craft kit" },
  { key: "ball", label: "Footballs", keywords: ["football", "jalkapallo", "soccer ball"], query: "jalkapallo", ageSensitive: false, is: "a football (soccer ball)" },
];

const HEADERS: [Field, string[]][] = [
  ["id", ["requestid", "id", "tunnus", "pyyntoid", "ref"]],
  ["maxUnit", ["maxunitprice", "maxunit", "unitprice", "pricecap", "maxprice", "enimmaishinta", "maxhinta", "kappalehinta", "budgetperunit", "maxeur", "hinta"]],
  ["budget", ["totalbudget", "budjetti", "budget"]],
  ["quantity", ["quantity", "qty", "kpl", "maara", "amount", "count", "units", "lukumaara"]],
  ["deadline", ["neededby", "deadline", "due", "deliverydate", "toimitus", "mennessa", "tarvitaan"]],
  ["age", ["childage", "age", "ika", "agegroup", "ikaryhma"]],
  ["requester", ["organization", "organisation", "org", "school", "koulu", "requester", "department", "yksikko", "organisaatio", "team", "paivakoti"]],
  ["contact", ["contact", "recipient", "child", "lapsi", "vastaanottaja", "name", "nimi", "person"]],
  ["notes", ["notes", "specs", "specification", "lisatiedot", "comments", "requirements", "vaatimukset", "huom"]],
  ["text", ["request", "item", "product", "gift", "toive", "tuote", "description", "kuvaus", "what", "lahja"]],
];

const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]/g, "");

export function mapColumns(headers: string[]) {
  const map: Partial<Record<Field, number>> = {};
  headers.forEach((h, i) => {
    const f = fold(h);
    const hit = HEADERS.find(([field, syns]) => map[field] === undefined && syns.some((s) => f === s || (s.length > 3 && f.includes(s))));
    if (hit) map[hit[0]] = i;
  });
  return map;
}

const COLORS: Record<string, string> = {
  red: "red", punainen: "red", blue: "blue", sininen: "blue", pink: "pink", pinkki: "pink", vaaleanpunainen: "pink", black: "black", musta: "black",
  white: "white", valkoinen: "white", green: "green", vihrea: "green", yellow: "yellow", keltainen: "yellow", purple: "purple", violetti: "purple", lila: "purple",
};
const THEMES = ["duplo", "city", "friends", "technic", "classic", "star wars", "ninjago", "minecraft", "creator", "disney"];

const euroCents = (s: string) => {
  const m = s.replace(/\s/g, "").match(/(\d+(?:[.,]\d{1,2})?)/);
  return m ? Math.round(Number(m[1].replace(",", ".")) * 100) : null;
};

function parseDate(s: string): string | null {
  const t = s.trim();
  if (!t) return null;
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = t.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  if (/^\d{5}(\.\d+)?$/.test(t)) return new Date(Date.UTC(1899, 11, 30) + Number(t) * 86400_000).toISOString().slice(0, 10);
  return null;
}

function parseAge(s: string): Pick<Spec, "ageMin" | "ageMax"> {
  const range = s.match(/(\d{1,2})\s*[-–]\s*(\d{1,2})\s*(?:v\b|vuoti|years?|yrs?|yo\b|y\/o|-?vuotiaille)?/i);
  if (range && Number(range[2]) <= 18) return { ageMin: Number(range[1]), ageMax: Number(range[2]) };
  const single = s.match(/(?:age\s*|ikä\s*)?(\d{1,2})\s*(?:v\b|-?vuotia|years?\s*old|yrs?|yo\b|y\/o)|^\s*(\d{1,2})\s*$/i) ?? s.match(/\bage\s*(\d{1,2})\b/i);
  const n = Number(single?.[1] ?? single?.[2]);
  return n && n <= 18 ? { ageMin: n, ageMax: n } : {};
}

export function categorize(text: string): { category: Category | null; strength: number } {
  const t = ` ${text.toLowerCase()} `;
  let best: { category: Category; strength: number } | null = null;
  for (const c of CATEGORIES) {
    for (const k of c.keywords) {
      if (t.includes(k) && (!best || k.length > best.strength)) best = { category: c, strength: k.length };
    }
  }
  return best ?? { category: null, strength: 0 };
}

export function extractRequests(table: Table) {
  const cols = mapColumns(table.headers);
  const get = (r: string[], f: Field) => (cols[f] !== undefined ? (r[cols[f]!] ?? "").trim() : "");
  const requests: BulkRequest[] = table.rows.map((r, i) => {
    const text = get(r, "text") || r.filter(Boolean).join(" ");
    const notes = get(r, "notes");
    const all = `${text} ${notes}`;
    const lower = all.toLowerCase();
    const missing: string[] = [];

    let quantity = Number(get(r, "quantity").replace(",", "."));
    if (!(quantity > 0)) {
      const m = all.match(/(\d+)\s*(?:x\b|kpl|pcs|pieces|units|stk|×)/i) ?? text.match(/^\s*(\d+)\s+(?=[a-zA-ZäöåÄÖÅ])/);
      quantity = m ? Number(m[1]) : 1;
      if (!m) missing.push("quantity (assumed 1)");
    }

    let maxUnitCents = get(r, "maxUnit") ? euroCents(get(r, "maxUnit")) : null;
    if (!maxUnitCents) {
      const m = all.match(/(?:alle|under|max(?:imum)?|enint(?:ään)?|up to|<=?|korkeintaan|budget)\s*€?\s*(\d+(?:[.,]\d+)?)\s*(?:€|eur|euroa)?/i) ?? all.match(/(\d+(?:[.,]\d+)?)\s*(?:€|eur\b|euroa)/i);
      maxUnitCents = m ? euroCents(m[1]) : null;
      if (!m) missing.push("max unit price");
    }

    const spec: Spec = { ...parseAge(get(r, "age")) };
    if (spec.ageMin === undefined) Object.assign(spec, parseAge(all));
    const negatedWireless = /\b(no|ei|without|ilman)\s+(bluetooth|wireless|langato)\w*/gi;
    const wireless = /\b(wireless|bluetooth|langato\w*|bt\b)/i.test(lower.replace(negatedWireless, ""));
    const wired = /\b(wired|johdollise?t?|langallise?t?|3[.,]5\s*mm|jack|cable|kaapeli\w*)/i.test(lower) || negatedWireless.test(lower);
    if (wireless && !wired) spec.connectivity = "wireless";
    if (wired && !wireless) spec.connectivity = "wired";
    const unaccented = lower.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    const colorWord = Object.keys(COLORS).find((c) => new RegExp(`\\b${c}\\b`).test(unaccented));
    if (colorWord) spec.color = COLORS[colorWord];
    const theme = THEMES.find((th) => lower.includes(th));
    if (theme) spec.theme = theme;

    const { category, strength } = categorize(all);
    const confidence = Math.min(1, (category ? 0.45 + Math.min(strength, 10) * 0.02 : 0.1) + (missing.includes("max unit price") ? 0 : 0.15) + (spec.ageMin !== undefined ? 0.1 : 0) + (missing.length ? 0 : 0.1));

    return {
      row: i + 2,
      id: get(r, "id") || null,
      requester: get(r, "requester") || "Unknown requester",
      contact: get(r, "contact"),
      text,
      category: category?.key ?? null,
      quantity: Math.round(quantity),
      maxUnitCents,
      budgetCents: get(r, "budget") ? euroCents(get(r, "budget")) : null,
      deadline: parseDate(get(r, "deadline")),
      spec,
      confidence: Math.round(confidence * 100) / 100,
      missing,
      selfConflict: wireless && wired ? "asks for wireless and wired/no-Bluetooth in the same request" : null,
    };
  });
  return { cols, requests };
}

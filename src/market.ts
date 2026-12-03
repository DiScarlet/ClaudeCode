import { writeJson } from "./jsonfile";
import { readWithSchema, search } from "./keenable";

export type Fact = { figure: string; claim: string; quote: string; url: string; title?: string };

const QUESTIONS = [
  "how much do Finns spend on Christmas gifts per person this year",
  "Nordea survey 2026 Finns Christmas budget gifts euros",
  "share of Finnish consumers for whom price affects purchasing decisions",
  "how many children under 15 live in Finland Statistics Finland",
];

const SCHEMA = {
  type: "object",
  properties: {
    found: { type: "boolean", description: "true only if the page states a concrete figure that answers the question" },
    figure: { type: "string", description: "the headline number with unit, e.g. '€241' or '99%'" },
    claim_en: { type: "string", description: "one short English sentence stating the fact, with year and country" },
    quote: { type: "string", description: "the exact sentence from the page that contains the figure, verbatim" },
  },
  required: ["found"],
};

type Extract = { found: boolean; figure?: string; claim_en?: string; quote?: string };

const FILE = "data/market.json";
const file = Bun.file(FILE);
export const market: { facts: Fact[]; at: string | null } = (await file.exists()) ? await file.json() : { facts: [], at: null };

const digits = (s: string) => s.replace(/[^\d]/g, "");
const MIN_YEAR = new Date().getFullYear() - 2;
const isStale = (s: string) => (s.match(/\b(19|20)\d{2}\b/g) ?? []).some((y) => Number(y) < MIN_YEAR);

export async function researchMarket() {
  const facts: Fact[] = [];
  for (const question of QUESTIONS) {
    const hits = await search(question, 4).catch(() => []);
    if (!hits.length) continue;
    const pages = await readWithSchema<Extract>(hits.map((h) => h.url), SCHEMA).catch(() => []);
    const page = pages.find((p) => {
      const s = p.structured;
      return (
        s?.found && s.figure && s.quote && s.claim_en && s.quote.length < 320 &&
        s.quote.replace(/\s/g, "").includes(digits(s.figure).slice(0, 3)) && !isStale(`${s.claim_en} ${s.quote}`)
      );
    });
    if (page?.structured && !facts.some((f) => f.url === page.url)) {
      const s = page.structured;
      facts.push({ figure: s.figure!, claim: s.claim_en!, quote: s.quote!, url: page.url, title: page.title });
    }
  }
  if (facts.length) {
    market.facts = facts;
    market.at = new Date().toISOString();
    await writeJson(FILE, market, true);
  }
}

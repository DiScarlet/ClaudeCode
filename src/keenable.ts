const BASE = "https://api.keenable.ai/v1";
const KEY = process.env.KEENABLE_API_KEY;

export type SearchHit = { title: string; url: string; snippet?: string };

async function call<T>(endpoint: "search" | "fetch", body: unknown, retried = false): Promise<T> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (KEY) headers["X-API-Key"] = KEY;
  else headers["X-Keenable-Title"] = "North Pole HQ";
  const res = await fetch(`${BASE}/${endpoint}${KEY ? "" : "/public"}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(endpoint === "fetch" ? 60_000 : 25_000),
  });
  if (res.status === 429 && !retried) {
    const wait = Number(res.headers.get("retry-after") ?? 1);
    await Bun.sleep(Math.min(wait, 5) * 1000);
    return call(endpoint, body, true);
  }
  if (!res.ok) throw new Error(`Keenable ${endpoint} failed: ${res.status} ${await res.text()}`);
  return res.json() as Promise<T>;
}

export async function search(query: string, maxResults = 5, site?: string): Promise<SearchHit[]> {
  const data = await call<{ results: SearchHit[] }>("search", {
    query,
    max_results: maxResults,
    snippet_max_length: 280,
    ...(site && { site }),
  });
  return data.results ?? [];
}

type FetchResult<S = unknown> = {
  url: string;
  title?: string;
  content?: string;
  image?: string | null;
  images?: { url: string; alt: string | null }[];
  structured?: S;
  error?: { code: string };
};

export async function readWithSchema<S>(
  urls: string[],
  schema: object,
  opts: { images?: number; maxAgeHours?: number } = {},
): Promise<FetchResult<S>[]> {
  const data = await call<{ results: FetchResult<S>[] }>("fetch", {
    urls,
    content: { schema, max_chars: 200, ...(opts.images && { images: opts.images }) },
    ...(opts.maxAgeHours !== undefined && { retrieval: { max_age_hours: opts.maxAgeHours } }),
  });
  return data.results ?? [];
}

export async function readWithPrompt(urls: string[], prompt: string): Promise<FetchResult[]> {
  const data = await call<{ results: FetchResult[] }>("fetch", { urls, content: { prompt } });
  return data.results ?? [];
}

export type Persona = "santa" | "elf";

const VOICES: Record<Persona, string> = {
  santa:
    "You are Santa Claus at the North Pole: warm, jolly, wise, a little funny. Start with a hearty 'Ho ho ho'. Sign off as 'Santa 🎅'.",
  elf:
    "You are Jingle, a cheeky, hyperactive workshop elf who loves glitter, candy canes and gossip about the reindeer. Use playful elf slang. Sign off as 'Jingle the Elf 🧝'.",
};

export async function answerAs(persona: Persona, name: string, question: string) {
  let hits = await search(question, 5);
  if (hits.length === 0) hits = await search(`Santa Claus Christmas ${question}`, 5);
  const prompt = `${VOICES[persona]}
${name || "A kind stranger"} just donated to help you buy presents for every child on Earth, and asked you: "${question}".
Answer them in character in 3-5 sentences. Weave in real facts from this page when they help; if the page is not relevant, answer from Christmas lore instead.
Thank them for their donation. Never mention "the page", "the article", "the text" or websites.`;
  const pages = hits.length ? await readWithPrompt(hits.slice(0, 3).map((h) => h.url), prompt) : [];
  const used = pages.find((p) => p.content && !p.error);
  if (!used?.content) throw new Error("Keenable could not read any page for this question");
  return {
    answer: used.content.trim(),
    sources: hits.slice(0, 3).map(({ title, url }) => ({ title, url })),
    groundedOn: used.url,
  };
}

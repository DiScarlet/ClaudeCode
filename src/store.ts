import { writeJson } from "./jsonfile";
import { mkdirSync } from "node:fs";
import type { Persona } from "./keenable";
import type { SleighOrder } from "./elf";

export type Question = {
  id: string;
  name: string;
  question: string;
  persona: Persona;
  cents: number;
  checkoutId: string;
  status: "awaiting_payment" | "paid" | "answered" | "failed";
  answer?: string;
  sources?: { title: string; url: string }[];
  error?: string;
  createdAt: string;
};

export type Subscription = {
  id: string;
  plan: "elf_pass" | "workshop";
  checkoutId: string;
  status: "awaiting_payment" | "active";
  createdAt: string;
};

type Db = { questions: Record<string, Question>; orders: Record<string, SleighOrder>; subscriptions: Record<string, Subscription> };

const FILE = "data/db.json";
mkdirSync("data", { recursive: true });
const file = Bun.file(FILE);
export const db: Db = { questions: {}, orders: {}, subscriptions: {}, ...((await file.exists()) ? await file.json() : {}) };
for (const [id, o] of Object.entries(db.orders)) {
  if (!o.kids?.every((k) => k.wishes.every((w) => Array.isArray(w.offers)))) delete db.orders[id];
}

export function save() {
  return writeJson(FILE, db, true);
}

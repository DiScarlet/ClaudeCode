const TEST = process.env.CREEM_TEST_MODE !== "false";
const BASE = TEST ? "https://test-api.creem.io/v1" : "https://api.creem.io/v1";
const KEY = process.env.CREEM_API_KEY ?? "";

export const creemMode = TEST ? "test" : "live";

export type Checkout = {
  id: string;
  status: "pending" | "processing" | "completed" | "expired" | string;
  checkout_url?: string;
  custom_price?: number;
  metadata?: Record<string, string>;
};

async function creem<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { "x-api-key": KEY, "content-type": "application/json", "user-agent": "north-pole-hq/1.0" },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`CREEM ${path} failed: ${res.status} ${await res.text()}`);
  return res.json() as Promise<T>;
}

export function createCheckout(opts: {
  productId: string;
  cents?: number;
  requestId: string;
  successUrl: string;
  metadata: Record<string, string>;
}) {
  return creem<Checkout>("/checkouts", {
    method: "POST",
    body: JSON.stringify({
      product_id: opts.productId,
      ...(opts.cents && { custom_price: opts.cents }),
      request_id: opts.requestId,
      success_url: opts.successUrl,
      metadata: opts.metadata,
    }),
  });
}

export function getCheckout(id: string) {
  return creem<Checkout>(`/checkouts?checkout_id=${encodeURIComponent(id)}`);
}

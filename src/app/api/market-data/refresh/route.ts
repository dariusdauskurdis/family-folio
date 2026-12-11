import { getDb } from "@/lib/db/client";
import { errorResponse, json } from "@/lib/http";
import { refreshMarketData } from "@/lib/market-data/refresh";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const COOLDOWN_MS = 30_000;
const state = globalThis as unknown as { __ffRefreshRunning?: boolean; __ffRefreshLastAt?: number };

/** Fetches current prices and FX from public sources and imports them (see src/lib/market-data). */
export async function POST() {
  if (state.__ffRefreshRunning) return json({ errors: ["A price refresh is already running."] }, 409);
  const wait = (state.__ffRefreshLastAt ?? 0) + COOLDOWN_MS - Date.now();
  if (wait > 0) return json({ errors: [`Prices were just refreshed. Try again in ${Math.ceil(wait / 1000)} s.`] }, 429);
  state.__ffRefreshRunning = true;
  try {
    const result = await refreshMarketData(getDb());
    state.__ffRefreshLastAt = Date.now();
    return json(result, result.ok ? 200 : 502);
  } catch (e) {
    return errorResponse(e);
  } finally {
    state.__ffRefreshRunning = false;
  }
}

import { cookies } from "next/headers";
import { BrandHeader } from "@/components/BrandHeader";
import { Dashboard } from "@/components/dashboard/Dashboard";
import { getDb } from "@/lib/db/client";
import { buildDashboard, listAccounts, listInstruments, loadLedger, researchStatus } from "@/lib/services/dashboard-data";
import type { SharedData, Views } from "@/lib/types";
import { scopeSchema, type Scope } from "@/lib/validation";

export const dynamic = "force-dynamic";

export default async function Home() {
  const cookieScope = (await cookies()).get("ff_scope")?.value;
  const initialScope: Scope = scopeSchema.safeParse(cookieScope).success ? (cookieScope as Scope) : "family";
  let views: Views;
  let shared: SharedData;
  try {
    const db = getDb();
    const now = new Date();
    const snap = loadLedger(db);
    views = {
      darius: buildDashboard(db, "darius", now, snap),
      rona: buildDashboard(db, "rona", now, snap),
      family: buildDashboard(db, "family", now, snap),
    };
    shared = {
      instruments: listInstruments(db).map((i) => ({ id: i.id, ticker: i.ticker, mic: i.mic, name: i.name, currency: i.currency })),
      accounts: listAccounts(db).map((a) => ({ id: a.id, profileId: a.profileId, name: a.name, broker: a.broker, accountType: a.accountType })),
      status: researchStatus(db, now),
    };
  } catch (e) {
    console.error(e);
    return (
      <>
        <BrandHeader />
        <main className="main">
          <div className="card" role="alert">
            <h2>Database unavailable</h2>
            <p className="muted" style={{ marginTop: 8 }}>
              FamilyFolio could not open its local database. Check that <code>data/</code> is writable and run <code>npm run db:migrate</code>.
              Details were written to the server console.
            </p>
          </div>
        </main>
      </>
    );
  }
  return (
    <>
      <BrandHeader />
      <Dashboard views={views} shared={shared} initialScope={initialScope} />
    </>
  );
}

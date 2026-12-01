import { cookies } from "next/headers";
import { BrandHeader } from "@/components/BrandHeader";
import { Dashboard } from "@/components/dashboard/Dashboard";
import { getDb } from "@/lib/db/client";
import { buildDashboard, lastResearchRunAt, loadLedger } from "@/lib/services/dashboard-data";
import type { Views } from "@/lib/types";
import { scopeSchema, type Scope } from "@/lib/validation";

export const dynamic = "force-dynamic";

export default async function Home() {
  const cookieScope = (await cookies()).get("ff_scope")?.value;
  const initialScope: Scope = scopeSchema.safeParse(cookieScope).success ? (cookieScope as Scope) : "family";
  let views: Views;
  let lastUpdated: string | null;
  try {
    const db = getDb();
    const now = new Date();
    const snap = loadLedger(db);
    const scopeViews = (scope: Scope) => {
      const all = buildDashboard(db, scope, now, snap);
      // A per-account view only when the portfolio has more than one account.
      const byAccount = all.accountOptions.length > 1 ? Object.fromEntries(all.accountOptions.map((a) => [a.id, buildDashboard(db, scope, now, snap, a.id)])) : {};
      return { all, byAccount };
    };
    views = { darius: scopeViews("darius"), rona: scopeViews("rona"), family: scopeViews("family") };
    lastUpdated = lastResearchRunAt(db);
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
      <Dashboard views={views} lastUpdated={lastUpdated} initialScope={initialScope} />
    </>
  );
}

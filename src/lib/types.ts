import type { DashboardView } from "./services/dashboard-data";
import type { Scope } from "./validation";

/** One portfolio: every account together, and each account on its own (keyed by account id). */
export interface ScopeViews {
  all: DashboardView;
  byAccount: Record<string, DashboardView>;
}

export type Views = Record<Scope, ScopeViews>;

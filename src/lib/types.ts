import type { DashboardView, ResearchStatus } from "./services/dashboard-data";
import type { Scope } from "./validation";

export interface InstrumentOption {
  id: string;
  ticker: string;
  mic: string;
  name: string;
  currency: string;
}

export interface AccountOption {
  id: string;
  profileId: string;
  name: string;
  broker: string | null;
  accountType: string;
}

export interface SharedData {
  instruments: InstrumentOption[];
  accounts: AccountOption[];
  status: ResearchStatus;
}

export type Views = Record<Scope, DashboardView>;

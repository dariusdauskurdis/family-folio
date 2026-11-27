import { openDatabase, resolveDbPath } from "../src/lib/db/client";

const file = resolveDbPath();
const db = openDatabase(file);
const rows = db.$client.prepare("SELECT count(*) c FROM __drizzle_migrations").get() as { c: number };
const profiles = db.$client.prepare("SELECT id FROM profiles ORDER BY id").all() as { id: string }[];
console.log(`Database ready: ${file}`);
console.log(`Migrations applied: ${rows.c} · profiles: ${profiles.map((p) => p.id).join(", ")} · journal_mode=${db.$client.pragma("journal_mode", { simple: true })}`);
db.$client.close();

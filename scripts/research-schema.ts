/** Writes schemas/research-bundle.schema.json from the Zod schema (single source of truth). */
import fs from "node:fs";
import { z } from "zod";
import { bundleSchema } from "../src/lib/research/schema";

const schema = z.toJSONSchema(bundleSchema, { io: "input", unrepresentable: "any", target: "draft-2020-12" });
fs.writeFileSync("schemas/research-bundle.schema.json", JSON.stringify({ title: "FamilyFolio research bundle v1", ...schema }, null, 2) + "\n");
console.log("Wrote schemas/research-bundle.schema.json");

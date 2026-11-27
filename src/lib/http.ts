import "server-only";
import { NextResponse } from "next/server";
import { MutationError } from "./services/transactions";

export function json(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

export function errorResponse(e: unknown) {
  if (e instanceof MutationError) return json({ errors: e.messages, code: e.code }, e.status);
  console.error(e);
  return json({ errors: ["Unexpected server error. Details were written to the server console."], code: "SERVER" }, 500);
}

export async function readJson(req: Request, maxBytes = 25 * 1024 * 1024): Promise<unknown> {
  const type = req.headers.get("content-type") ?? "";
  if (!type.toLowerCase().startsWith("application/json")) throw new MutationError(["Content-Type must be application/json."], 415);
  const len = Number(req.headers.get("content-length") ?? "0");
  if (len > maxBytes) throw new MutationError(["Request body too large."], 413);
  const text = await req.text();
  if (text.length > maxBytes) throw new MutationError(["Request body too large."], 413);
  try {
    return JSON.parse(text);
  } catch {
    throw new MutationError(["Malformed JSON body."], 400);
  }
}

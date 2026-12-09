/** Account filter shared by the PDF and Excel exports; anything else in the query is ignored. */
export function accountParam(searchParams: URLSearchParams): string | null {
  const account = searchParams.get("account");
  return account && /^[A-Za-z0-9-]{1,64}$/.test(account) ? account : null;
}

export function exportFilename(scope: string, ext: "pdf" | "xlsx"): string {
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Oslo" }).format(new Date());
  return `familyfolio-${scope}-${date}.${ext}`;
}

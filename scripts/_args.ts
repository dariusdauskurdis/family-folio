export function parseArgs(argv = process.argv.slice(2)) {
  const flags = new Set<string>();
  const values: Record<string, string> = {};
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith("--")) {
      const [k, v] = a.slice(2).split("=", 2) as [string, string | undefined];
      if (v !== undefined) values[k] = v;
      else if (argv[i + 1] && !argv[i + 1]!.startsWith("--") && ["db", "out", "dir", "label"].includes(k)) values[k] = argv[++i]!;
      else flags.add(k);
    } else positional.push(a);
  }
  return { flags, values, positional };
}

/**
 * Swarm 1.3.8 row 65a (F11-A 3.2 rule 4, 5.2 rule 6): tidy tree columns for rows 61a (ranked sld) and 65b (gatetree).
 * A leaf is one column; a parent spans its children, centred over the first and last. Over `capacity`, the comb stacks
 * the leaves of each all-leaf parent in its one column; `fits` false = the caller refuses DATUM-37-sheet.
 */

/** The columns of a forest (read by rows 61a and 65b). */
export interface TreeColumns {
  /** Columns used (fewer after the comb). */
  readonly cols: number;
  /** Leaf count before the comb (the row-mode width). */
  readonly leaves: number;
  readonly comb: boolean;
  readonly fits: boolean;
  /** Parents whose leaves are stacked, in visit order. */
  readonly combed: readonly string[];
  /** Per node: `first` column, `count` columns, `centre` in column units (0 = left edge). */
  readonly span: ReadonlyMap<string, { readonly first: number; readonly count: number; readonly centre: number }>;
}

/**
 * Lays out the forest `roots` (left to right), children from `kids` in order. A node reached again (shared child or
 * cycle) stays with its first parent, so every node has one span.
 */
export function treeColumns(roots: readonly string[], kids: (id: string) => readonly string[], capacity: number): TreeColumns {
  const seen = new Set<string>();
  const top: string[] = [];
  const owned = (): ((id: string) => string[]) => {
    const tree = new Map<string, string[]>();
    const walk = (id: string): void => {
      seen.add(id);
      const c: string[] = [];
      for (const k of kids(id)) if (!seen.has(k)) (seen.add(k), c.push(k));
      tree.set(id, c);
      c.forEach(walk);
    };
    for (const r of roots) if (!seen.has(r)) (top.push(r), walk(r));
    return (id) => tree.get(id) ?? [];
  };
  const ch = owned();
  const run = (comb: boolean) => {
    const span: Map<string, { first: number; count: number; centre: number }> = new Map();
    const combed: string[] = [];
    const place = (id: string, first: number): number => {
      const c = ch(id);
      const stack = comb && c.length > 0 && c.every((k) => ch(k).length === 0);
      if (c.length === 0 || stack) {
        span.set(id, { first, count: 1, centre: first + 0.5 });
        if (stack) combed.push(id);
        c.forEach((k) => span.set(k, { first, count: 1, centre: first + 0.5 }));
        return 1;
      }
      let at = first;
      for (const k of c) at += place(k, at);
      const centre = (span.get(c[0])!.centre + span.get(c[c.length - 1])!.centre) / 2;
      span.set(id, { first, count: at - first, centre });
      return at - first;
    };
    let cols = 0;
    for (const r of top) cols += place(r, cols);
    return { cols, span, combed };
  };
  const row = run(false);
  if (row.cols <= capacity) return { ...row, leaves: row.cols, comb: false, fits: true, combed: [] };
  const c = run(true);
  return { ...c, leaves: row.cols, comb: true, fits: c.cols <= capacity };
}

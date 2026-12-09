/**
 * The 11 fictional insurers of docs/04 §4. Names were checked against the
 * ČNB list of insurers and a web search (no collisions); no IČO, no logos,
 * no colours — the UI shows the three-letter code.
 */
export const INSURER_CODES = ["LIP", "VLT", "ROS", "HOR", "BRZ", "JIS", "MLY", "SKA", "LED", "SED", "PRI"] as const;

export type InsurerCode = (typeof INSURER_CODES)[number];

export interface InsurerSeed {
  code: InsurerCode;
  name: string;
  /** Day of the month the statement usually arrives. */
  statementDay: number;
  /** Lines in the waiting month of the demo brokerage (5,712 in total, docs/04 §3). */
  lines: number;
}

export const INSURERS: readonly InsurerSeed[] = [
  { code: "LIP", name: "Lipová pojišťovna, a.s.", statementDay: 5, lines: 1412 },
  { code: "VLT", name: "Vltavín pojišťovna, a.s.", statementDay: 4, lines: 618 },
  { code: "ROS", name: "Rosnička pojišťovna, a.s.", statementDay: 6, lines: 612 },
  { code: "HOR", name: "Horal pojišťovna, a.s.", statementDay: 3, lines: 804 },
  { code: "BRZ", name: "Brázda pojišťovna, a.s.", statementDay: 7, lines: 377 },
  { code: "JIS", name: "Jiskra pojišťovna, a.s.", statementDay: 5, lines: 236 },
  { code: "MLY", name: "Mlýnská pojišťovna, a.s.", statementDay: 8, lines: 198 },
  { code: "SKA", name: "Skalní pojišťovna, a.s.", statementDay: 6, lines: 1045 },
  { code: "LED", name: "Ledňáček pojišťovna, a.s.", statementDay: 4, lines: 154 },
  { code: "SED", name: "Sedmikráska Life, a.s.", statementDay: 7, lines: 119 },
  { code: "PRI", name: "Přístav pojišťovna, a.s.", statementDay: 5, lines: 137 },
];

export function insurer(code: InsurerCode): InsurerSeed {
  const found = INSURERS.find((item) => item.code === code);
  if (found === undefined) {
    throw new Error(`unknown insurer ${code}`);
  }
  return found;
}

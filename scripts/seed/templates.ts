import type { MappingSpec } from "../../src/features/imports/schemas/mapping-spec.ts";
import type { NormalizationRule } from "../../src/shared/policy-key.ts";
import type { InsurerCode } from "./insurers.ts";

/**
 * The saved mapping template of each layout (docs/04 §4: every format has
 * one in the seed) and the normalisation rules some insurers need. The
 * headers here are exactly what statements.ts prints.
 */

const SKIP = ["Celkem", "Součet", "Mezisoučet", "Total", "Subtotal"];

export interface SeedTemplate {
  name: string;
  spec: MappingSpec;
}

export const TEMPLATES: Readonly<Record<InsurerCode, SeedTemplate>> = {
  LIP: {
    name: "Lipová 2025",
    spec: {
      version: 1,
      sheets: { mode: "first" },
      headerRow: 4,
      headerRows: 2,
      columns: {
        policyNumber: "Smlouva / Číslo",
        clientName: "Smlouva / Pojistník",
        product: "Produkt",
        lineDate: "Datum",
        premiumBase: "Pojistné",
        amount: "Provize",
      },
      decimal: ",",
      dates: "d.m.yyyy",
      kind: { source: "sign" },
      skipPrefixes: SKIP,
    },
  },
  VLT: {
    name: "Vltavín CSV",
    spec: {
      version: 1,
      sheets: { mode: "first" },
      headerRow: 1,
      headerRows: 1,
      csv: { delimiter: ";", encoding: "utf-8" },
      columns: { policyNumber: "Číslo smlouvy", clientName: "Pojistník", product: "Produkt", lineDate: "Datum", premiumBase: "Pojistné", amount: "Provize" },
      decimal: ",",
      dates: "d.m.yyyy",
      kind: { source: "sign" },
      skipPrefixes: SKIP,
    },
  },
  ROS: {
    name: "Rosnička 2024",
    spec: {
      version: 1,
      sheets: { mode: "first" },
      headerRow: 1,
      headerRows: 1,
      csv: { delimiter: ";", encoding: "windows-1250" },
      columns: {
        policyNumber: "Číslo smlouvy",
        clientName: "Pojistník",
        product: "Produkt",
        lineDate: "Datum",
        premiumBase: "Pojistné",
        amount: "Částka",
        clawbackFlag: "Storno",
      },
      decimal: ",",
      dates: "d.m.yyyy",
      kind: { source: "flag", yes: ["A"] },
      skipPrefixes: SKIP,
    },
  },
  HOR: {
    name: "Horal",
    spec: {
      version: 1,
      sheets: { mode: "first" },
      headerRow: 1,
      headerRows: 1,
      columns: { policyNumber: "Číslo smlouvy", clientName: "Klient", product: "Produkt", kind: "Typ", lineDate: "Datum", premiumBase: "Pojistné", amount: "Provize" },
      decimal: ",",
      dates: "d.m.yyyy",
      kind: { source: "column", codes: { Z: "acquisition", N: "renewal", S: "clawback" } },
      skipPrefixes: SKIP,
    },
  },
  BRZ: {
    name: "Brázda (EN)",
    spec: {
      version: 1,
      sheets: { mode: "first" },
      headerRow: 1,
      headerRows: 1,
      csv: { delimiter: ",", encoding: "utf-8" },
      columns: { policyNumber: "Policy number", clientName: "Policyholder", product: "Product", lineDate: "Date", premiumBase: "Premium", amount: "Commission" },
      decimal: ".",
      dates: "yyyy-mm-dd",
      kind: { source: "sign" },
      skipPrefixes: SKIP,
    },
  },
  JIS: {
    name: "Jiskra (listy)",
    spec: {
      version: 1,
      sheets: { mode: "all" },
      headerRow: 1,
      headerRows: 1,
      columns: { policyNumber: "Číslo smlouvy", clientName: "Pojistník", product: "Produkt", lineDate: "Datum", premiumBase: "Pojistné", amount: "Provize" },
      decimal: ",",
      dates: "d.m.yyyy",
      kind: { source: "sign" },
      skipPrefixes: SKIP,
    },
  },
  MLY: {
    name: "Mlýnská",
    spec: {
      version: 1,
      sheets: { mode: "first" },
      headerRow: 1,
      headerRows: 1,
      csv: { delimiter: ";", encoding: "windows-1250" },
      columns: { policyNumber: "Číslo smlouvy", clientName: "Pojistník", product: "Produkt", lineDate: "Datum", premiumBase: "Pojistné", amount: "Provize" },
      decimal: ",",
      dates: "d.m.yy",
      kind: { source: "sign" },
      skipPrefixes: SKIP,
    },
  },
  SKA: {
    name: "Skalní flotily",
    spec: {
      version: 1,
      sheets: { mode: "first" },
      headerRow: 7,
      headerRows: 2,
      columns: {
        policyNumber: "Číslo smlouvy",
        clientName: "Pojistník",
        vehicleRef: "SPZ",
        lineDate: "Období / od",
        premiumBase: "Pojistné",
        amount: "Provize",
      },
      decimal: ",",
      dates: "d.m.yyyy",
      kind: { source: "sign" },
      skipPrefixes: SKIP,
    },
  },
  LED: {
    name: "Ledňáček TXT",
    spec: {
      version: 1,
      sheets: { mode: "first" },
      headerRow: 1,
      headerRows: 1,
      csv: { delimiter: "\t", encoding: "utf-8" },
      columns: { policyNumber: "Číslo smlouvy", clientName: "Klient", product: "Produkt", lineDate: "Datum", premiumBase: "Pojistné", amount: "Provize" },
      decimal: ",",
      dates: "yyyy-mm-dd",
      kind: { source: "sign" },
      skipPrefixes: SKIP,
    },
  },
  SED: {
    name: "Sedmikráska Life",
    spec: {
      version: 1,
      sheets: { mode: "first" },
      headerRow: 1,
      headerRows: 1,
      columns: {
        policyNumber: "Číslo smlouvy",
        clientName: "Pojistník",
        kind: "Typ provize",
        lineDate: "Datum",
        premiumBase: "Pojistné",
        amount: "Provize",
        monthsInForce: "Měsíců trvání",
      },
      decimal: ",",
      dates: "d.m.yyyy",
      kind: { source: "column", codes: { Získatelská: "acquisition", Následná: "renewal", Storno: "clawback" } },
      skipPrefixes: SKIP,
    },
  },
  PRI: {
    name: "Přístav",
    spec: {
      version: 1,
      sheets: { mode: "first" },
      headerRow: 1,
      headerRows: 1,
      csv: { delimiter: ";", encoding: "utf-8" },
      columns: { policyNumber: "Číslo smlouvy", clientName: "Pojistník", product: "Produkt", period: "Období", premiumBase: "Pojistné", amount: "Provize" },
      decimal: ",",
      dates: "d.m.yyyy",
      kind: { source: "sign" },
      skipPrefixes: SKIP,
    },
  },
};

/** Saved policy-number rules (docs/04 §4: Skalní's vehicle suffix). */
export const RULES: Readonly<Partial<Record<InsurerCode, readonly NormalizationRule[]>>> = {
  SKA: [
    { op: "strip_prefix", arg: "SK " },
    { op: "take_before", arg: " " },
  ],
};

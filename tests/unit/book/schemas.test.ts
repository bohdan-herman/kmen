import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  BOOK_SORTS,
  type BookFilter,
  bookSearchParams,
  DEFAULT_BOOK_FILTER,
  END_REASONS,
  numberShape,
  PAYMENT_FREQUENCIES,
  parseBookSearchParams,
  policyInputSchema,
  PRODUCT_LINES,
  RENEWAL_WINDOWS,
  TERM_KINDS,
} from "@/features/book/schemas";
import { clientFieldsSchema } from "@/features/clients/schemas";
import { insurerFieldsSchema } from "@/features/insurers/schemas";
import { EndReason, PaymentFrequency, ProductLine, TermKind } from "@/server/db/generated/client";
import { fieldErrorsOf } from "@/shared/field-errors";

/** Book schemas: the URL ⇄ filter mapping, the policy form's cross-field rules and enum parity with the database. */

const UUID = "00000000-0000-4000-8000-0000000000a1";

function query(params: URLSearchParams): Record<string, string> {
  return Object.fromEntries(params.entries());
}

describe("book filter in the URL", () => {
  it("the default filter is an empty query string", () => {
    expect(bookSearchParams(DEFAULT_BOOK_FILTER).toString()).toBe("");
    expect(parseBookSearchParams({})).toEqual(DEFAULT_BOOK_FILTER);
  });

  it("round-trips any valid filter", () => {
    const filter = fc.record({
      q: fc.string({ maxLength: 20 }).map((value) => value.replaceAll(",", "").trim()),
      insurer: fc.uniqueArray(fc.uuid({ version: 4 }), { maxLength: 3 }),
      advisor: fc.uniqueArray(fc.uuid({ version: 4 }), { maxLength: 3 }),
      product: fc.uniqueArray(fc.constantFrom(...PRODUCT_LINES), { maxLength: 3 }),
      status: fc.constantFrom("active" as const, "ended" as const, null),
      window: fc.constantFrom(null, ...RENEWAL_WINDOWS),
      sort: fc.constantFrom(...BOOK_SORTS),
      dir: fc.constantFrom("asc" as const, "desc" as const),
    });
    fc.assert(
      fc.property(filter, (value: BookFilter) => {
        expect(parseBookSearchParams(query(bookSearchParams(value)))).toEqual(value);
      }),
    );
  });

  it("falls back per parameter when a URL is hand-edited", () => {
    expect(parseBookSearchParams({ insurer: "not-a-uuid", window: "45", sort: "drop table", status: "all", q: "Kučerová" })).toEqual({
      ...DEFAULT_BOOK_FILTER,
      q: "Kučerová",
      status: null,
    });
  });
});

const validPolicy = {
  insurerId: UUID,
  policyNumber: "LP-0012345",
  productLine: "motor_liability",
  termKind: "indefinite",
  paymentFrequency: "annual",
  startDate: "2024-02-26",
  currentPeriodStart: "2026-02-26",
  currentPeriodEnd: "2027-02-25",
  endDate: null,
  status: "active",
  endReason: null,
  premiumAnnualMinor: 481_200,
  vehicleCount: 1,
  advisorId: UUID,
  note: "",
  client: { mode: "existing", clientId: UUID },
};

function clientErrors(input: unknown): Record<string, string[]> {
  const result = clientFieldsSchema.safeParse(input);
  return result.success ? {} : fieldErrorsOf(result.error);
}

function errorsOf(input: unknown): Record<string, string[]> {
  const result = policyInputSchema.safeParse(input);
  return result.success ? {} : fieldErrorsOf(result.error);
}

describe("policy form rules (04-screens §7)", () => {
  it("accepts a valid policy and turns an empty note into null", () => {
    const result = policyInputSchema.safeParse(validPolicy);
    expect(result.success && result.data.note).toBeNull();
  });

  it.each([
    [{ policyNumber: " " }, "policyNumber", "number_required"],
    [{ startDate: "2026-03-01" }, "startDate", "start_after_period"],
    [{ currentPeriodEnd: "2026-02-26" }, "currentPeriodEnd", "period_end_before_start"],
    [{ premiumAnnualMinor: 0 }, "premiumAnnualMinor", "premium_positive"],
    [{ termKind: "fixed" }, "endDate", "term_end_required"],
    [{ status: "ended" }, "endReason", "ended_needs_reason"],
    [{ status: "ended", endReason: "notice_client" }, "endDate", "ended_needs_reason"],
    [{ endReason: "expiry" }, "endReason", "active_has_reason"],
    [{ client: { mode: "existing", clientId: "" } }, "client.clientId", "client_required"],
  ])("%o → %s: %s", (patch, field, code) => {
    expect(errorsOf({ ...validPolicy, ...patch })[field]).toEqual([code]);
  });

  it("validates a new client's IČO with the checksum, and only for companies", () => {
    const company = { kind: "company", displayName: "Autodoprava Valenta s.r.o.", ico: "12345678", email: "", phone: "" };
    expect(clientErrors(company)).toEqual({ ico: ["ico_checksum"] });
    expect(clientFieldsSchema.safeParse({ ...company, ico: "25596641" }).success).toBe(true);
    const person = { ...company, kind: "person", displayName: "Kučerová Hana", ico: "25596641" };
    expect(clientErrors(person)).toEqual({ ico: ["ico_person"] });
  });

  it("normalises an insurer code to capitals and bounds the statement day", () => {
    expect(insurerFieldsSchema.parse({ name: "Lipová pojišťovna", shortCode: " lip ", statementDayOfMonth: 10, active: true }).shortCode).toBe("LIP");
    expect(insurerFieldsSchema.safeParse({ name: "Lipová", shortCode: "LIPA", statementDayOfMonth: 29, active: true }).success).toBe(false);
  });
});

describe("number shape", () => {
  it.each([
    ["LP-0012345", "AA-9999999"],
    [" sk 1234567 01 ", "AA 9999999 99"],
    ["J782554", "A999999"],
  ])("%s → %s", (number, shape) => {
    expect(numberShape(number)).toBe(shape);
  });
});

describe("enum parity with the database", () => {
  it("lists exactly the Prisma enum values", () => {
    expect([...PRODUCT_LINES].toSorted()).toEqual(Object.values(ProductLine).toSorted());
    expect([...PAYMENT_FREQUENCIES].toSorted()).toEqual(Object.values(PaymentFrequency).toSorted());
    expect([...TERM_KINDS].toSorted()).toEqual(Object.values(TermKind).toSorted());
    expect([...END_REASONS].toSorted()).toEqual(Object.values(EndReason).toSorted());
  });
});

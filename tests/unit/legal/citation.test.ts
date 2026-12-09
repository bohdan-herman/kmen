import { describe, expect, it } from "vitest";

import { type NoticeRuleDto, noticeCitation, noticeRuleCodeFor, ruleInForce } from "@/features/legal/citation";
import { foldCzech } from "@/server/search/clients";

/** The legal citation (03 §31, ADR 0013): the rule in force on the period end and the computation shown to the user. */

const RULE_2807: NoticeRuleDto = {
  code: "CZ-OZ-2807",
  titleCs: "Výpověď ke konci pojistného období",
  titleEn: "Notice at the end of the insurance period",
  summaryEn: "Notice must arrive at least six weeks before the period ends.",
  noticeWeeks: 6,
  effectiveFrom: "2014-01-01",
  effectiveTo: null,
  sourceUrl: "https://www.e-sbirka.cz/sb/2012/89",
  verifiedOn: "2026-12-08",
};

describe("notice citation", () => {
  it("computes the spec's example: period end 25. 2. 2027 → 14. 1. 2027, send by 7. 1. 2027", () => {
    const citation = noticeCitation([RULE_2807], "CZ-OZ-2807", "2027-02-25", 5);
    expect(citation).toMatchObject({ noticeDeadline: "2027-01-14", sendByDate: "2027-01-07", marginDays: 5, holidaysSkipped: [] });
    expect(citation?.rule.code).toBe("CZ-OZ-2807");
  });

  it("names the public holidays the send-by date skipped (24.–26. 12.)", () => {
    const citation = noticeCitation([RULE_2807], "CZ-OZ-2807", "2027-02-09", 5);
    expect(citation?.noticeDeadline).toBe("2026-12-29");
    expect(citation?.holidaysSkipped).toEqual(expect.arrayContaining(["2026-12-24", "2026-12-25"]));
    expect(citation?.holidaysSkipped).not.toContain("2026-12-26"); // a Saturday: a weekend, not a skipped holiday
  });

  it("answers null when no version of the rule is in force (the partial state)", () => {
    expect(noticeCitation([{ ...RULE_2807, effectiveTo: "2027-01-01" }], "CZ-OZ-2807", "2027-02-25", 5)).toBeNull();
    expect(noticeCitation([], "CZ-OZ-2807", "2027-02-25", 5)).toBeNull();
  });

  it("picks the newest version in force on the day", () => {
    const newer = { ...RULE_2807, noticeWeeks: 8, effectiveFrom: "2027-01-01" };
    const older = { ...RULE_2807, effectiveTo: "2027-01-01" };
    expect(ruleInForce([older, newer], "CZ-OZ-2807", "2026-12-31")?.noticeWeeks).toBe(6);
    expect(ruleInForce([older, newer], "CZ-OZ-2807", "2027-01-01")?.noticeWeeks).toBe(8);
  });

  it("maps the term kind to its rule; fixed terms have none", () => {
    expect(noticeRuleCodeFor("indefinite")).toBe("CZ-OZ-2807");
    expect(noticeRuleCodeFor("fixed_auto_renew")).toBe("CZ-OZ-2803-2");
    expect(noticeRuleCodeFor("fixed")).toBeNull();
  });
});

describe("Czech fold for client search", () => {
  it("removes diacritics so 'Dvorakova' finds 'Dvořáková'", () => {
    expect(foldCzech("Dvořáková Jitka")).toBe("Dvorakova Jitka");
    expect(foldCzech("Ořechová-Šťastná Žaneta")).toBe("Orechova-Stastna Zaneta");
    expect(foldCzech("Kůň")).toBe("Kun");
  });
});

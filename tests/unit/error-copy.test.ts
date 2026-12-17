import { describe, expect, it } from "vitest";

import { ERROR_COPY } from "@/i18n/error-copy";
import cs from "@/i18n/messages/cs.json";
import en from "@/i18n/messages/en.json";

describe("root error page copy", () => {
  it("matches the Error messages in both languages", () => {
    expect(ERROR_COPY).toEqual({ cs: cs.Error, en: en.Error });
  });
});

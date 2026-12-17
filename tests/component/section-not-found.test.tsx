import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { SectionNotFound } from "@/shared/ui/section-not-found";

const ORG = "00000000-0000-4000-8000-000000000001";
vi.mock("next/navigation", () => ({ useParams: () => ({ orgId: ORG }) }));

describe("SectionNotFound (M9 review m15)", () => {
  it("names the missing object and leads back to its list in the same organisation", () => {
    render(<SectionNotFound title="Smlouva nenalezena." body="Mohla být smazána, nebo k ní nemáte přístup." section="book" backLabel="Zpět do kmene" />);
    expect(screen.getByRole("heading", { level: 1, name: "Smlouva nenalezena." })).toBeVisible();
    expect(screen.getByRole("link", { name: "Zpět do kmene" })).toHaveAttribute("href", `/app/${ORG}/book`);
  });

  it("leads to the overview for a page without a list", () => {
    render(<SectionNotFound title="Stránka nenalezena." body="…" section="" backLabel="Přejít na přehled" />);
    expect(screen.getByRole("link", { name: "Přejít na přehled" })).toHaveAttribute("href", `/app/${ORG}`);
  });
});

import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { StatementDropZone } from "@/features/imports/components/dropzone";
import { FileRow } from "@/features/imports/components/file-row";
import { type FileEntry, type FilePhase, newEntry } from "@/features/imports/components/import-state";
import { MapperDialog, sampleLabels } from "@/features/imports/components/mapper-dialog";
import type { ParsedFile } from "@/features/imports/components/parser-client";
import { PreviewTable } from "@/features/imports/components/preview-table";
import { type ParsedStatement, parseStatement } from "@/features/imports/parser";
import { MAX_FILE_BYTES } from "@/features/imports/schemas";
import cs from "@/i18n/messages/cs.json";

/** The import page's leaves (03-components §27, 04-screens §4, §4.1): every file state, the preview and the mapper. */

const INSURERS = [
  { id: "00000000-0000-4000-8000-0000000000b1", shortCode: "LIP", name: "Lipová pojišťovna" },
  { id: "00000000-0000-4000-8000-0000000000b2", shortCode: "ROS", name: "Rosnička pojišťovna" },
];

function wrap(children: ReactNode) {
  return render(
    <NextIntlClientProvider locale="cs" messages={cs}>
      {children}
    </NextIntlClientProvider>,
  );
}

/**
 * An unknown layout has no rows until it is read with a mapping, so a file
 * that should be `ready` is read again with the spec the parser suggests.
 */
function parsed(text: string, overrides: Partial<ParsedStatement> = {}): ParsedFile {
  const bytes = new TextEncoder().encode(text);
  const detected = parseStatement({ bytes, fileName: "vypis.csv", templates: [], insurers: [] });
  if (!detected.ok) throw new Error(detected.code);
  const spec = detected.statement.spec;
  const mapping = overrides.status === "ready" && spec !== null ? { templateId: null, insurerId: overrides.insurerId ?? INSURERS[0]?.id ?? "", spec } : undefined;
  const outcome = mapping === undefined ? detected : parseStatement({ bytes, fileName: "vypis.csv", mapping, templates: [], insurers: [] });
  if (!outcome.ok) throw new Error(outcome.code);
  return { fileSha256: "f".repeat(64), sizeBytes: text.length, statement: { ...outcome.statement, ...overrides } };
}

const KNOWN = "Číslo smlouvy;Pojistník;Provize\nP-1;Novák;100,50\nP-2;Dvořák;12,3O\nP-3;Malá;-20,00\n";
const UNSEEN = "Ident.;Osoba;Suma;Poznámka\nX-1;Novák;100,00;a\nX-2;Malá;-5,00;b\n";

function entry(phase: FileEntry["phase"], file: ParsedFile | null = null): FileEntry {
  return { ...newEntry(new File(["x"], "Lipova_2026-11.csv"), "e1", "k1"), phase, parsed: file };
}

function row(value: FileEntry, handlers: Partial<Record<"onMap" | "onRetry" | "onChooseInsurer" | "onChangeEncoding" | "onRemove", () => void>> = {}) {
  wrap(
    <ul>
      <FileRow
        entry={value}
        insurers={INSURERS}
        focused={false}
        onFocus={vi.fn()}
        onRemove={handlers.onRemove ?? vi.fn()}
        onChooseInsurer={handlers.onChooseInsurer ?? vi.fn()}
        onChangeEncoding={handlers.onChangeEncoding ?? vi.fn()}
        onMap={handlers.onMap ?? vi.fn()}
        onRetry={handlers.onRetry ?? vi.fn()}
      />
    </ul>,
  );
}

describe("FileRow", () => {
  it("says why an oversized file is refused before it is read", () => {
    const big = newEntry({ name: "velky.xlsx", size: MAX_FILE_BYTES + 1 } as File, "big", "k");
    row(big);
    expect(screen.getByText(/^Soubor má 15,7\sMB; limit je 15 MB\.$/)).toBeVisible();
  });

  it("shows a ready file with its rows and the rows that will be skipped", () => {
    row(entry({ kind: "parsed" }, parsed(KNOWN, { status: "ready", insurerId: INSURERS[0]?.id ?? null })));
    expect(screen.getByText("LIP")).toBeVisible();
    expect(screen.getByText(/2 řádky · 1 řádek s chybou \(budou přeskočeny\)/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Zobrazit" })).toBeVisible();
  });

  it("asks for the insurer, offers mapping for an unknown layout, and retries a failed upload", async () => {
    const onMap = vi.fn();
    row(entry({ kind: "parsed" }, parsed(UNSEEN, { status: "needs_mapping" })), { onMap });
    expect(screen.getByText("Neznámý formát.")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Namapovat sloupce" }));
    expect(onMap).toHaveBeenCalledOnce();
  });

  it("lets the manager pick the insurer of a file without a recognisable name", async () => {
    const onChooseInsurer = vi.fn();
    row(entry({ kind: "parsed" }, parsed(KNOWN, { status: "needs_insurer", insurerId: null })), { onChooseInsurer });
    expect(screen.getByText("Od které pojišťovny je soubor?")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: /Vybrat pojišťovnu/ }));
    await userEvent.click(screen.getByRole("option", { name: "ROS Rosnička pojišťovna" }));
    expect(onChooseInsurer).toHaveBeenCalledWith(INSURERS[1]?.id);
  });

  it("offers the other encoding when the CSV encoding was a guess", async () => {
    const onChangeEncoding = vi.fn();
    row(entry({ kind: "parsed" }, parsed(KNOWN, { status: "ready", insurerId: INSURERS[0]?.id ?? null, encoding: "windows-1250", encodingGuessed: true })), { onChangeEncoding });
    expect(screen.getByText("Vypadá to na Windows-1250.")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: /Změnit kódování/ }));
    await userEvent.click(screen.getByRole("option", { name: "UTF-8" }));
    expect(onChangeEncoding).toHaveBeenCalledWith("utf-8");
  });

  it("shows upload progress, the offline pause and completion", () => {
    row(entry({ kind: "uploading", chunk: 2, total: 4 }));
    expect(screen.getByRole("progressbar", { name: "Nahrávám · dávka 2 z 4" })).toHaveAttribute("aria-valuenow", "25");
    expect(screen.queryByRole("button", { name: /Odebrat/ })).toBeNull();
  });

  it("shows the matching step as a progress bar that only the job moves", () => {
    row(entry({ kind: "matching", importId: "imp", rowCount: 10, progress: { step: 6, of: 8 } }));
    expect(screen.getByRole("progressbar", { name: "Párování · krok 6 z 8" })).toHaveAttribute("aria-valuenow", "75");
    expect(screen.queryByRole("button", { name: /Odebrat/ })).toBeNull();
  });

  it.each([
    [{ kind: "paused" } as const, "Pozastaveno — bez připojení. Pokračuje samo."],
    [{ kind: "matching", importId: "imp", rowCount: 1_412, progress: null } as const, "Párování · čeká ve frontě"],
    [{ kind: "done", importId: "imp", rowCount: 1_412, summary: null } as const, /^Nahráno · 1\s412 řádků · párování běží na pozadí$/],
    [
      { kind: "done", importId: "imp", rowCount: 1_412, summary: { totalLines: 1_412, matchedCount: 1_396, exceptionCount: 18, groupKeys: ["amount_mismatch"] } } satisfies FilePhase,
      /^Hotovo · 98,9\s%\s?spárováno · 18 výjimek$/,
    ],
    [{ kind: "failed", failure: { kind: "matching" } } as const, "Import selhal: párování se nepodařilo dokončit. Zkuste to znovu."],
    [{ kind: "failed", failure: { kind: "period_closed" } } as const, "Import selhal: měsíc je uzavřený."],
    [{ kind: "failed", failure: { kind: "totals", field: "rows", server: 9, file: 10 } } as const, "Import selhal: počet řádků nesedí (server 9, soubor 10)."],
  ])("states %o in words", (phase, text) => {
    row(entry(phase));
    expect(screen.getByText(text)).toBeVisible();
  });

  it("says a re-uploaded file was uploaded before, but not for the library's own stored files (M9 review m3)", () => {
    const done = { kind: "done", importId: "imp", rowCount: 10, summary: null } as const;
    row({ ...entry(done), duplicateUploadedAt: "2026-12-10T09:00:00Z" });
    expect(screen.getByText(/^Tento soubor už byl nahrán 10\.\s12\.\s2026\.$/)).toBeVisible();
  });

  it("does not call a file loaded from the library a duplicate", () => {
    const done = { kind: "done", importId: "imp", rowCount: 10, summary: null } as const;
    row({ ...entry(done), duplicateUploadedAt: "2026-12-10T09:00:00Z", fromLibrary: true });
    expect(screen.queryByText(/^Tento soubor už byl nahrán/)).toBeNull();
  });

  it("offers a retry after a failure", async () => {
    const onRetry = vi.fn();
    row(entry({ kind: "failed", failure: { kind: "network" } }), { onRetry });
    await userEvent.click(screen.getByRole("button", { name: "Zkusit znovu" }));
    expect(onRetry).toHaveBeenCalledOnce();
  });
});

describe("PreviewTable", () => {
  it("tints error rows, explains them, and filters to errors only", async () => {
    const file = parsed(KNOWN, { status: "ready" });
    wrap(<PreviewTable statement={file.statement} label="Náhled: vypis.csv" />);
    // The table may be wider than the screen: its scroll region takes keyboard focus.
    expect(screen.getByRole("region", { name: "Náhled: vypis.csv" })).toHaveAttribute("tabindex", "0");
    expect(screen.getByRole("columnheader", { name: /Číslo smlouvy/ })).toBeVisible();
    expect(screen.getAllByRole("row")).toHaveLength(4);
    expect(screen.getByText(/^řádek 3 — /)).toBeVisible();
    const errorRow = screen.getByRole("cell", { name: "12,3O" }).closest("tr");
    expect(errorRow).toHaveClass("bg-danger-subtle");
    await userEvent.click(screen.getByRole("switch", { name: "Jen chyby" }));
    expect(screen.getAllByRole("row")).toHaveLength(2);
    expect(within(screen.getAllByRole("row")[1] as HTMLElement).getByText("P-2")).toBeVisible();
  });
});

describe("sampleLabels", () => {
  it("joins a two-row header as group / label and carries merged groups across", () => {
    const rows = [
      ["Smlouva", "", "Provize"],
      ["Číslo", "Klient", ""],
    ];
    expect(sampleLabels(rows, 1, 1)).toEqual(["Smlouva", "", "Provize"]);
    expect(sampleLabels(rows, 1, 2)).toEqual(["Smlouva / Číslo", "Smlouva / Klient", "Provize"]);
  });
});

describe("MapperDialog (04-screens §4.1)", () => {
  function mapper() {
    const file = parsed(UNSEEN, { status: "needs_mapping", insurerId: null, spec: null });
    const preview = vi.fn(() => Promise.resolve({ ok: true as const, value: { ...file, statement: { ...file.statement, status: "ready" as const, rowCount: 2, errorCount: 0, errors: [] } } }));
    const save = vi.fn(() => Promise.resolve(true));
    const onOpenChange = vi.fn();
    wrap(<MapperDialog fileName="UNSEEN_LAYOUT.csv" statement={file.statement} insurers={INSURERS} isOpen onOpenChange={onOpenChange} preview={preview} save={save} />);
    return { preview, save, onOpenChange };
  }

  async function choose(button: RegExp, option: string) {
    await userEvent.click(screen.getByRole("button", { name: button }));
    await userEvent.click(screen.getByRole("option", { name: option }));
  }

  it("needs an insurer and the required fields before anything is checked or saved", async () => {
    const { preview } = mapper();
    expect(screen.getByRole("dialog", { name: "Namapovat sloupce — UNSEEN_LAYOUT.csv" })).toBeVisible();
    // A neutral checklist, not red errors before any input (M9 review m12), and a preview status from the start.
    const missing = screen.getByText("Ještě chybí: pojišťovna, číslo smlouvy, částka.");
    expect(missing).toBeVisible();
    expect(missing).not.toHaveClass("text-danger-text");
    expect(screen.getByTestId("mapper-preview")).toHaveTextContent("Náhled se ukáže, až bude vše vybrané.");
    expect(screen.getByRole("button", { name: "Uložit šablonu" })).toBeDisabled();
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(preview).not.toHaveBeenCalled();
  });

  it("previews every change in the worker and saves the mapping as a template", async () => {
    const { preview, save, onOpenChange } = mapper();
    await choose(/Pojišťovna/, "LIP Lipová pojišťovna");
    await choose(/Sloupec Ident\./, "Číslo smlouvy");
    await choose(/Sloupec Suma/, "Částka");
    await waitFor(() =>
      expect(preview).toHaveBeenLastCalledWith({
        templateId: null,
        insurerId: INSURERS[0]?.id,
        spec: expect.objectContaining({ headerRow: 1, headerRows: 1, columns: { policyNumber: "Ident.", amount: "Suma" }, kind: { source: "sign" } }),
      }),
    );
    expect(await screen.findByText("Náhled: 2 řádky · bez chyb")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Uložit šablonu" }));
    expect(save).toHaveBeenCalledWith(INSURERS[0]?.id, "UNSEEN_LAYOUT", expect.objectContaining({ columns: { policyNumber: "Ident.", amount: "Suma" } }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it("assigns a field to one column only: picking it elsewhere moves it", async () => {
    mapper();
    await choose(/Sloupec Ident\./, "Číslo smlouvy");
    await choose(/Sloupec Osoba/, "Číslo smlouvy");
    expect(screen.getByRole("button", { name: /Sloupec Ident\./ })).toHaveTextContent("(nepoužít)");
    expect(screen.getByRole("button", { name: /Sloupec Osoba/ })).toHaveTextContent("Číslo smlouvy");
  });

  it("keeps the dialog open and says so when saving fails", async () => {
    const file = parsed(UNSEEN, { status: "needs_mapping", insurerId: null, spec: null });
    const save = vi.fn(() => Promise.resolve(false));
    const onOpenChange = vi.fn();
    const preview = vi.fn(() => Promise.resolve({ ok: true as const, value: file }));
    wrap(<MapperDialog fileName="x.csv" statement={file.statement} insurers={INSURERS} isOpen onOpenChange={onOpenChange} preview={preview} save={save} />);
    await choose(/Pojišťovna/, "ROS Rosnička pojišťovna");
    await choose(/Sloupec Ident\./, "Číslo smlouvy");
    await choose(/Sloupec Suma/, "Částka");
    await waitFor(() => expect(preview).toHaveBeenCalled());
    await userEvent.click(screen.getByRole("button", { name: "Uložit šablonu" }));
    expect(await screen.findByText("Šablonu se nepodařilo uložit. Zkuste to znovu.")).toBeVisible();
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });
});

describe("StatementDropZone", () => {
  it("opens the picker from its button and never shows the browser's file input (M9 review M1)", async () => {
    const user = userEvent.setup();
    const onFiles = vi.fn();
    const { container } = wrap(<StatementDropZone onFiles={onFiles} compact={false} />);
    const inputs = Array.from(container.querySelectorAll<HTMLInputElement>("input[type=file]"));
    expect(inputs.length).toBeGreaterThan(0);
    for (const input of inputs) {
      expect(input).toHaveClass("hidden");
      expect(input).not.toHaveAttribute("style");
      expect(input).toHaveAttribute("tabindex", "-1");
    }
    const [first] = inputs;
    if (first === undefined) throw new Error("no file input");
    const click = vi.spyOn(first, "click");
    await user.click(screen.getAllByRole("button", { name: "Vybrat soubory" })[0] ?? document.body);
    expect(click).toHaveBeenCalledTimes(1);
    const file = new File(["a;b"], "Lipova_2026-11.csv", { type: "text/csv" });
    await user.upload(first, file);
    expect(onFiles).toHaveBeenCalledWith([file]);
    expect(first.value).toBe("");
  });
});

import "server-only";

import { recordAudit } from "@/server/audit";
import type { MemberContext } from "@/server/auth/context";
import type { Db } from "@/server/db/client";
import { withUserTx } from "@/server/db/tx";
import { expectedDbError, fail, ok, type Result } from "@/server/errors";
import { fieldErrorsOf } from "@/shared/field-errors";

import { type BookViewState, bookViewStateSchema, saveBookViewSchema, viewIdSchema } from "../schemas";

/**
 * Saved views of the book (03 §9.2): private to their author or shared with
 * the organisation. RLS lets everyone read shared views and only the author
 * change or delete theirs; a stored state that no longer parses is skipped.
 */

export interface SavedViewDto {
  id: string;
  name: string;
  isShared: boolean;
  isMine: boolean;
  state: BookViewState;
}

export async function listBookViews(db: Db, member: MemberContext): Promise<SavedViewDto[]> {
  const rows = await withUserTx(db, member, (tx) =>
    tx.savedView.findMany({
      where: { orgId: member.orgId, screen: "book" },
      select: { id: true, name: true, isShared: true, userId: true, state: true },
      orderBy: [{ name: "asc" }, { id: "asc" }],
    }),
  );
  return rows.flatMap((row) => {
    const state = bookViewStateSchema.safeParse(row.state);
    return state.success ? [{ id: row.id, name: row.name, isShared: row.isShared, isMine: row.userId === member.userId, state: state.data }] : [];
  });
}

/** Saves the current table state under a name; the same name overwrites the author's own view. */
export async function saveBookView(db: Db, member: MemberContext, raw: unknown): Promise<Result<{ id: string }>> {
  const parsed = saveBookViewSchema.safeParse(raw);
  if (!parsed.success) {
    return fail("VALIDATION", fieldErrorsOf(parsed.error));
  }
  const { name, isShared, state } = parsed.data;
  try {
    const view = await withUserTx(db, member, async (tx) => {
      const saved = await tx.savedView.upsert({
        where: { orgId_userId_screen_name: { orgId: member.orgId, userId: member.userId, screen: "book", name } },
        create: { orgId: member.orgId, userId: member.userId, screen: "book", name, isShared, state },
        update: { isShared, state },
        select: { id: true },
      });
      await recordAudit(tx, member, { action: "view.save", subjectType: "saved_view", subjectId: saved.id, detail: { shared: isShared } });
      return saved;
    });
    return ok({ id: view.id });
  } catch (error) {
    const code = expectedDbError(error);
    if (code === undefined) {
      throw error;
    }
    return fail(code);
  }
}

export async function deleteBookView(db: Db, member: MemberContext, raw: unknown): Promise<Result<null>> {
  const parsed = viewIdSchema.safeParse(raw);
  if (!parsed.success) {
    return fail("VALIDATION");
  }
  const { count } = await withUserTx(db, member, (tx) =>
    tx.savedView.deleteMany({ where: { id: parsed.data.viewId, orgId: member.orgId, userId: member.userId } }),
  );
  return count === 1 ? ok(null) : fail("NOT_FOUND");
}

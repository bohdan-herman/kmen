import Link from "next/link";
import { NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations } from "next-intl/server";

import { BookScreen } from "@/features/book/components/book-screen";
import { getSandboxCopy } from "@/features/demo/components/sandbox-copy";
import { SandboxForm } from "@/features/demo/components/sandbox-form";
import { parseBookSearchParams, viewIdSchema } from "@/features/book/schemas";
import { getBookOptions } from "@/features/book/server/detail";
import { bookTotals, listPolicies } from "@/features/book/server/query";
import { listBookViews } from "@/features/book/server/views";
import { requireMembership } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import { getServerEnv } from "@/server/env";
import { buttonClasses } from "@/shared/ui/styles";

export async function generateMetadata() {
  const t = await getTranslations("Book");
  return { title: `${t("title")} · Kmen` };
}

/**
 * Book of business (04-screens §7, US-30). Filters live in the URL; the
 * server renders the first keyset page, the totals and the options. A failed
 * page or count is a partial state, not an error page.
 */
export default async function BookPage({ params, searchParams }: PageProps<"/app/[orgId]/book">) {
  const { orgId } = await params;
  const query = await searchParams;
  const member = await requireMembership(orgId, `/app/${orgId}/book`);
  const filter = parseBookSearchParams(query);
  const viewId = viewIdSchema.safeParse({ viewId: query.view });
  const db = getDb();
  const [initial, totals, options, views, messages, t] = await Promise.all([
    listPolicies(db, member, filter, null, { cursorSecret: getServerEnv().BETTER_AUTH_SECRET }).catch(() => null),
    bookTotals(db, member, filter).catch(() => null),
    getBookOptions(db, member),
    listBookViews(db, member),
    getMessages(),
    getTranslations("Book"),
  ]);
  return (
    <NextIntlClientProvider messages={{ Book: messages.Book, Legal: messages.Legal, Common: messages.Common }}>
      <BookScreen
        orgId={orgId}
        role={member.role}
        filter={filter}
        activeViewId={viewId.success ? viewId.data.viewId : null}
        initial={initial?.ok === true ? initial.value : null}
        totals={totals?.ok === true ? totals.value : null}
        options={options}
        views={views}
        firstRunActions={
          <SandboxForm
            copy={await getSandboxCopy(t("empty.loadSample"))}
            tone="secondary"
            lead={
              <Link href={`/app/${orgId}/book/new`} className={buttonClasses("primary")}>
                {t("newPolicy")}
              </Link>
            }
          />
        }
      />
    </NextIntlClientProvider>
  );
}

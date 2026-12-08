import { redirect } from "next/navigation";

import { listMyOrganizations } from "@/features/orgs/server/organizations";
import { requireUser } from "@/server/auth/context";
import { getDb } from "@/server/db/client";

/** `/app`: the first organisation of the signed-in user, or "new organisation". */
export default async function AppIndexPage() {
  const user = await requireUser("/app");
  const [first] = await listMyOrganizations(getDb(), user);
  redirect(first === undefined ? "/app/new" : `/app/${first.id}`);
}

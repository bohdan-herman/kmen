"use server";

import { revalidatePath } from "next/cache";

import { getMembership } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import { fail, type Result } from "@/server/errors";

import { deleteMappingTemplate, type SavedTemplateDto, saveMappingTemplate } from "./templates";

/** The mapper's "Uložit šablonu" (US-12). Authorised here and again by RLS. */
export async function saveMappingTemplateAction(orgId: unknown, input: unknown): Promise<Result<SavedTemplateDto>> {
  const member = typeof orgId === "string" ? await getMembership(orgId) : null;
  if (member === null) {
    return fail("NOT_FOUND");
  }
  return saveMappingTemplate(getDb(), member, input);
}

/** Settings › Šablony: delete an unused version. Authorised here and again by RLS. */
export async function deleteMappingTemplateAction(input: unknown): Promise<Result<null>> {
  const orgId = typeof input === "object" && input !== null && "orgId" in input ? input.orgId : null;
  const member = typeof orgId === "string" ? await getMembership(orgId) : null;
  if (member === null) {
    return fail("NOT_FOUND");
  }
  const result = await deleteMappingTemplate(getDb(), member, input);
  if (result.ok) {
    revalidatePath(`/app/${member.orgId}/settings/templates`);
  }
  return result;
}

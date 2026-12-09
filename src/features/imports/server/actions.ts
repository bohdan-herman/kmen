"use server";

import { getMembership } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import { fail, type Result } from "@/server/errors";

import { type SavedTemplateDto, saveMappingTemplate } from "./templates";

/** The mapper's "Uložit šablonu" (US-12). Authorised here and again by RLS. */
export async function saveMappingTemplateAction(orgId: unknown, input: unknown): Promise<Result<SavedTemplateDto>> {
  const member = typeof orgId === "string" ? await getMembership(orgId) : null;
  if (member === null) {
    return fail("NOT_FOUND");
  }
  return saveMappingTemplate(getDb(), member, input);
}

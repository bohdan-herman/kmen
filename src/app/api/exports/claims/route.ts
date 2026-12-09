import { handleClaimExport } from "@/features/matching/server/claims";
import { apiDeps } from "@/server/http/api-deps";

export async function GET(request: Request): Promise<Response> {
  return handleClaimExport(request, apiDeps());
}

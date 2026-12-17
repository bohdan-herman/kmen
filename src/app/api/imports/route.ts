import { handleCreateImport } from "@/features/imports/server/routes";
import { apiDeps } from "@/server/http/api-deps";

export function POST(request: Request): Promise<Response> {
  return handleCreateImport(request, apiDeps());
}

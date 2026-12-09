import { handleImportStatus } from "@/features/imports/server/routes";
import { apiDeps } from "@/server/http/api-deps";

export async function GET(request: Request, { params }: RouteContext<"/api/imports/[importId]">): Promise<Response> {
  const { importId } = await params;
  return handleImportStatus(request, apiDeps(), importId);
}

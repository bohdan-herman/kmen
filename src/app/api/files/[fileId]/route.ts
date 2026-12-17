import { handleStatementDownload } from "@/features/statements/server/routes";
import { apiDeps } from "@/server/http/api-deps";

export async function GET(request: Request, { params }: RouteContext<"/api/files/[fileId]">): Promise<Response> {
  const { fileId } = await params;
  return handleStatementDownload(request, apiDeps(), fileId);
}

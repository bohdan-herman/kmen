import { handleStatementContent } from "@/features/statements/server/routes";
import { apiDeps } from "@/server/http/api-deps";

export async function PUT(request: Request, { params }: RouteContext<"/api/statements/[fileId]/content">): Promise<Response> {
  const { fileId } = await params;
  return handleStatementContent(request, apiDeps(), fileId);
}

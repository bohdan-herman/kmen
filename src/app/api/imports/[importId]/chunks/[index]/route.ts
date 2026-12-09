import { handleChunk } from "@/features/imports/server/routes";
import { apiDeps } from "@/server/http/api-deps";

export async function PUT(request: Request, { params }: RouteContext<"/api/imports/[importId]/chunks/[index]">): Promise<Response> {
  const { importId, index } = await params;
  return handleChunk(request, apiDeps(), importId, index);
}

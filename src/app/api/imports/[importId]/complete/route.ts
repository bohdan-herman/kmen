import { handleComplete } from "@/features/imports/server/routes";
import { apiDeps } from "@/server/http/api-deps";

export async function POST(request: Request, { params }: RouteContext<"/api/imports/[importId]/complete">): Promise<Response> {
  const { importId } = await params;
  return handleComplete(request, apiDeps(), importId);
}

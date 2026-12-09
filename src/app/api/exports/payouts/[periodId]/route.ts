import { handlePayoutExport } from "@/features/ledger/server/export";
import { apiDeps } from "@/server/http/api-deps";

export async function GET(request: Request, { params }: RouteContext<"/api/exports/payouts/[periodId]">): Promise<Response> {
  const { periodId } = await params;
  return handlePayoutExport(request, apiDeps(), periodId);
}

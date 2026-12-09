import { suggestRouteDeps } from "@/features/ai/server/deps";
import { handleSuggestMapping } from "@/features/ai/server/routes";

export function POST(request: Request): Promise<Response> {
  return handleSuggestMapping(request, suggestRouteDeps());
}

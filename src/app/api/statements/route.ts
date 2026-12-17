import { handleRegisterStatement } from "@/features/statements/server/routes";
import { apiDeps } from "@/server/http/api-deps";

export function POST(request: Request): Promise<Response> {
  return handleRegisterStatement(request, apiDeps());
}

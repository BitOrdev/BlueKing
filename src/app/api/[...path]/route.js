import server from "../../../server/api.js";
import { resolveEnvironment } from "../../../server/runtime/runtime.mjs";
export const dynamic = "force-dynamic";

async function handle(request) {
  const context = resolveEnvironment(request);
  return server.fetch(context.request, context.env);
}

export const GET = handle;
export const POST = handle;

import { executeQuote, swapRoute } from "../../../../server/swap/uniswap.js";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(request) {
  return swapRoute(request, executeQuote);
}

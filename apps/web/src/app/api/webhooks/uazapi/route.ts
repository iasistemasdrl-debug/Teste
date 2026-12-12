import { handleWebhook } from "@/lib/webhook-route";
import { parseUazapi } from "@/lib/webhooks";
export const dynamic = "force-dynamic";
export const POST = (req: Request) => handleWebhook(req, "uazapi", (b) => parseUazapi(b));

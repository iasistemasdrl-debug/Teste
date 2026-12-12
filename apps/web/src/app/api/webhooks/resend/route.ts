import { handleWebhook } from "@/lib/webhook-route";
import { parseResend } from "@/lib/webhooks";
export const dynamic = "force-dynamic";
export const POST = (req: Request) => handleWebhook(req, "resend", (b, r) => parseResend(b, r.headers.get("svix-id")));

import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { begin, disconnect, finish, syncModels, type Reply } from "@/modules/chatgpt/connection";
import { localOrigin } from "@/modules/chatgpt/local";
import { open, random, seal } from "@/modules/chatgpt/store";

export const runtime = "nodejs";
type Context = { params: Promise<{ action: string }> };
const cookie = "kavero-chatgpt-attempt";
const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
const denied = () => new Response("This action requires local Studio.", { status: 403, headers });
const redirect = (url: string | URL) => NextResponse.redirect(url, { status: 303, headers });
const hub = (origin: string, result: string) => redirect(origin + "/settings/models?source=cloud&chatgpt=" + result);

async function owner() {
  const { data, error } = await (await createClient()).auth.getUser();
  return error ? null : data.user?.id;
}

export async function POST(request: NextRequest, context: Context) {
  const origin = localOrigin(request);
  if (!origin) return denied();
  const user = await owner();
  if (!user) return denied();
  const { action } = await context.params;
  try {
    if (action === "start" || action === "different") {
      const binding = random();
      const response = redirect(await begin(user, origin, binding, action === "different"));
      response.cookies.set(cookie, binding, { httpOnly: true, sameSite: "lax", path: "/api/chatgpt", maxAge: 600 });
      return response;
    }
    if (action === "refresh") {
      await syncModels(user);
      return hub(origin, "refreshed");
    }
    if (action === "disconnect") {
      const id = (await request.formData()).get("connection");
      if (typeof id !== "string") return denied();
      return hub(origin, await disconnect(user, id) ? "disconnected" : "unconfirmed");
    }
    return denied();
  } catch { return hub(origin, action === "refresh" ? "models-unavailable" : "failed"); }
}

export async function GET(request: NextRequest, context: Context) {
  const origin = localOrigin(request);
  if (!origin) return denied();
  const { action } = await context.params;
  const params = request.nextUrl.searchParams;
  try {
    if (action === "callback") {
      // OpenAI requires 127.0.0.1. Return a short-lived sealed reply to the
      // originating browser host, where both Studio and attempt cookies live.
      const state = params.get("state") ?? "";
      if (!origin.startsWith("http://127.0.0.1") || !/^[li][\w-]{43}$/.test(state)
        || ["state", "code", "client_id", "error", "iss"].some(key => params.getAll(key).length > 1)
        || (params.has("iss") && params.get("iss") !== "https://auth.openai.com")) return denied();
      const target = state.startsWith("l") ? origin.replace("127.0.0.1", "localhost") : origin;
      const ticket = await seal("callback", {
        origin: target, state, code: params.has("error") ? "" : params.get("code") ?? "",
        client: params.get("client_id") ?? "", expires: Date.now() + 60000,
      } satisfies Reply);
      return redirect(target + "/api/chatgpt/finish?ticket=" + ticket);
    }
    if (action !== "finish") return denied();
    const binding = request.cookies.get(cookie)?.value;
    const user = await owner();
    if (!user || !binding) return hub(origin, "failed");
    const reply = await open<Reply>("callback", params.get("ticket") ?? "");
    if (reply.origin !== origin) return denied();
    const response = hub(origin, await finish(user, reply, binding));
    response.cookies.set(cookie, "", { path: "/api/chatgpt", maxAge: 0 });
    return response;
  } catch { return hub(origin, "failed"); }
}

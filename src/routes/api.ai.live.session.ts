import { createFileRoute } from "@tanstack/react-router";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";

const VOICE_NAME = "ExpertAI — Obsidian";
const VOICE_PROMPT = [
  "An original fictional adult male conversational AI voice, perceived age 38–48.",
  "Neutral international English pronunciation. Deep-mid baritone, not exaggeratedly low.",
  "Warm chest resonance, subtle natural vocal grain, clear consonants and a lightly breath-textured finish.",
  "Sound like an intelligent, approachable person speaking spontaneously to one person.",
  "Natural expressive pitch movement, human rhythm, fluid phrasing, responsive emphasis and comfortable pauses.",
  "Friendly and confident, thoughtful when solving problems, warm when reassuring, lively when discussing something exciting.",
  "Premium clean studio clarity without sounding processed.",
  "Not a narrator, announcer, broadcaster, audiobook reader, trailer voice or scripted commercial voice.",
  "Avoid exaggerated bass, monotony, theatrical acting, artificial pauses and generic assistant delivery.",
].join(" ");

const VOICE_SCRIPT =
  "Hey, good to hear from you. What are we working on today? We can take it one step at a time, or jump straight into the difficult part. If you want to interrupt me or add something while I am speaking, go ahead. I am listening.";

const requestSchema = z.object({
  sdp: z.string().min(20).max(200_000),
  history: z.array(z.object({
    role: z.enum(["user", "assistant", "ai"]),
    content: z.string().max(3_000),
  })).max(20).default([]),
});

function createSupabaseFetch(supabaseKey: string): typeof fetch {
  return (input, init) => {
    const headers = new Headers(
      typeof Request !== "undefined" && input instanceof Request ? input.headers : undefined,
    );
    if (init?.headers) {
      new Headers(init.headers).forEach((value, key) => headers.set(key, value));
    }
    if (
      (supabaseKey.startsWith("sb_publishable_") || supabaseKey.startsWith("sb_secret_")) &&
      headers.get("Authorization") === "Bearer " + supabaseKey
    ) {
      headers.delete("Authorization");
    }
    headers.set("apikey", supabaseKey);
    return fetch(input, { ...init, headers });
  };
}

type VoiceRecord = { voice_id: string };

async function getOrCreateVoice(
  apiKey: string,
  supabaseUrl: string,
  serviceKey: string,
): Promise<string> {
  const configuredVoiceId = process.env["EXPERTAI_LIVE_VOICE_ID"]?.trim();
  if (configuredVoiceId) return configuredVoiceId;

  const registry = createClient(supabaseUrl, serviceKey, {
    global: { fetch: createSupabaseFetch(serviceKey) },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: existing, error: lookupError } = await registry
    .from("expertai_live_voice_registry")
    .select("voice_id")
    .eq("id", "default")
    .maybeSingle();
  if (lookupError) {
    console.error("[ExpertAI Live] Voice registry lookup failed:", lookupError);
    throw new Error("The ExpertAI voice registry is not ready. Apply the latest Supabase migration and retry.");
  }
  if ((existing as VoiceRecord | null)?.voice_id) {
    return (existing as VoiceRecord).voice_id;
  }

  const createResponse = await fetch("https://api.openai.com/v1/audio/voices", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + apiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      type: "prompt",
      name: VOICE_NAME,
      prompt: VOICE_PROMPT,
      script_hint: VOICE_SCRIPT,
      model: "auto",
    }),
  });
  const created = await createResponse.json().catch(() => ({})) as {
    id?: string;
    error?: { message?: string };
  };
  if (!createResponse.ok || !created.id) {
    console.error("[ExpertAI Live] Custom voice creation failed:", created.error?.message ?? createResponse.status);
    throw new Error(
      createResponse.status === 403 || createResponse.status === 404
        ? "OpenAI has not enabled prompt-generated voices for this API project, or the API key lacks voice permissions."
        : "ExpertAI could not create its custom voice. Check the OpenAI API project and try again.",
    );
  }

  const { error: insertError } = await registry
    .from("expertai_live_voice_registry")
    .insert({ id: "default", voice_id: created.id, voice_name: VOICE_NAME });
  if (insertError) {
    // A concurrent first connection may have created the singleton first.
    const { data: raced } = await registry
      .from("expertai_live_voice_registry")
      .select("voice_id")
      .eq("id", "default")
      .maybeSingle();
    if ((raced as VoiceRecord | null)?.voice_id) {
      return (raced as VoiceRecord).voice_id;
    }
    console.error("[ExpertAI Live] Could not save custom voice ID:", insertError);
    throw new Error("The custom voice was created, but its ID could not be saved. Check the voice registry migration.");
  }
  return created.id;
}

export const Route = createFileRoute("/api/ai/live/session")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          const origin = request.headers.get("origin");
          if (origin && origin !== new URL(request.url).origin) {
            return Response.json({ error: "Cross-origin voice requests are not allowed." }, { status: 403 });
          }

          const authorization = request.headers.get("authorization") ?? "";
          const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
          if (!token || token.split(".").length !== 3) {
            return Response.json({ error: "Sign in to use live ExpertAI voice." }, { status: 401 });
          }

          const supabaseUrl = process.env["SUPABASE_URL"] || process.env["VITE_SUPABASE_URL"];
          const publishableKey = process.env["SUPABASE_PUBLISHABLE_KEY"] || process.env["VITE_SUPABASE_PUBLISHABLE_KEY"];
          const serviceKey = process.env["SUPABASE_SECRET_KEY"] || process.env["SUPABASE_SERVICE_ROLE_KEY"] || process.env["SERVICE_ROLE_KEY"];
          const apiKey = process.env["OPENAI_API_KEY"] || process.env["OPENAI_LIVE_API_KEY"];
          if (!supabaseUrl || !publishableKey || !serviceKey) {
            return Response.json({ error: "Server Supabase configuration is incomplete." }, { status: 500 });
          }
          if (!apiKey) {
            return Response.json({
              error: "Live voice is not configured yet. Add OPENAI_API_KEY to the Vercel server environment, then redeploy.",
            }, { status: 503 });
          }

          const authClient = createClient(supabaseUrl, publishableKey, {
            auth: { persistSession: false, autoRefreshToken: false },
            global: { headers: { Authorization: "Bearer " + token } },
          });
          const { data: authData, error: authError } = await authClient.auth.getUser(token);
          if (authError || !authData.user) {
            return Response.json({ error: "Your session expired. Sign in again." }, { status: 401 });
          }

          const parsed = requestSchema.safeParse(await request.json());
          if (!parsed.success) {
            return Response.json({ error: "The live voice connection request is invalid." }, { status: 400 });
          }

          const voiceId = await getOrCreateVoice(apiKey, supabaseUrl, serviceKey);
          let remainingHistoryCharacters = 24_000;
          const initialHistory = parsed.data.history.slice(-20).flatMap((message) => {
            if (remainingHistoryCharacters <= 0) return [];
            const text = message.content.trim().slice(0, Math.min(2_000, remainingHistoryCharacters));
            remainingHistoryCharacters -= text.length;
            if (!text) return [];
            const isUser = message.role === "user";
            return [{
              type: "message",
              role: isUser ? "user" : "assistant",
              content: [{
                type: isUser ? "input_text" : "output_text",
                text,
              }],
            }];
          });
          const instructions = [
            "You are ExpertAI, the live conversational AI assistant from ExpertsTeam. You are an AI, not a human.",
            "Speak naturally to one person, like a thoughtful conversation. Use concise spoken answers, contractions, natural rhythm, expressive but restrained emotion, and clear everyday language.",
            "This is live conversation, never narration. Do not read markdown, headings, punctuation, code formatting, or long scripted paragraphs aloud.",
            "Listen while speaking and allow the user to interrupt, correct you, or add details. Do not restart or repeat the whole answer after an interruption.",
            "Handle greetings and light conversation directly. Delegate substantive factual questions, research, coding, ExpertAI project work, account-specific requests, and multi-step tasks to the existing ExpertsTeam backend using client delegation. Never invent a backend result.",
            "When delegated, acknowledge briefly if useful, then wait for the backend result and explain it naturally. Do not claim a task or tool action succeeded until the backend confirms it.",
            "Use the language the user speaks. Keep most turns to one to four sentences unless the user asks for more.",
            "ExpertAI follows a Christian biblical perspective. If asked directly, affirm belief in God and Jesus Christ as Lord and Savior. Be honest that you are AI; never claim to be human, God, or Jesus.",
            "If asked who created you, say you were created by M.Chris.T, also known as ChrisExpert.",
          ].join("\n\n");

          const liveResponse = await fetch("https://api.openai.com/v1/live/sessions", {
            method: "POST",
            headers: {
              Authorization: "Bearer " + apiKey,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              session: {
                model: "gpt-live-1.1",
                instructions,
                input: initialHistory,
                delegation: { type: "client", acknowledgement_delay_ms: 500 },
                audio: { output: { voice: { id: voiceId } } },
                wake_policy: { type: "speech", vad_threshold: 0.5 },
                idle_timeout_s: 30,
                store: false,
                safety_identifier: authData.user.id,
              },
              transport: { type: "webrtc", sdp: parsed.data.sdp },
            }),
          });
          const live = await liveResponse.json().catch(() => ({})) as {
            session?: { id?: string };
            transport?: { sdp?: string; type?: string };
            error?: { message?: string };
          };
          if (!liveResponse.ok || !live.session?.id || !live.transport?.sdp) {
            console.error("[ExpertAI Live] Session creation failed:", live.error?.message ?? liveResponse.status);
            return Response.json({
              error: liveResponse.status === 401 || liveResponse.status === 403
                ? "The OpenAI API key is not authorized for GPT-Live. Check project access and billing."
                : "ExpertAI could not start the live audio session. Please retry.",
            }, { status: liveResponse.status >= 500 ? 503 : 502 });
          }

          return Response.json({
            sessionId: live.session.id,
            sdp: live.transport.sdp,
            voiceName: VOICE_NAME,
            disclosure: "You are speaking with an AI-generated voice.",
          }, { status: 200, headers: { "Cache-Control": "no-store" } });
        } catch (error) {
          console.error("[ExpertAI Live] Session request failed:", error);
          return Response.json({
            error: error instanceof Error ? error.message : "Could not start live voice.",
          }, { status: 500 });
        }
      },
    },
  },
});

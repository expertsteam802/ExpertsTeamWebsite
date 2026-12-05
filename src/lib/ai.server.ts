import { AI_SYSTEM_PROMPT, AI_WORKSPACE_PROMPT } from "./ai-prompt";
import { generateExpertAiContent } from "./kilo-gateway.server";

export type AiAttachment = {
  name: string;
  mimeType?: string;
  text?: string;
  dataUrl?: string;
  size?: number;
};

function buildAttachmentSummary(attachments: AiAttachment[] = []) {
  if (!attachments.length) return "";

  return attachments
    .map((attachment) => {
      const label = attachment.name || "attachment";
      const content = attachment.text?.trim() || attachment.dataUrl || "";
      const safeContent = content.length > 4000 ? `${content.slice(0, 4000)}…` : content;
      return `Attachment: ${label}\nMime: ${attachment.mimeType || "unknown"}\n${safeContent}`;
    })
    .join("\n\n");
}

export async function askChrisAi(
  {
    prompt,
    mode,
    history = [],
    attachments = [],
  }: {
    prompt: string;
    mode: "chat" | "workspace";
    history?: { role: string; content: string }[];
    attachments?: AiAttachment[];
  },
  apiKey?: string,
): Promise<{ reply: string }> {
  const cleanPrompt = prompt.trim();
  if (!cleanPrompt) throw new Error("Please type a message first.");

  const systemPrompt = mode === "workspace" ? AI_WORKSPACE_PROMPT : AI_SYSTEM_PROMPT;

  const promptWithAttachments = [cleanPrompt, buildAttachmentSummary(attachments)]
    .filter(Boolean)
    .join("\n\n");

  const json = await generateExpertAiContent(
    {
      systemInstruction: {
        parts: [{ text: systemPrompt }],
      },
      contents: [
        ...history.slice(-10).map((message) => ({
          role:
            message.role === "ai" || message.role === "assistant"
              ? ("model" as const)
              : ("user" as const),
          parts: [{ text: String(message.content ?? "").slice(0, 4000) }],
        })),
        { role: "user", parts: [{ text: promptWithAttachments }] },
      ],
      generationConfig: {
        maxOutputTokens: mode === "workspace" ? 16384 : 8192,
      },
    },
    apiKey,
  );

  const candidate = json.candidates?.[0];
  if (candidate?.finishReason === "MAX_TOKENS") {
    throw new Error("ExpertAI's answer was too long. Please try a shorter request.");
  }

  const reply =
    candidate?.content?.parts
      ?.filter((part) => !part.thought)
      .map((part) => part.text ?? "")
      .join("")
      .trim() ?? "";

  if (!reply) {
    throw new Error(
      json.promptFeedback?.blockReason
        ? "ExpertAI couldn't answer that request. Please rephrase it and try again."
        : "ExpertAI returned an empty answer. Please try again.",
    );
  }

  return { reply };
}

export async function generateExpertImage(
  input: { prompt: string },
  _apiKey?: string,
): Promise<{ mimeType: string; data: string }> {
  const apiKey = process.env["OPENAI_API_KEY"]?.trim();
  if (!apiKey) {
    throw new Error("Image generation is not configured yet. Add OPENAI_API_KEY to the server environment; text chat and image understanding continue to work without it.");
  }

  const prompt = input.prompt.trim().slice(0, 2000);
  if (!prompt) throw new Error("Describe the image you want to create.");

  let response: Response;
  try {
    response = await fetch("https://api.openai.com/v1/images/generations", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + apiKey,
      },
      body: JSON.stringify({
        model: (process.env["OPENAI_IMAGE_MODEL"] || "gpt-image-1").trim(),
        prompt,
        size: "1024x1024",
        quality: "medium",
        output_format: "png",
      }),
      signal: AbortSignal.timeout(120000),
    });
  } catch (error) {
    console.error("[ExpertAI image] Image provider request failed:", error);
    throw new Error("The image service could not be reached. Please try again.");
  }

  if (!response.ok) {
    const detail = (await response.text()).slice(0, 1200);
    console.error("[ExpertAI image] Provider returned HTTP", response.status, detail);
    if (response.status === 401 || response.status === 403) {
      throw new Error("The configured image API key was rejected. Check OPENAI_API_KEY in the server environment.");
    }
    if (response.status === 429) throw new Error("The image service is busy or its quota is exhausted. Try again later.");
    if (response.status >= 500) throw new Error("The image service is temporarily unavailable. Please try again later.");
    throw new Error("The image request was rejected. Check the image model configuration and try again.");
  }

  const payload = await response.json() as {
    data?: { b64_json?: string; url?: string }[];
    error?: { message?: string };
  };
  const imageData = payload.data?.[0]?.b64_json;
  if (!imageData) {
    console.error("[ExpertAI image] Provider returned no base64 image data.");
    throw new Error("The image service returned no image. Please try a different prompt.");
  }
  return { mimeType: "image/png", data: imageData };
}

export async function transcribeExpertAiAudio(name: string, mimeType: string, base64: string): Promise<string> {
  const apiKey = process.env["OPENAI_API_KEY"]?.trim();
  if (!apiKey) {
    throw new Error("Audio transcription is not configured yet. Add OPENAI_API_KEY to the server environment, or use the browser voice button.");
  }
  const audio = Buffer.from(base64, "base64");
  if (!audio.length || audio.length > 3_000_000) throw new Error("Audio attachments must be smaller than 3 MB.");
  const safeName = name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120) || "voice-note.webm";
  const form = new FormData();
  form.append("file", new Blob([audio], { type: mimeType || "audio/webm" }), safeName);
  form.append("model", (process.env["OPENAI_TRANSCRIPTION_MODEL"] || "gpt-4o-mini-transcribe").trim());
  form.append("response_format", "json");

  let response: Response;
  try {
    response = await fetch("https://api.openai.com/v1/audio/transcriptions", {
      method: "POST",
      headers: { Authorization: "Bearer " + apiKey },
      body: form,
      signal: AbortSignal.timeout(90000),
    });
  } catch (error) {
    console.error("[ExpertAI audio] Transcription request failed:", error);
    throw new Error("The audio transcription service could not be reached.");
  }
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 1000);
    console.error("[ExpertAI audio] Provider returned HTTP", response.status, detail);
    if (response.status === 401 || response.status === 403) throw new Error("The configured audio API key was rejected.");
    if (response.status === 429) throw new Error("Audio transcription is busy or its quota is exhausted. Try again later.");
    throw new Error("Audio transcription failed (HTTP " + response.status + ").");
  }
  const payload = await response.json() as { text?: string };
  const transcript = payload.text?.trim();
  if (!transcript) throw new Error("No speech could be recognized in that audio file.");
  return transcript.slice(0, 50_000);
}

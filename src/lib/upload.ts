import { supabase } from "@/integrations/supabase/client";

export const MAX_UPLOAD_BYTES = 200 * 1024 * 1024; // 200MB hard limit

/**
 * Public image files are downloaded by other members, so store web-sized
 * derivatives instead of sending multi-megabyte originals to every viewer.
 * Non-raster formats and small images are preserved unchanged.
 */
export async function optimizePublicImageUpload(file: File): Promise<File> {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size <= 300 * 1024) return file;
  try {
    const bitmap = await createImageBitmap(file);
    try {
      let scale = Math.min(1, 1920 / bitmap.width, 1920 / bitmap.height);
      let best: Blob | null = null;
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        const context = canvas.getContext("2d");
        if (!context) return file;
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", Math.max(0.5, 0.82 - attempt * 0.08)));
        if (blob && (!best || blob.size < best.size)) best = blob;
        if (blob && blob.size <= 650 * 1024) break;
        scale *= 0.84;
      }
      if (!best || best.type !== "image/webp" || best.size >= file.size) return file;
      const name = file.name.replace(/\.(jpe?g|png|webp)$/i, "") + ".webp";
      return new File([best], name, { type: "image/webp", lastModified: Date.now() });
    } finally {
      bitmap.close();
    }
  } catch {
    return file;
  }
}



export async function uploadViaDriveChunks(input: {
  file: File;
  token: string;
  category: string;
  scope?: "shared" | "published";
  projectId?: string;
  releaseId?: string;
  relativePath?: string;
  onProgress?: (percent: number) => void;
}): Promise<string> {
  const apiKey = import.meta.env["VITE_SUPABASE_PUBLISHABLE_KEY"];
  const start = await fetch("/api/platform-media/start", {
    method: "POST",
    headers: { authorization: "Bearer " + input.token, apikey: apiKey, "content-type": "application/json" },
    body: JSON.stringify({
      category: input.category, scope: input.scope || "shared", mimeType: input.file.type || "application/octet-stream",
      sizeBytes: input.file.size, fileName: input.file.name, projectId: input.projectId,
      releaseId: input.releaseId, relativePath: input.relativePath,
    }),
  });
  const started = await start.json().catch(() => ({})) as { objectId?: string; error?: string };
  if (!start.ok || !started.objectId) throw new Error(start.status === 409 ? "PRIVILEGED_STORAGE" : started.error || "Could not start the resumable upload.");
  const chunkSize = 4 * 1024 * 1024;
  try {
    for (let offset = 0; offset < input.file.size; offset += chunkSize) {
      const end = Math.min(offset + chunkSize, input.file.size);
      const chunk = input.file.slice(offset, end);
      let lastError: Error | null = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const response = await fetch("/api/platform-media/chunk", {
            method: "PUT",
            headers: {
              authorization: "Bearer " + input.token,
              apikey: apiKey,
              "x-upload-object-id": started.objectId,
              "content-range": "bytes " + offset + "-" + (end - 1) + "/" + input.file.size,
              "content-type": input.file.type || "application/octet-stream",
            },
            body: chunk,
          });
          const result = await response.json().catch(() => ({})) as { complete?: boolean; error?: string };
          if (!response.ok) throw new Error(result.error || "Upload chunk failed (HTTP " + response.status + ").");
          if (end === input.file.size && !result.complete) throw new Error("Drive did not confirm the final upload chunk.");
          lastError = null;
          break;
        } catch (error) {
          lastError = error instanceof Error ? error : new Error("Upload chunk failed.");
          if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
        }
      }
      if (lastError) throw lastError;
      input.onProgress?.(Math.round((end / input.file.size) * 100));
    }
  } catch (error) {
    await fetch("/api/platform-media/" + started.objectId, {
      method: "DELETE",
      headers: { authorization: "Bearer " + input.token, apikey: apiKey },
    }).catch(() => undefined);
    throw error;
  }
  return started.objectId;
}

type UploadArgs = {
  file: File;
  userId: string;
  category?: string;
  onProgress: (percent: number) => void;
};

/**
 * Uploads straight to storage over XHR so we can report real upload percentage
 * (the JS client does not expose progress events).
 */
export async function uploadWithProgress({
  file,
  userId,
  category = "resource",
  onProgress,
}: UploadArgs): Promise<string> {
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new Error("That file is larger than the 200MB upload limit.");
  }

  // Compress large raster images before they enter public/shared storage.
  // This preserves original files for non-image uploads and skips small images.
  const uploadFile = file.type.startsWith("image/") ? await optimizePublicImageUpload(file) : file;

  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error("You need to be signed in to upload.");

  const apiKey = import.meta.env["VITE_SUPABASE_PUBLISHABLE_KEY"];
  if (uploadFile.size > 3 * 1024 * 1024) {
    try {
      const objectId = await uploadViaDriveChunks({ file: uploadFile, token, category, onProgress });
      return "/api/platform-media/" + objectId;
    } catch (error) {
      if (!(error instanceof Error) || error.message !== "PRIVILEGED_STORAGE") throw error;
      const safeName = uploadFile.name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 160) || "upload.bin";
      const path = userId + "/" + crypto.randomUUID() + "-" + safeName;
      const { error: uploadError } = await supabase.storage.from("uploads").upload(path, uploadFile, {
        cacheControl: "31536000", upsert: false, contentType: uploadFile.type || "application/octet-stream",
      });
      if (uploadError) throw uploadError;
      onProgress(100);
      return path;
    }
  }
  let savedPath = "";

  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/platform-media/upload");
    xhr.setRequestHeader("authorization", `Bearer ${token}`);
    xhr.setRequestHeader("apikey", apiKey);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100));
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const result = JSON.parse(xhr.responseText) as { path?: string; error?: string };
          if (!result.path) throw new Error("Upload completed without a media URL.");
          savedPath = result.path;
          onProgress(100);
          resolve();
        } catch (error) { reject(error); }
      } else {
        let message = xhr.responseText;
        try { message = (JSON.parse(xhr.responseText) as { error?: string }).error || message; } catch { /* use response text */ }
        reject(new Error(message || `Upload failed (${xhr.status}).`));
      }
    };
    xhr.onerror = () => reject(new Error("Upload failed. Check your connection and try again."));
    const form = new FormData();
    form.append("file", uploadFile, uploadFile.name);
    form.append("category", category);
    xhr.send(form);
  });

  return savedPath;
}

export async function signedUrlFor(path: string) {
  if (path.startsWith("/api/platform-media/") || /^https:\/\//i.test(path)) return path;
  const { data, error } = await supabase.storage.from("uploads").createSignedUrl(path, 60 * 60);
  if (error) throw error;
  return data.signedUrl;
}

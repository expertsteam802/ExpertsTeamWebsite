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


type UploadArgs = {
  file: File;
  userId: string;
  onProgress: (percent: number) => void;
};

/**
 * Uploads straight to storage over XHR so we can report real upload percentage
 * (the JS client does not expose progress events).
 */
export async function uploadWithProgress({
  file,
  userId,
  onProgress,
}: UploadArgs): Promise<string> {
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new Error("That file is larger than the 200MB upload limit.");
  }

  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error("You need to be signed in to upload.");

  const safeName = file.name.replace(/[^\w.-]+/g, "_");
  const path = `${userId}/${Date.now()}-${safeName}`;
  const baseUrl = import.meta.env["VITE_SUPABASE_URL"];
  const apiKey = import.meta.env["VITE_SUPABASE_PUBLISHABLE_KEY"];

  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${baseUrl}/storage/v1/object/uploads/${path}`);
    xhr.setRequestHeader("authorization", `Bearer ${token}`);
    xhr.setRequestHeader("apikey", apiKey);
    xhr.setRequestHeader("x-upsert", "false");
    if (file.type) xhr.setRequestHeader("content-type", file.type);

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        onProgress(Math.round((event.loaded / event.total) * 100));
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(100);
        resolve();
      } else {
        reject(new Error(`Upload failed (${xhr.status}): ${xhr.responseText}`));
      }
    };
    xhr.onerror = () => reject(new Error("Upload failed. Check your connection and try again."));
    xhr.send(file);
  });

  return path;
}

export async function signedUrlFor(path: string) {
  const { data, error } = await supabase.storage.from("uploads").createSignedUrl(path, 60 * 60);
  if (error) throw error;
  return data.signedUrl;
}

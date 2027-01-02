import type { BuilderImage } from "@/lib/studio-builder";

const MAX_SIDE = 1400;

/** Shrinks pictures in the browser, so photos from a phone are small enough to send. */
export async function readStudioImages(files: File[], room: number): Promise<BuilderImage[]> {
  const pictures = files.filter((file) => /^image\/(png|jpeg|webp)$/.test(file.type));
  if (!pictures.length) throw new Error("Choose a PNG, JPG or WebP picture.");
  if (room < 1) throw new Error("You can add up to three pictures.");
  return Promise.all(pictures.slice(0, room).map(shrink));
}

async function shrink(file: File): Promise<BuilderImage> {
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error("This picture could not be opened.");
  });
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This picture could not be opened.");
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  for (const quality of [0.85, 0.7, 0.5]) {
    const data = canvas.toDataURL("image/jpeg", quality).split(",")[1] ?? "";
    if (data.length < 2_600_000) {
      return { name: file.name.slice(0, 180), mimeType: "image/jpeg", data };
    }
  }
  throw new Error("This picture is too large.");
}

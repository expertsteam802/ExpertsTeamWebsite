export type ImageOptimizationOptions = {
  maxDimension?: number;
  quality?: number;
};

export async function optimizeImageForWeb(
  file: File,
  options: ImageOptimizationOptions = {},
): Promise<File> {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
    throw new Error("Choose a PNG, JPG or WebP image.");
  }

  const maxDimension = Math.max(64, Math.min(options.maxDimension ?? 1200, 2000));
  const quality = Math.max(0.5, Math.min(options.quality ?? 0.82, 0.95));
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;

  const context = canvas.getContext("2d", { alpha: true });
  if (!context) {
    bitmap.close();
    throw new Error("Your browser could not prepare this image.");
  }

  context.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((result) => {
      if (result) resolve(result);
      else reject(new Error("Your browser could not compress this image."));
    }, "image/webp", quality);
  });

  const baseName = file.name.replace(/\.[^.]+$/, "") || "image";
  return new File([blob], baseName + ".webp", {
    type: "image/webp",
    lastModified: Date.now(),
  });
}

/** Reads files in the browser so the chat can use them. */
export type UploadedFile = {
  name: string;
  mimeType: string;
  dataUrl?: string;
  text?: string;
  size?: number;
};

function fileToText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const isTextLike =
      file.type.startsWith("text/") ||
      file.name.endsWith(".txt") ||
      file.name.endsWith(".md") ||
      file.name.endsWith(".json") ||
      file.name.endsWith(".csv") ||
      file.name.endsWith(".js") ||
      file.name.endsWith(".ts") ||
      file.name.endsWith(".tsx") ||
      file.name.endsWith(".jsx") ||
      file.name.endsWith(".html") ||
      file.name.endsWith(".css") ||
      file.name.endsWith(".sql") ||
      file.name.endsWith(".yaml") ||
      file.name.endsWith(".yml") ||
      file.name.endsWith(".xml");

    if (!isTextLike) {
      resolve("");
      return;
    }

    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error(`Could not read ${file.name}.`));
    reader.readAsText(file);
  });
}

async function compressImageForAi(file: File): Promise<UploadedFile> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error(`Could not decode ${file.name}.`));
      element.src = objectUrl;
    });
    const scale = Math.min(1, 1280 / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Image compression is unavailable in this browser.");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    let quality = 0.76;
    let blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (value) => (value ? resolve(value) : reject(new Error("Could not compress image."))),
        "image/jpeg",
        quality,
      ),
    );
    while (blob.size > 850_000 && quality > 0.42) {
      quality -= 0.06;
      blob = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob(
          (value) => (value ? resolve(value) : reject(new Error("Could not compress image."))),
          "image/jpeg",
          quality,
        ),
      );
    }
    if (blob.size > 1_000_000) {
      throw new Error(`${file.name} is still too large after compression. Try a smaller image.`);
    }
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result ?? ""));
      reader.onerror = () => reject(new Error(`Could not read compressed ${file.name}.`));
      reader.readAsDataURL(blob);
    });
    return {
      name: file.name.replace(/\.[^.]+$/, "") + ".jpg",
      mimeType: "image/jpeg",
      dataUrl,
      size: blob.size,
    };
  } finally {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
}

type PdfJsPage = {
  getTextContent: () => Promise<{ items: Array<{ str?: string }> }>;
  getViewport: (options: { scale: number }) => { width: number; height: number };
  render: (options: {
    canvasContext: CanvasRenderingContext2D;
    viewport: { width: number; height: number };
  }) => { promise: Promise<void> };
};
type PdfJsDocument = { numPages: number; getPage: (page: number) => Promise<PdfJsPage> };
type PdfJsApi = {
  getDocument: (options: { data: Uint8Array }) => { promise: Promise<PdfJsDocument> };
  GlobalWorkerOptions: { workerSrc: string };
};
type TesseractWorker = {
  recognize: (image: HTMLCanvasElement) => Promise<{ data: { text: string } }>;
  terminate: () => Promise<void>;
};
type TesseractApi = {
  createWorker: (
    languages: string,
    oem: number,
    options: { workerPath: string; corePath: string; langPath: string },
  ) => Promise<TesseractWorker>;
};

function loadExternalScript(src: string, marker: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[data-expertai-lib="' + marker + '"]',
    );
    if (existing?.dataset.loaded === "true") {
      resolve();
      return;
    }
    const script = existing ?? document.createElement("script");
    const fail = () =>
      reject(
        new Error(
          "Could not load the free document-reading engine. Check your internet connection and try again.",
        ),
      );
    script.addEventListener("error", fail, { once: true });
    script.addEventListener(
      "load",
      () => {
        script.dataset.loaded = "true";
        resolve();
      },
      { once: true },
    );
    if (!existing) {
      script.src = src;
      script.async = true;
      script.dataset.expertaiLib = marker;
      document.head.appendChild(script);
    }
  });
}

async function readPdfWithOcr(file: File): Promise<string> {
  const pdfJsUrl = "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js";
  const tesseractUrl = "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js";
  await loadExternalScript(pdfJsUrl, "pdfjs");
  const pdfjs = (window as Window & { pdfjsLib?: PdfJsApi }).pdfjsLib;
  if (!pdfjs) throw new Error("The PDF reader could not start. Please retry the upload.");
  pdfjs.GlobalWorkerOptions.workerSrc =
    "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js";
  const bytes = new Uint8Array(await file.arrayBuffer());
  const pdf = await pdfjs.getDocument({ data: bytes }).promise;
  const pageCount = Math.min(pdf.numPages, 20);
  const extracted: string[] = [];
  let selectableCharacters = 0;

  for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
    const page = await pdf.getPage(pageNumber);
    const content = await page.getTextContent();
    const pageText = content.items
      .map((item) => item.str ?? "")
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    if (pageText) {
      extracted.push("Page " + pageNumber + "\n" + pageText);
      selectableCharacters += pageText.length;
    }
  }

  if (selectableCharacters >= 80) {
    const note = pdf.numPages > pageCount ? "\n\n[Only the first 20 pages were processed.]" : "";
    return extracted.join("\n\n").slice(0, 100_000) + note;
  }

  await loadExternalScript(tesseractUrl, "tesseract");
  const tesseract = (window as Window & { Tesseract?: TesseractApi }).Tesseract;
  if (!tesseract)
    throw new Error("The scanned-PDF OCR engine could not start. Please retry the upload.");
  const worker = await tesseract.createWorker("eng+fra", 1, {
    workerPath: "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/worker.min.js",
    corePath: "https://cdn.jsdelivr.net/npm/tesseract.js-core@5.1.1",
    langPath: "https://tessdata.projectnaptha.com/4.0.0",
  });
  try {
    const ocrPages: string[] = [];
    for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
      const page = await pdf.getPage(pageNumber);
      const viewport = page.getViewport({ scale: 1.6 });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Your browser could not prepare a PDF page for OCR.");
      await page.render({ canvasContext: context, viewport }).promise;
      const result = await worker.recognize(canvas);
      const text = result.data.text.trim();
      if (text) ocrPages.push("Page " + pageNumber + "\n" + text);
      canvas.width = 1;
      canvas.height = 1;
    }
    if (!ocrPages.length) {
      throw new Error(
        "No readable text could be detected in this scanned PDF. Try a clearer scan or upload individual page images.",
      );
    }
    const note =
      pdf.numPages > pageCount
        ? "\n\n[OCR processed the first 20 of " + pdf.numPages + " pages.]"
        : "";
    return (
      "[Text extracted from PDF using on-device OCR]\n\n" +
      ocrPages.join("\n\n").slice(0, 100_000) +
      note
    );
  } finally {
    await worker.terminate();
  }
}

export async function loadFileForAi(file: File): Promise<UploadedFile> {
  const textLike =
    file.type.startsWith("text/") ||
    /\.(txt|md|json|csv|js|ts|tsx|jsx|html|css|sql|yaml|yml|xml)$/i.test(file.name);
  const extension = file.name.toLowerCase().split(".").pop() ?? "";
  const documentLike = ["pdf", "docx", "pptx", "xlsx"].includes(extension);
  if (textLike && file.size > 200_000) {
    throw new Error(file.name + " is too large. Text files must be under 200 KB.");
  }
  if (documentLike && file.size > 3_000_000) {
    throw new Error(file.name + " is too large. Documents must be under 3 MB.");
  }
  if (file.type.startsWith("image/") && file.size > 12_000_000) {
    throw new Error(file.name + " is too large. Images must be under 12 MB before compression.");
  }
  if (!textLike && !documentLike && !file.type.startsWith("image/")) {
    throw new Error(
      file.name +
        " is not supported. Upload text, PDF, DOCX, PPTX, XLSX or image files. Use the microphone button for voice input.",
    );
  }
  if (extension === "pdf" || file.type === "application/pdf") {
    const text = await readPdfWithOcr(file);
    return {
      name: file.name,
      mimeType: "application/pdf",
      text: text.slice(0, 100_000),
      size: file.size,
    };
  }
  if (documentLike) {
    const documentMimeTypes: Record<string, string> = {
      docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    };
    return new Promise<UploadedFile>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () =>
        resolve({
          name: file.name,
          mimeType: file.type || documentMimeTypes[extension] || "application/octet-stream",
          dataUrl: String(reader.result ?? ""),
          size: file.size,
        });
      reader.onerror = () => reject(new Error("Could not read " + file.name + "."));
      reader.readAsDataURL(file);
    });
  }
  if (textLike) {
    const text = await fileToText(file);
    return {
      name: file.name,
      mimeType: file.type || "text/plain",
      text: text.slice(0, 24_000),
      size: file.size,
    };
  }
  return compressImageForAi(file);
}

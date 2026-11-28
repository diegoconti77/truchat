import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

// pdf.js is loaded lazily so the chat page only pays for it when the user
// actually drops a PDF; the worker script is served as an asset of this
// same origin, so extraction works fully offline.
let pdfjsPromise: Promise<typeof import("pdfjs-dist")> | null = null;

const getPdfjs = async () => {
  if (!pdfjsPromise) {
    pdfjsPromise = import("pdfjs-dist").then((pdfjs) => {
      pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
      return pdfjs;
    });
  }
  return pdfjsPromise;
};

/**
 * Extract the text content of a PDF file, page by page.
 * Image-only (scanned) PDFs return an empty string.
 */
export const extractPdfText = async (file: File): Promise<string> => {
  const pdfjs = await getPdfjs();
  const buffer = await file.arrayBuffer();
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(buffer) }).promise;
  try {
    const pages: string[] = [];
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      const page = await pdf.getPage(pageNumber);
      const textContent = await page.getTextContent();
      let line = "";
      const lines: string[] = [];
      for (const item of textContent.items) {
        // skip marked-content items that carry no text
        if (!("str" in item)) continue;
        line += item.str;
        if (item.hasEOL) {
          lines.push(line);
          line = "";
        }
      }
      if (line) lines.push(line);
      pages.push(lines.join("\n"));
    }
    return pages.join("\n\n").trim();
  } finally {
    await pdf.destroy();
  }
};

import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { groupPagesIntoParts, type PdfPart } from "@/lib/pdf-parts";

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
 * Extract the text content of a PDF file page by page and group the pages
 * into parts of at most PDF_PART_CHAR_LIMIT characters (see pdf-parts.ts),
 * so a PDF larger than the upload/content limit is split instead of being
 * rejected or truncated.
 *
 * Image-only (scanned) PDFs return an empty array.
 */
export const extractPdfTextParts = async (file: File): Promise<PdfPart[]> => {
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
    return groupPagesIntoParts(pages);
  } finally {
    await pdf.destroy();
  }
};

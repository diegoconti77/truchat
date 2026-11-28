// Splitting of extracted PDF text into upload-sized parts.
//
// Each part must stay within the per-file character cap enforced by the chat
// backend (MAX_FILE_CHARS in packages/v1/chat/llm.py): parts of at most this
// size reach the model without truncation. Keep the two values in sync.

export const PDF_PART_CHAR_LIMIT = 200000;

export interface PdfPart {
  text: string;
  /** 1-based page number of the first page in this part (inclusive) */
  startPage: number;
  /** 1-based page number of the last page in this part (inclusive) */
  endPage: number;
}

/**
 * Group per-page texts into parts of at most `limit` characters, cut at page
 * boundaries. Pages are separated by a blank line, which counts towards the
 * limit. Blank pages are skipped, and a document with no text yields [].
 *
 * A single page longer than the limit becomes its own (oversized) part: it
 * cannot be split at a page boundary, and the backend truncates it with its
 * usual "[file truncated]" marker.
 */
export const groupPagesIntoParts = (
  pages: string[],
  limit: number = PDF_PART_CHAR_LIMIT
): PdfPart[] => {
  const parts: PdfPart[] = [];
  let text = "";
  let startPage = 0;
  let endPage = 0;

  const flush = () => {
    if (text.trim()) {
      parts.push({ text, startPage, endPage });
    }
    text = "";
    startPage = 0;
    endPage = 0;
  };

  for (let index = 0; index < pages.length; index++) {
    const pageText = pages[index];
    const pageNumber = index + 1;
    // skip pages without extractable text
    if (!pageText.trim()) continue;

    // close the current part before it would exceed the limit
    if (text && text.length + pageText.length + 2 > limit) {
      flush();
    }
    if (!text) startPage = pageNumber;
    text = text ? `${text}\n\n${pageText}` : pageText;
    endPage = pageNumber;
  }
  flush();
  return parts;
};

/** Display name of one part of a PDF that was split into `total` parts. */
export const pdfPartName = (
  fileName: string,
  part: number,
  total: number,
  pages: { startPage: number; endPage: number }
): string =>
  `${fileName} (part ${part}/${total}, pages ${pages.startPage}-${pages.endPage})`;

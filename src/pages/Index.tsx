import { useState, useRef, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { marked } from "marked";
import { Paperclip, UploadCloud, X } from "lucide-react";
import { Link } from "react-router-dom";
import { extractPdfTextParts } from "@/lib/pdf-extract";
import { pdfPartName } from "@/lib/pdf-parts";
import { recordLoadedFiles } from "@/lib/loaded-files";

// Configure marked with tables enabled
marked.setOptions({
  gfm: true, // GitHub Flavored Markdown (includes tables)
  breaks: true,
});

// A file attached to a chat message (uploaded by drag and drop)
interface AttachedFile {
  name: string;
  content: string;
  size: number;
}

// An attached file waiting to be sent with the next message
interface PendingAttachment extends AttachedFile {
  id: number;
}

interface Message {
  id: number;
  role: "user" | "assistant";
  content: string;
  files?: AttachedFile[];
}

// Upload limits and supported file types: text files and PDFs whose content
// can be added to the conversation as context for the assistant
const MAX_FILE_BYTES = 2 * 1024 * 1024; // 2 MB per text file
const MAX_FILES_PER_MESSAGE = 5;
// PDFs are split into parts after extraction (see lib/pdf-extract), so they
// may be much larger than text files; this raw ceiling only guards the
// browser from documents it cannot reasonably process
const MAX_PDF_BYTES = 50 * 1024 * 1024; // 50 MB per PDF file
const TEXT_MIME_PREFIX = "text/";
const TEXT_MIME_TYPES = [
  "application/json",
  "application/xml",
  "application/javascript",
  "application/x-javascript",
  "application/yaml",
  "application/x-yaml",
  "application/toml",
  "application/x-sh",
  "application/sql",
];
const TEXT_EXTENSIONS = [
  ".txt", ".md", ".markdown", ".csv", ".tsv", ".json", ".jsonl", ".xml",
  ".html", ".htm", ".yaml", ".yml", ".toml", ".ini", ".cfg", ".conf",
  ".env", ".log", ".py", ".js", ".jsx", ".ts", ".tsx", ".css", ".scss",
  ".sh", ".bash", ".sql", ".java", ".c", ".h", ".cpp", ".hpp", ".rb",
  ".go", ".rs", ".php", ".r", ".tex", ".srt", ".vtt", ".svg",
];
// PDF files: their text is extracted in the browser (see lib/pdf-extract)
// and attached to the message like any other text file
const PDF_MIME_TYPES = ["application/pdf"];
const PDF_EXTENSIONS = [".pdf"];
const ACCEPT_ATTRIBUTE = [
  "text/*",
  ...TEXT_MIME_TYPES,
  ...TEXT_EXTENSIONS,
  ...PDF_MIME_TYPES,
  ...PDF_EXTENSIONS,
].join(",");

const isPdfFile = (file: File): boolean =>
  PDF_MIME_TYPES.includes(file.type) ||
  PDF_EXTENSIONS.some((ext) => file.name.toLowerCase().endsWith(ext));

const isTextFile = (file: File): boolean => {
  if (file.type.startsWith(TEXT_MIME_PREFIX)) return true;
  if (TEXT_MIME_TYPES.includes(file.type)) return true;
  const lower = file.name.toLowerCase();
  return TEXT_EXTENSIONS.some((ext) => lower.endsWith(ext));
};

// Strict UTF-8 decoding: binary files fail instead of producing
// garbage replacement characters
const readFileContent = (file: File): Promise<string> =>
  file.arrayBuffer().then(
    (buffer) => new TextDecoder("utf-8", { fatal: true }).decode(buffer)
  );

const formatBytes = (bytes: number): string => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const Index = () => {
  const [messages, setMessages] = useState<Message[]>([]);
  const [inputValue, setInputValue] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  // files dropped in the chat, sent with the next message
  const [attachments, setAttachments] = useState<PendingAttachment[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const dragDepthRef = useRef(0);
  const attachmentIdRef = useRef(0);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  };

  useEffect(() => {
    scrollToBottom();
  }, [messages]);

  // --- drag and drop file upload ---

  const hasFileDrag = (e: React.DragEvent): boolean =>
    Array.from(e.dataTransfer?.types ?? []).includes("Files");

  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault();
    if (!hasFileDrag(e)) return;
    dragDepthRef.current += 1;
    setIsDragging(true);
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    if (hasFileDrag(e)) e.dataTransfer.dropEffect = "copy";
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    if (!hasFileDrag(e)) return;
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    dragDepthRef.current = 0;
    setIsDragging(false);
    if (!hasFileDrag(e)) return;
    void addFiles(e.dataTransfer.files);
  };

  // Read dropped/selected files as UTF-8 text and queue them as attachments
  const addFiles = async (fileList: FileList | File[]) => {
    const incoming = Array.from(fileList);
    if (incoming.length === 0) return;

    const accepted: PendingAttachment[] = [];
    // set when the last processed PDF had to be split into parts
    let splitInfo: { name: string; count: number } | null = null;
    for (const file of incoming) {
      if (attachments.length + accepted.length >= MAX_FILES_PER_MESSAGE) {
        toast.error(
          `You can attach at most ${MAX_FILES_PER_MESSAGE} files per message.`
        );
        break;
      }
      if (file.size === 0) {
        toast.error(`"${file.name}" is empty.`);
        continue;
      }
      const isPdf = isPdfFile(file);
      // PDFs are split into parts after extraction, so they get a larger raw
      // ceiling; text files keep the plain size limit
      if (file.size > (isPdf ? MAX_PDF_BYTES : MAX_FILE_BYTES)) {
        toast.error(
          isPdf
            ? `"${file.name}" is too large. PDFs up to ${formatBytes(MAX_PDF_BYTES)} are supported (larger PDFs are split into parts automatically).`
            : `"${file.name}" is too large. Maximum size is ${formatBytes(MAX_FILE_BYTES)}.`
        );
        continue;
      }
      if (!isPdf && !isTextFile(file)) {
        toast.error(`"${file.name}" is not a supported text or PDF file.`);
        continue;
      }
      try {
        if (!isPdf) {
          const content = await readFileContent(file);
          accepted.push({
            id: ++attachmentIdRef.current,
            name: file.name,
            content,
            size: file.size,
          });
          continue;
        }

        // PDF: extract the text and split it into parts that fit the upload
        // limits instead of rejecting or truncating large documents
        const parts = await extractPdfTextParts(file);
        if (parts.length === 0) {
          toast.error(
            `"${file.name}" has no extractable text (scanned/image-only PDFs are not supported).`
          );
          continue;
        }

        // free attachment slots in this message
        const slots =
          MAX_FILES_PER_MESSAGE - attachments.length - accepted.length;
        if (parts.length === 1) {
          // small document: attach whole, like any other file
          accepted.push({
            id: ++attachmentIdRef.current,
            name: file.name,
            content: parts[0].text,
            size: file.size,
          });
        } else {
          const take = Math.min(parts.length, slots);
          for (let i = 0; i < take; i++) {
            accepted.push({
              id: ++attachmentIdRef.current,
              name: pdfPartName(file.name, i + 1, parts.length, parts[i]),
              content: parts[i].text,
              size: parts[i].text.length,
            });
          }
          splitInfo = { name: file.name, count: take };
          if (take < parts.length) {
            toast.warning(
              `"${file.name}" was split into ${parts.length} parts, but this message has room for ${take}. The remaining pages were not attached (max ${MAX_FILES_PER_MESSAGE} files per message).`
            );
          }
        }
      } catch {
        toast.error(
          isPdf
            ? `"${file.name}" could not be read as a PDF file.`
            : `"${file.name}" could not be read as a UTF-8 text file.`
        );
      }
    }

    if (accepted.length > 0) {
      setAttachments((prev) => [...prev, ...accepted]);
      if (splitInfo && accepted.length === splitInfo.count) {
        toast.success(
          `Attached "${splitInfo.name}" as ${splitInfo.count} parts`
        );
      } else {
        toast.success(
          accepted.length === 1
            ? `Attached "${accepted[0].name}"`
            : `Attached ${accepted.length} files`
        );
      }
    }
  };

  const removeAttachment = (id: number) => {
    setAttachments((prev) => prev.filter((file) => file.id !== id));
  };

  const handleAttachClick = () => {
    fileInputRef.current?.click();
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files?.length) void addFiles(e.target.files);
    // allow selecting the same file again later
    e.target.value = "";
  };

  // --- chat ---

  // Build conversation history from existing messages. User messages
  // that carried dropped files keep their content so the backend can
  // rebuild the file context on every turn.
  const buildHistory = () =>
    messages
      .filter((m) => m.content || m.files?.length)
      .map((m) => ({
        role: m.role,
        content: m.content,
        ...(m.files?.length
          ? { files: m.files.map((f) => ({ name: f.name, content: f.content })) }
          : {}),
      }));

  // Send a chat request (reusable for both initial load and user messages)
  const sendChatRequest = async (
    userInput: string,
    history: { role: string; content: string; files?: { name: string; content: string }[] }[],
    addUserMessage: boolean = true,
    files: AttachedFile[] = []
  ) => {
    if (isLoading) return;

    if (addUserMessage && (userInput || files.length > 0)) {
      const userMessage: Message = {
        id: Date.now(),
        role: "user",
        content: userInput,
        ...(files.length > 0 ? { files } : {}),
      };
      setMessages((prev) => [...prev, userMessage]);
    }

    setIsLoading(true);

    // Create placeholder for assistant message
    const assistantId = Date.now() + 1;
    setMessages((prev) => [
      ...prev,
      { id: assistantId, role: "assistant", content: "" },
    ]);

    // Create abort controller for stopping the stream
    abortControllerRef.current = new AbortController();

    try {
      // Streaming chat endpoint on the current host (see spec/7-chatui.md)
      const response = await fetch("/stream/web/v1/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          input: userInput,
          messages: history,
          files: files.map((f) => ({ name: f.name, content: f.content, size: f.size })),
        }),
        signal: abortControllerRef.current.signal,
      });

      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      const reader = response.body?.getReader();
      if (!reader) {
        throw new Error("No response body");
      }

      const decoder = new TextDecoder();
      let accumulated = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        const chunk = decoder.decode(value, { stream: true });
        // Parse streaming JSON - each chunk is a JSON string like "Hello"
        // Split by newlines and parse each line
        const lines = chunk.split('\n').filter(line => line.trim());
        for (const line of lines) {
          try {
            const parsed = JSON.parse(line);
            // The parsed result is just the string content
            if (typeof parsed === 'string') {
              accumulated += parsed;
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId ? { ...m, content: accumulated } : m
                )
              );
            }
          } catch {
            // Skip invalid JSON
          }
        }
      }

      // If no streaming content received, try to parse as regular JSON response
      if (!accumulated) {
        const text = decoder.decode();
        try {
          const data = JSON.parse(text);
          accumulated = data.output || data.message || "No response received";
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId ? { ...m, content: accumulated } : m
            )
          );
        } catch {
          // Keep empty if nothing parsed
        }
      }
    } catch (error) {
      // Don't show error toast if user aborted the request
      if (error instanceof Error && error.name === "AbortError") {
        // Request was aborted by user, keep the partial response
      } else {
        toast.error(
          error instanceof Error ? error.message : "Failed to send message"
        );
        // Remove the empty assistant placeholder on error
        setMessages((prev) => prev.filter((m) => m.id !== assistantId));
      }
    } finally {
      setIsLoading(false);
      abortControllerRef.current = null;
    }
  };

  // Send initial request with empty input on component mount
  useEffect(() => {
    sendChatRequest("", [], false);
  }, []);

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLoading) return;
    if (!inputValue.trim() && attachments.length === 0) return;

    const userInput = inputValue.trim();
    const files = attachments.map(({ name, content, size }) => ({ name, content, size }));

    // the attached files are now loaded into the conversation: remember
    // their metadata for the Knowledge page
    if (files.length > 0) {
      recordLoadedFiles(files.map(({ name, size }) => ({ name, size })));
    }

    // Build conversation history from existing messages (before adding current user message)
    const history = buildHistory();

    setInputValue("");
    setAttachments([]);
    await sendChatRequest(userInput, history, true, files);
  };

  const handleStopGeneration = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      setIsLoading(false);
      abortControllerRef.current = null;
    }
  };

  const handleReset = () => {
    if (isLoading && abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    setMessages([]);
    setAttachments([]);
    setIsLoading(false);
    // Send initial request with empty input
    setTimeout(() => sendChatRequest("", [], false), 0);
  };

  const handleRAG = async () => {
    if (isLoading) return;
    // Build conversation history from existing messages
    const history = buildHistory();
    // Send "@" message without showing it in the UI (addUserMessage = false)
    await sendChatRequest("@", history, false);
  };

  return (
    <div
      className="relative flex h-screen flex-col bg-background"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {/* Drag and drop overlay */}
      {isDragging && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-8">
          <div className="flex w-full max-w-xl flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-primary bg-background p-10 text-center shadow-lg">
            <UploadCloud className="h-10 w-10 text-primary" />
            <p className="text-lg font-semibold text-foreground">
              Drop files to attach them
            </p>
            <p className="text-sm text-muted-foreground">
              Release to add up to {MAX_FILES_PER_MESSAGE} text files (max{" "}
              {formatBytes(MAX_FILE_BYTES)} each) or PDFs — large PDFs are
              split into parts — to your next message
            </p>
          </div>
        </div>
      )}

      {/* Header */}
      <header className="flex items-center border-b px-4 py-3">
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={handleReset} disabled={isLoading}>
            Reset
          </Button>
          <Button variant="outline" size="sm" onClick={handleRAG} disabled={isLoading}>
            RAG
          </Button>
        </div>
        <h1 className="flex-1 text-center text-xl font-semibold text-foreground">TruChat</h1>
        <div className="flex w-[120px] items-center justify-end">
          <Button variant="outline" size="sm" asChild>
            <Link to="/knowledge">Knowledge</Link>
          </Button>
        </div>
      </header>

      {/* Messages Area */}
      <div className="flex-1 overflow-y-auto p-4">
        {messages.length === 0 ? (
          <div className="flex h-full items-center justify-center">
            <div className="text-center text-muted-foreground">
              <p className="text-lg">Welcome to TruChat</p>
              <p className="text-sm">Send a message to start the conversation</p>
              <p className="mt-1 text-xs">
                Drag and drop a text file or PDF here to attach it to your next message
              </p>
            </div>
          </div>
        ) : (
          <div className="mx-auto max-w-3xl space-y-4">
            {messages.map((message) => (
              <div
                key={message.id}
                className={`flex ${
                  message.role === "user" ? "justify-end" : "justify-start"
                }`}
              >
                <div
                  className={`max-w-[80%] rounded-lg px-4 py-2 ${
                    message.role === "user"
                      ? "bg-primary text-primary-foreground"
                      : "bg-muted text-foreground"
                  }`}
                >
                  {message.role === "user" && message.files && message.files.length > 0 && (
                    <div className="mb-2 flex flex-wrap gap-1">
                      {message.files.map((file, index) => (
                        <span
                          key={`${file.name}-${index}`}
                          className="flex items-center gap-1 rounded bg-primary-foreground/15 px-2 py-0.5 text-xs"
                          title={`${file.name} (${formatBytes(file.size)})`}
                        >
                          <Paperclip className="h-3 w-3 shrink-0" />
                          <span className="max-w-[150px] truncate">{file.name}</span>
                        </span>
                      ))}
                    </div>
                  )}
                  {message.role === "assistant" ? (
                    <div
                      className="prose prose-sm dark:prose-invert max-w-none"
                      dangerouslySetInnerHTML={{ __html: marked.parse(message.content) as string }}
                    />
                  ) : message.content ? (
                    <p className="whitespace-pre-wrap">{message.content}</p>
                  ) : null}
                </div>
              </div>
            ))}
            {isLoading && messages[messages.length - 1]?.content === "" && (
              <div className="flex justify-start">
                <div className="max-w-[80%] rounded-lg bg-muted px-4 py-2">
                  <div className="flex space-x-1">
                    <span className="animate-bounce">.</span>
                    <span className="animate-bounce" style={{ animationDelay: "0.1s" }}>.</span>
                    <span className="animate-bounce" style={{ animationDelay: "0.2s" }}>.</span>
                  </div>
                </div>
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>
        )}
      </div>

      {/* Input Area */}
      <div className="border-t p-4">
        <div className="mx-auto max-w-3xl">
          {/* Pending attachments (dropped files) */}
          {attachments.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-2">
              {attachments.map((file) => (
                <div
                  key={file.id}
                  className="flex items-center gap-2 rounded-md border bg-muted px-3 py-1.5 text-sm"
                >
                  <Paperclip className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  <span className="max-w-[180px] truncate" title={file.name}>
                    {file.name}
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {formatBytes(file.size)}
                  </span>
                  <button
                    type="button"
                    onClick={() => removeAttachment(file.id)}
                    className="shrink-0 rounded-sm text-muted-foreground transition-colors hover:text-foreground"
                    aria-label={`Remove ${file.name}`}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
          <form
            onSubmit={handleSendMessage}
            className="flex gap-2"
          >
            {/* Hidden file input used by the paperclip button */}
            <label htmlFor="chat-file-input" className="sr-only">
              Attach text or PDF files
            </label>
            <input
              ref={fileInputRef}
              id="chat-file-input"
              name="chat-file-input"
              type="file"
              multiple
              accept={ACCEPT_ATTRIBUTE}
              className="hidden"
              onChange={handleFileInputChange}
            />
            <Button
              type="button"
              variant="outline"
              size="icon"
              onClick={handleAttachClick}
              disabled={isLoading || attachments.length >= MAX_FILES_PER_MESSAGE}
              aria-label="Attach files"
              title="Attach files"
            >
              <Paperclip className="h-4 w-4" />
            </Button>
            <label htmlFor="chat-message-input" className="sr-only">
              Message
            </label>
            <Input
              type="text"
              id="chat-message-input"
              name="chat-message-input"
              placeholder="Type your message..."
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              disabled={isLoading}
              className="flex-1"
            />
            {isLoading ? (
              <Button
                type="button"
                variant="destructive"
                onClick={handleStopGeneration}
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="currentColor"
                >
                  <rect x="6" y="6" width="12" height="12" rx="1" />
                </svg>
              </Button>
            ) : (
              <Button type="submit" disabled={!inputValue.trim() && attachments.length === 0}>
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="m22 2-7 20-4-9-9-4Z" />
                  <path d="M22 2 11 13" />
                </svg>
              </Button>
            )}
          </form>
          <p className="mt-2 text-center text-xs text-muted-foreground">
            Drag and drop text files (up to {formatBytes(MAX_FILE_BYTES)} each) or
            PDFs (large PDFs are split into parts) anywhere to attach them to your
            next message
          </p>
        </div>
      </div>
    </div>
  );
};

export default Index;

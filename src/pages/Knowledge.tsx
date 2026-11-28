import { useCallback, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, FileText, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getLoadedFiles, type LoadedFile } from "@/lib/loaded-files";

const Knowledge = () => {
  // reading the log is synchronous: no loading state is needed
  const [files, setFiles] = useState<LoadedFile[]>(() => getLoadedFiles());

  const reload = useCallback(() => {
    setFiles(getLoadedFiles());
  }, []);

  const formatBytes = (bytes: number): string => {
    if (!Number.isFinite(bytes) || bytes < 0) return "—";
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  const formatLoadedAt = (iso: string): string => {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return "";
    return date.toLocaleString();
  };

  return (
    <div className="flex h-screen flex-col bg-background">
      {/* Header, consistent with the chat page layout */}
      <header className="flex items-center border-b px-4 py-3">
        <Button variant="outline" size="sm" asChild>
          <Link to="/">
            <ArrowLeft aria-hidden="true" />
            Chat
          </Link>
        </Button>
        <h1 className="flex-1 text-center text-xl font-semibold text-foreground">
          Knowledge Base
        </h1>
        <Button
          variant="outline"
          size="sm"
          onClick={reload}
          aria-label="Reload the list of loaded files"
        >
          <RotateCcw aria-hidden="true" />
          Refresh
        </Button>
      </header>

      {/* Content */}
      <main className="flex-1 overflow-y-auto p-4">
        <div className="mx-auto max-w-3xl">
          <p className="mb-4 text-center text-sm text-muted-foreground">
            All the files you have loaded into the chat so far — their content
            is used only in your conversations and never leaves your
            infrastructure.
          </p>

          {files.length === 0 ? (
            <div className="py-16 text-center text-muted-foreground" role="status">
              <FileText className="mx-auto mb-2 h-8 w-8" aria-hidden="true" />
              <p className="text-sm">No files have been loaded yet.</p>
              <p className="mt-1 text-xs">
                Drag and drop a text file or PDF into the chat to load it.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              <p className="text-center text-xs text-muted-foreground">
                {files.length} {files.length === 1 ? "file" : "files"} loaded,
                most recent first
              </p>
              {files.map((file) => {
                const loadedAt = formatLoadedAt(file.loadedAt);
                return (
                  <div
                    key={file.id}
                    className="flex items-center gap-3 rounded-lg border bg-muted px-4 py-3"
                  >
                    <FileText
                      className="h-4 w-4 shrink-0 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <div className="min-w-0 flex-1">
                      <p
                        className="truncate text-sm font-medium text-foreground"
                        title={file.name}
                      >
                        {file.name}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {formatBytes(file.size)}
                        {loadedAt ? ` · loaded ${loadedAt}` : ""}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </main>
    </div>
  );
};

export default Knowledge;

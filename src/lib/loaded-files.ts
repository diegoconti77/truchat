// Log of the files loaded into the chat so far.
//
// When a message with dropped/attached files is sent, only the file
// metadata is remembered here (name, size, load time). The file content
// itself stays in the conversation it was sent with: it is not persisted
// in the browser storage.

export interface LoadedFile {
  id: string;
  name: string;
  size: number;
  // ISO 8601 timestamp of when the file was sent into the chat
  loadedAt: string;
}

const STORAGE_KEY = "truchat:loaded-files";
// bound the stored log so it cannot grow forever
const MAX_ENTRIES = 500;

// unique id that also works outside secure browser contexts
const makeId = (): string =>
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

const isLoadedFile = (value: unknown): value is LoadedFile => {
  if (typeof value !== "object" || value === null) return false;
  const item = value as Record<string, unknown>;
  return (
    typeof item.id === "string" &&
    typeof item.name === "string" &&
    typeof item.size === "number" &&
    typeof item.loadedAt === "string"
  );
};

// Read the stored log, ignoring corrupted entries.
export const getLoadedFiles = (): LoadedFile[] => {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isLoadedFile);
  } catch {
    return [];
  }
};

// Record the files attached to a message that is being sent, newest
// first. Never throws: loading files into the chat must not fail
// because the log could not be updated.
export const recordLoadedFiles = (files: { name: string; size: number }[]): void => {
  if (files.length === 0) return;
  const loadedAt = new Date().toISOString();
  const entries: LoadedFile[] = files.map((file) => ({
    id: makeId(),
    name: file.name,
    size: file.size,
    loadedAt,
  }));
  try {
    // newest first, capped to MAX_ENTRIES
    const next = [...entries, ...getLoadedFiles()].slice(0, MAX_ENTRIES);
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // storage unavailable or full: skip the log update
  }
};

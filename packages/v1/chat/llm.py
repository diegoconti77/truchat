from openai import OpenAI
import os, socket, time, json, pathlib

# load the instruction file
# the file format is:
def loader(file):
    abs_path = os.path.abspath(__file__)
    current_dir = os.path.dirname(abs_path)
    path =  pathlib.Path(os.path.join(current_dir, file))
    text = path.read_text()
    lines = text.split("\n")
    res = []
    for line in lines:
        try:
            line = line.strip()
            if not line.startswith("{"):
                continue
            res.append(json.loads(line))
        except:
            print("error parsing line:", line)
    print(f"loaded #{len(res)} instructions from {file}")
    return res


# --- drag and drop file attachments ---

# at most this many dropped files are used per message, and at most
# this many characters of each file are passed to the model.
# The frontend splits large PDFs into parts of at most this size
# (PDF_PART_CHAR_LIMIT in src/lib/pdf-parts.ts): keep the two in sync.
MAX_FILES_PER_MESSAGE = 5
MAX_FILE_CHARS = 200000


def normalize_files(files):
    """Validate the list of dropped files coming from the chat UI.

    Accepts a list of {"name": ..., "content": ...} dicts, or the same
    structure encoded as a JSON string. Returns a clean list of
    {"name": str, "content": str} dicts, capped to MAX_FILES_PER_MESSAGE.
    """
    if isinstance(files, str):
        try:
            files = json.loads(files)
        except Exception:
            return []
    if not isinstance(files, list):
        return []
    result = []
    for item in files:
        if not isinstance(item, dict):
            continue
        name = item.get("name")
        content = item.get("content")
        if not name and not content:
            # entry without name or content: nothing usable to attach
            continue
        result.append({
            "name": str(name) if name else "file",
            "content": str(content) if content else "",
        })
    return result[:MAX_FILES_PER_MESSAGE]


def file_context(files):
    """Describe the dropped files as a markdown block usable by the model."""
    if not files:
        return ""
    blocks = []
    for f in files:
        name = f["name"]
        content = f["content"]
        if len(content) > MAX_FILE_CHARS:
            content = content[:MAX_FILE_CHARS] + "\n... [file truncated]"
        blocks.append(f"### File `{name}`\n\n```\n{content}\n```")
    header = (
        f"The user attached {len(files)} file(s) to this message, "
        "uploaded by drag and drop. Use their content as context to answer."
    )
    return f"{header}\n\n" + "\n\n".join(blocks)


def with_files(content, files):
    """Combine a chat message with the content of its dropped files."""
    context = file_context(files)
    if not context:
        return content
    question = (content or "").strip()
    if question:
        return f"{context}\n\n---\n\n{question}"
    # message with only dropped files and no typed text
    return f"{context}\n\nPlease review the attached file(s)."


class LLM:
    def __init__(self, args):
        # params
        self.base_url  = args.get("AI_BASE_URL", os.getenv("AI_BASE_URL", "missing AI_BASE_URL"))
        self.api_key = args.get("AI_API_KEY", os.getenv("AI_API_KEY", "missing AI_API_KEY"))
        self.model = args.get("AI_CHAT_MODEL", os.getenv("AI_CHAT_MODEL", "missing AI_CHAT_MODEL"))
        self.rate = 0.01
        # urls
        self.ai = OpenAI(base_url=self.base_url, api_key=self.api_key)

        self.instruct = loader("doc.jsonl")
        print(self.model)
        print(self.instruct)

        # copy (never alias) the instructions: messages grows per request
        self.messages = list(self.instruct)
        self.context = []
        if "messages" in args:
            # user messages may carry dropped files: embed their content so
            # the model can use it across the whole conversation
            for msg in args.get("messages", []) or []:
                if isinstance(msg, dict) and msg.get("files"):
                    self.context.append({
                        "role": msg.get("role") or "user",
                        "content": with_files(
                            str(msg.get("content") or ""),
                            normalize_files(msg.get("files")),
                        ),
                    })
                else:
                    self.context.append(msg)
            self.messages += self.context

    def welcome(self, args):
        # home page: welcome page describing this system, designed for
        # small law firms that cannot use external cloud providers
        text = (
            "# ⚖️ Welcome to your firm's private AI\n\n"
            "This system is a private AI assistant designed for "
            "**small law firms that cannot use external cloud providers**.\n\n"
            "## Why this system exists\n\n"
            "A small law practice handles privileged material every day: client files, "
            "case strategies, contracts, and correspondence protected by professional "
            "secrecy, attorney-client privilege, and data-protection rules such as the "
            "GDPR. Client mandates, bar rules, or professional duty often make it "
            "impossible to entrust that material to an external cloud provider.\n\n"
            "That is the gap this system fills: a complete, self-hosted AI assistant "
            "that runs entirely on the firm's own infrastructure.\n\n"
            "## How your data stays private\n\n"
            "- **No external cloud providers** — nothing is sent to third-party services\n"
            "- **Private AI endpoint** — the language model is served from the firm's own endpoint\n"
            "- **Everything stays in-house** — conversations and documents never leave your systems\n"
            "- **On-premises knowledge (RAG)** — the indexed material lives only on your infrastructure\n\n"
            "## What you can do here\n\n"
            "- Ask legal questions and discuss your cases in complete confidentiality\n"
            "- Draft, summarize, and revise documents, letters, and contracts\n"
            "- **Attach files by drag and drop** — drop a text file (up to 2 MB) "
            "or a PDF (large PDFs are split into parts automatically) anywhere "
            "in the chat and ask questions about its content\n"
            "- Press **RAG** (top-left) to list the knowledge sources available to the assistant\n"
            "- Press **Reset** (top-left) to clear the conversation and come back to this page\n\n"
            "## This deployment\n\n"
            "| Setting | Value |\n"
            "| --- | --- |\n"
            "| Built for | Small law firms |\n"
            "| Deployment | On-premises, private infrastructure |\n"
            f"| AI host | {self.base_url} |\n"
            f"| Model | {self.model} |\n"
            f"| Indexed RAG instructions | {len(self.instruct)} |\n\n"
            "Everything you write below stays on this system. "
            "Ask your first question whenever you are ready.\n"
        )
        # the welcome page is static: stream it line by line so it loads fast
        return self.stream(args, text.splitlines(keepends=True))

    def message(self, role, content):
        self.messages.append({"role": role, "content":content})

    def stream(self, args, lines):
        out = ""
        sock = None
        host = args.get("STREAM_HOST", "")
        port = int(args.get("STREAM_PORT") or "0")
        if host and port:
            sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
            sock.connect((host,port))
        try:
            for line in lines:
                if sock is not None:
                    #print(line + ":" + line.encode().hex())
                    sock.sendall(json.dumps(line).encode("utf-8"))
                    time.sleep(self.rate)
                out += line
        except Exception as e:
            print(e)
            print("interrupted")
            # surface the failure to the client and the caller instead of
            # returning a silent empty output
            message = f"\n[stream error: {e}]"
            out += message
            if sock is not None:
                try:
                    sock.sendall(json.dumps(message).encode("utf-8"))
                except Exception:
                    pass
        if sock is not None:
            sock.close()
        return out

    def _ask(self, inp):
        self.messages.append({"role": "user", "content": inp})
        print(f"context: {len(self.context)}\ninstruct: {len(self.instruct)}\nnmessages: {len(self.messages)}")
        stream = self.ai.chat.completions.create(
            model=self.model,
            messages=self.messages,
            stream=True
        )
        for chunk in stream:
            # ogni chunk è un oggetto tipo Event
            if chunk.choices and chunk.choices[0].delta and chunk.choices[0].delta.content:
                content = chunk.choices[0].delta.content
                yield content

    def ask(self, args, inp, files=None):
        # embed the content of the dropped files in the user message
        st = self._ask(with_files(inp, normalize_files(files)))
        return self.stream(args, self._guarded(st))

    def _guarded(self, gen):
        """Yield the AI stream; on failure yield an actionable message
        naming the configured endpoint and model instead of failing silently."""
        try:
            for item in gen:
                yield item
        except Exception as e:
            print(e)
            yield (
                f"\n[AI request failed: {e}\n"
                f"Endpoint: {self.base_url} — model: {self.model}\n"
                "Check AI_BASE_URL / AI_CHAT_MODEL in the Trustant configuration.]\n"
            )

    def _text(self, lines):
        for line in lines.splitlines():
            for word in line.split(" "):
                yield word+" "
            yield "\n"

    def text(self, args, lines):
        return self.stream(args, self._text(lines))

    def _rag(self, args):
        for msg in self.instruct:
            yield f"- *{msg['role'].capitalize()}*: {msg['content']}\n"

    def rag(self, args):
        return self.stream(args, self._rag(args))

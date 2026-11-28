import json
import traceback

import llm

# request metadata keys that are not application data
IGNORED_KEYS = {"body", "__ow_method", "__ow_headers", "__ow_path"}


def dump(args):
   print("OpenWhisk context variables:")
   for key in args.keys():
      if key.startswith("__"):
          print(f"{key}: {args[key]}")


def request_data(args):
  """Merge the JSON request body with the top-level action arguments.

  Web actions can receive the payload fields merged at the top level
  or nested in args["body"] (as a dict or as a JSON string). Merge
  both shapes and let top-level fields win, so that input, messages
  and dropped files are visible no matter how the request arrived.
  """
  data = dict(args) if isinstance(args, dict) else {}
  body = data.get("body")
  if isinstance(body, str):
      try:
          body = json.loads(body)
      except Exception:
          body = {}
  merged = dict(body) if isinstance(body, dict) else {}
  merged.update({k: v for k, v in data.items() if k not in IGNORED_KEYS})
  return merged


def chat(args):
  data = request_data(args)

  inp = data.get("input")
  if inp is None:
      inp = ""
  if not isinstance(inp, str):
      inp = str(inp)

  # files dropped in the chat UI: [{"name": ..., "content": ...}, ...]
  files = llm.normalize_files(data.get("files"))

  try:
    ai = llm.LLM(data)

    if inp == "" and not files:
      out = ai.welcome(data)
    elif inp == "@":
      out = ai.rag(data)
    else:
      out = ai.ask(data, inp, files)

  except Exception as e:
    traceback.print_exc()
    out = f"Error: {str(e)}\n"

  return { "output": out, "streaming": True}

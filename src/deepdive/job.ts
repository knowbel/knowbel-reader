import { guidedReply } from "./guided.ts";
import { splitSuggestions } from "./suggestions.ts";
import type { DivePanel } from "./types.ts";

export async function requestDiveReply(
  panel: DivePanel,
  request: () => Promise<string>,
  { signal, suggestions }: { signal: AbortSignal; suggestions: boolean },
): Promise<ReturnType<typeof guidedReply>> {
  const consume = async () => {
    signal.throwIfAborted();
    const text = await request();
    signal.throwIfAborted();
    if (panel.guided) return guidedReply(panel, text);
    const reply = splitSuggestions(text);
    return suggestions ? reply : { body: reply.body, suggestions: [] };
  };
  let reply = await consume();
  // A response containing only a separator or suggested follow-ups is also empty.
  if (!reply.body.trim() && panel.guided === "question") reply = await consume();
  if (!reply.body.trim()) throw new Error("The model returned an empty answer. Please retry.");
  return reply;
}

// Stop waiting for preparation immediately, even if PDF indexing itself
// cannot be cancelled. Late preparation results have no effect on the job.
export async function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) throw new DOMException("Stopped", "AbortError");
  let abort: (() => void) | undefined;
  const stopped = new Promise<never>((_, reject) => {
    abort = () => reject(new DOMException("Stopped", "AbortError"));
    signal.addEventListener("abort", abort, { once: true });
  });
  try {
    return await Promise.race([work, stopped]);
  } finally {
    if (abort) signal.removeEventListener("abort", abort);
  }
}

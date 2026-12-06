import { citedSources } from "../grounding/citations.ts";
import { codeFenceRanges } from "../markdown/codeFences.ts";
import type { SourceRef } from "../grounding/types.ts";
import type { DiveTurn } from "./types.ts";

// Suggested next steps after a dive answer (the suggestions experiment):
// the model ends its answer with a <next> block (see prompts.ts), read out
// here and shown as pills instead of text. "ask" continues in the same
// dive; "dive" opens a nested dive on a concept, anchored to the passage
// that states it; "diagram" asks for a diagram of the answer.

export interface DiveSuggestion {
  kind: "ask" | "dive" | "diagram";
  text: string;
  sourceLabel?: string; // "S3": where the document states or defines it
  fromContext?: boolean; // found in the dive's own sources, not proposed by the model
}

const MAX_SUGGESTIONS = 5;
const MAX_SHOWN = 3;
const MAX_FROM_CONTEXT = 2;

const LINE = /^\s*[-*•]?\s*(ask|dive|diagram)\s*:\s*(.+?)\s*$/i;
const CITATION = /\s*\[\s*(?:inferred\s*:?\s*)?(S\d+)(?:\s*,\s*S\d+)*\s*\]\s*$/i;
const INLINE_MATH = /\$([^$\n]+)\$/g;
const OPEN_NEXT = /\\?<next\\?>/gi;
const CLOSE_NEXT = /\\?<\/next\\?>/i;

function suggestionStart(text: string, pattern: RegExp) {
  const tags = [...text.matchAll(pattern)];
  if (!tags.length) return;
  const fences = codeFenceRanges(text);
  return tags.find((tag) => !fences.some(({ start, end }) => tag.index >= start && tag.index < end));
}

// The answer without its <next> block, and the suggestions in it. A block
// without its closing tag (cut off at the token limit) still counts.
export function splitSuggestions(text: string): { body: string; suggestions: DiveSuggestion[] } {
  const open = suggestionStart(text, OPEN_NEXT);
  if (!open) return { body: text, suggestions: [] };
  const rest = text.slice(open.index + open[0].length);
  const close = CLOSE_NEXT.exec(rest);
  const block = close ? rest.slice(0, close.index) : rest;
  const after = close ? rest.slice(close.index + close[0].length) : "";
  const suggestions: DiveSuggestion[] = [];
  for (const line of block.split("\n")) {
    const match = LINE.exec(line);
    if (!match) continue;
    let value = match[2].replace(/\[\s*general\s*\]\s*$/i, "").trim();
    const cited = CITATION.exec(value);
    if (cited) value = value.slice(0, cited.index).trim();
    value = value.replace(/^["“]|["”]$/g, "").trim();
    if (!value) continue;
    suggestions.push({
      kind: match[1].toLowerCase() as DiveSuggestion["kind"],
      text: value,
      ...(cited ? { sourceLabel: cited[1].toUpperCase() } : {}),
    });
  }
  return { body: `${text.slice(0, open.index)}${after}`.trimEnd(), suggestions: suggestions.slice(0, MAX_SUGGESTIONS) };
}

// An answer's <next> block isn't shown; while the answer streams in,
// neither is the start of its tag.
export function hideSuggestionBlock(text: string, streaming = true): string {
  const open = suggestionStart(text, OPEN_NEXT);
  if (open) return text.slice(0, open.index);
  if (!streaming) return text;
  const partial = suggestionStart(text, /\\?<(?:n(?:e(?:x(?:t\\?)?)?)?)?$/gi);
  return partial ? text.slice(0, partial.index) : text;
}

// A linked source's name as a dive topic: "Eq. (3.2)", or the term or
// symbol in "definition of …".
function topicOf(source: SourceRef): string | null {
  if (!source.is || source.is.endsWith("(cont.)")) return null;
  const defined = /^definition of "?(.+?)"?$/.exec(source.is);
  return defined ? defined[1] : source.is;
}

// The model's suggestions, then up to two dive topics found in the dive's
// own sources (what the selection names) that it didn't already suggest.
export function mergeSuggestions(fromModel: DiveSuggestion[], sources: SourceRef[] | undefined): DiveSuggestion[] {
  const seen = new Set<string>();
  const valid = fromModel.filter((suggestion) => {
    const key = suggestion.text.trim().toLowerCase();
    // LaTeX commands can make a short visible question long in storage.
    if (!key || seen.has(key) || suggestion.text.length > 260) return false;
    const visible = suggestion.text.replace(INLINE_MATH, (_match, tex: string) => tex.replace(/\\[a-z]+/gi, "x").replace(/[{}]/g, ""));
    if (visible.length > 100) return false;
    if (suggestion.sourceLabel && !sources?.some((source) => source.label === suggestion.sourceLabel)) return false;
    seen.add(key);
    return true;
  });
  const extra: DiveSuggestion[] = [];
  for (const source of sources ?? []) {
    if (extra.length >= MAX_FROM_CONTEXT) break;
    if (source.via !== "xref" && source.via !== "symbol" && source.via !== "term") continue;
    const topic = topicOf(source);
    if (!topic || seen.has(topic.toLowerCase())) continue;
    seen.add(topic.toLowerCase());
    extra.push({ kind: "dive", text: topic, sourceLabel: source.label, fromContext: true });
  }
  return [...valid, ...extra].slice(0, MAX_SHOWN);
}

// The panel a suggested dive would open, for resolving its sources ahead
// of the click (App's prefetch): its topic, hung from the answer that
// suggested it, inheriting the passage the suggestion cited and whatever
// that answer cited.
export function suggestedDiveSources(turn: DiveTurn, sourceLabel: string | undefined): SourceRef[] | undefined {
  const sources = turn.sources ?? [];
  const suggested = sourceLabel ? sources.filter((source) => source.label === sourceLabel) : [];
  const cited = citedSources(turn.content, sources).filter((source) => !suggested.includes(source));
  const inherited = [...suggested, ...cited];
  return inherited.length ? inherited : undefined;
}

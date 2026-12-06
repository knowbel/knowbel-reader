// Offsets for standalone Markdown code fences, including a block still streaming.
export function codeFenceRanges(markdown: string): { start: number; end: number }[] {
  const ranges: { start: number; end: number }[] = [];
  let open: { start: number; fence: string } | undefined;
  for (const match of markdown.matchAll(/^ {0,3}(`{3,}|~{3,})([^\r\n]*)/gm)) {
    const [, fence, rest] = match;
    if (!open) {
      if (fence[0] !== "`" || !rest.includes("`")) open = { start: match.index, fence };
    } else if (fence[0] === open.fence[0] && fence.length >= open.fence.length && !rest.trim()) {
      ranges.push({ start: open.start, end: match.index + match[0].length });
      open = undefined;
    }
  }
  if (open) ranges.push({ start: open.start, end: markdown.length });
  return ranges;
}

import { useMemo, useRef, useSyncExternalStore, type MutableRefObject, type RefObject } from "react";
import DeepDiveView, { type SourceAttachmentTarget } from "../deepdive/DeepDiveView";
import type { DivePanelPaneProps, SendOptions } from "../deepdive/DivePanelPane";
import { newThread, type AskContext } from "../ask/job";
import { useAskThreads, type AskStore } from "../ask/store";
import type { AskThread } from "../ask/types";
import type { DocumentEngine } from "./engine";
import type { NotebookStore } from "../notebook/store";
import { useDiveMarks } from "../notebook/store";
import type { DiveHighlight, DiveHighlightPlacement, DiveTurnRequest } from "../deepdive/types";
import type { ResolvedRef } from "../grounding/CitationChip";
import { addAttachment, makeAttachment, type Attachment } from "../grounding/attachments";
import { saveNotebookExcerpt } from "../notebook/capture";
import { streamDiveReply } from "../deepdive/api";
import { buildTreeSummaryRequest, treeAnswerCount, treeRevision } from "../deepdive/summary";
import { openingMessage } from "../deepdive/prompts";
import { createGuidedQuestion, type GuidedQuestionRequest } from "../deepdive/guided";
import { nativeDivePanels, nativeSummaryStore, sendNativeDive } from "./nativeDives";

export default function NativeDiveView({ store, engine, notebook, getContext, controllers, focusId, turnRequest, onFocus, onReturn, rootSlotRef, onJumpToSource, onJob, highlightFocusId, sourceAttachmentTarget, onSelectSourceText }: {
  store: AskStore; engine: DocumentEngine; notebook: NotebookStore; getContext: () => AskContext; controllers: Map<string, AbortController>;
  focusId: string; onFocus: (id: string | null) => void; onReturn: DivePanelPaneProps["onReturnToPassage"]; rootSlotRef: RefObject<HTMLDivElement>;
  turnRequest?: DiveTurnRequest;
  sourceAttachmentTarget: MutableRefObject<SourceAttachmentTarget | null>;
  onSelectSourceText: () => void;
  onJumpToSource: (ref: ResolvedRef) => void; onJob: (job: Promise<void>) => void; highlightFocusId: string | null;
}) {
  const threads = useAskThreads(store);
  const { panels, jobs } = useMemo(() => nativeDivePanels(threads, engine), [threads, engine]);
  const highlights = useDiveMarks(notebook);
  useSyncExternalStore(notebook.drafts!.subscribe, notebook.drafts!.getRevision);
  const summaryState = useMemo(() => nativeSummaryStore(store), [store]);
  const summaryJobs = useSyncExternalStore(summaryState.subscribe, summaryState.getSnapshot);
  const setSummaryJobs = summaryState.set;
  const scrollPositions = useRef(new Map<string, number>());
  const attachments = notebook.drafts!.attachmentMap("dive:");
  const setAttachments = (id: string, values: Attachment[]) => notebook.drafts!.setAttachments(`dive:${id}`, values);
  const send = async (id: string, question: string, _onChunk?: (chunk: string) => void, options: SendOptions = {}) => {
    const attached = options.attachments ?? attachments[id] ?? [];
    if (!options.attachments) setAttachments(id, []);
    const work = sendNativeDive(store, id, question, getContext(), controllers, { ...options, attachments: attached }, _onChunk);
    onJob(work); await work;
  };
  const createQuestion = (request: GuidedQuestionRequest) => {
    const parent = panels.find((panel) => panel.id === request.parentId);
    if (!parent) return;
    const draft = createGuidedQuestion(parent, request, (unit) => engine.labelForUnit(unit));
    store.add({
      ...newThread(request.question), id: draft.id, mode: "dive", guided: draft.guided, parentThreadId: parent.id,
      anchor: store.get(parent.id)?.anchor, selection: draft.selection, contextText: draft.contextText, inheritedSources: draft.inheritedSources,
    });
    void send(draft.id, request.question, undefined, { attachments: request.attachments, diagram: request.diagram });
    return draft.id;
  };
  const nested = (parentId: string, selection: string, contextText: string, placement: DiveHighlightPlacement = {}) => {
    const parent = store.get(parentId);
    const existing = threads.find((thread) => thread.parentThreadId === parentId && thread.selection === selection && thread.placement?.turnIndex === placement.turnIndex && thread.placement?.occurrence === placement.occurrence);
    if (existing) { onFocus(existing.id); return existing.id; }
    const child: AskThread = { ...newThread(selection), mode: "dive", parentThreadId: parentId, selection, contextText, anchor: parent?.anchor, placement, inheritedSources: parent?.turns[placement.turnIndex ?? -1]?.sources };
    store.add(child); onFocus(child.id);
    const attachment = makeAttachment("answer", `${selection}\n\nEarlier explanation:\n${contextText.slice(0, 10000)}`);
    void send(child.id, openingMessage(selection), undefined, { attachments: attachment ? [attachment] : [] });
    return child.id;
  };
  const summarize = async (rootId: string) => {
    const key = `summary:${rootId}`;
    if (controllers.has(key)) return;
    const controller = new AbortController(); controllers.set(key, controller);
    const request = buildTreeSummaryRequest({ fileName: engine.document.title, panels, rootId, pageLabel: (unit) => engine.labelForUnit(unit) });
    setSummaryJobs((jobs) => ({ ...jobs, [rootId]: { phase: "streaming", text: "", sources: request.sources } }));
    const work = (async () => {
      let text = "";
      try {
        const context = getContext();
        const signal = context.signal ? AbortSignal.any([context.signal, controller.signal]) : controller.signal;
        const content = await streamDiveReply({ system: request.system, messages: [{ role: "user", content: request.prompt }], signal,
          onText: (chunk) => { text += chunk; setSummaryJobs((jobs) => ({ ...jobs, [rootId]: { phase: "streaming", text, sources: request.sources } })); } });
        signal.throwIfAborted();
        if (!content.trim()) throw new Error("The model returned an empty summary. Try again.");
        store.update(rootId, (thread) => ({ ...thread, summary: { content, sources: request.sources, at: new Date().toISOString(), turnCount: treeAnswerCount(panels, rootId), revision: treeRevision(panels, rootId) } }));
        setSummaryJobs((jobs) => { const next = { ...jobs }; delete next[rootId]; return next; });
      } catch (error) { setSummaryJobs((jobs) => ({ ...jobs, [rootId]: { phase: controller.signal.aborted ? "cancelled" : "error", text, sources: request.sources, error: controller.signal.aborted ? "Summary stopped." : String(error) } })); }
      finally { controllers.delete(key); }
    })(); onJob(work); await work;
  };
  return <DeepDiveView panels={panels} jobs={jobs} summaryJobs={summaryJobs} onCancel={(id) => controllers.get(id)?.abort()}
    onCancelSummary={(id) => controllers.get(`summary:${id}`)?.abort()} onReturnToPassage={onReturn} scrollPositions={scrollPositions.current}
    diveHighlights={highlights} scrolledToDiveHighlightId={highlightFocusId} focusId={focusId} turnRequest={turnRequest} rootLabel={engine.document.title} onFocusChange={onFocus}
    rootSlotRef={rootSlotRef} onSendMessage={send} onCreateGuidedQuestion={createQuestion} sourceAttachmentTarget={sourceAttachmentTarget} onSelectSourceText={onSelectSourceText}
    onNestedDive={({ parentId, selection, contextText, ...placement }) => { nested(parentId, selection, contextText, placement); }}
    onSuggestedDive={({ parentId, turnIndex, suggestion }) => { const turn = store.get(parentId)?.turns[turnIndex]; nested(parentId, suggestion.text, turn?.content ?? "", { turnIndex }); }}
    onSummarizeTree={summarize} pageLabel={(unit) => engine.labelForUnit(unit)} onJumpToSource={onJumpToSource} attachments={attachments}
    onAddToQuestion={(id, kind, text) => { const attachment = makeAttachment(kind, text); if (attachment) setAttachments(id, addAttachment(attachments[id] ?? [], attachment)); }}
    onRemoveAttachment={(id, attachmentId) => setAttachments(id, (attachments[id] ?? []).filter((attachment) => attachment.id !== attachmentId))} onClearAttachments={(id) => setAttachments(id, [])}
    onAddHighlight={(panelId, text, comment, style) => notebook.captureDive({ panelId, text, comment, ...style })}
    onEditHighlight={(id, edit) => notebook.setDiveHighlights((highlights) => highlights.map((highlight) => highlight.id === id ? { ...highlight, ...edit } : highlight))}
    onDeleteHighlight={(id) => notebook.setDiveHighlights((highlights) => highlights.filter((highlight) => highlight.id !== id))}
    onDiveFromHighlight={(highlight: DiveHighlight, contextText) => {
      if (highlight.divePanelId) { onFocus(highlight.divePanelId); return; }
      const id = nested(highlight.panelId, highlight.text, contextText, highlight);
      notebook.setDiveHighlights((highlights) => highlights.map((item) => item.id === highlight.id ? { ...item, divePanelId: id } : item));
    }} onPin={(text, context) => void saveNotebookExcerpt(notebook, text, { context })} />;
}

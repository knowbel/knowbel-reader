import { useCallback, useId, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { ArrowLeft, BookOpen, ChevronRight, Ellipsis, FileText, PanelRightOpen, Paperclip } from "lucide-react";
import MathRun from "../document/MathRun";
import AnswerMarkdown from "../grounding/AnswerMarkdown";
import AttachmentChips from "../grounding/AttachmentChips";
import QuestionComposer from "../grounding/QuestionComposer";
import { addAttachment, makeAttachment } from "../grounding/attachments";
import { saveNotebookExcerpt } from "../notebook/capture";
import { useNotebook } from "../notebook/context";
import { useReaderDraft } from "../notebook/drafts";
import type { DeepDiveViewProps } from "./DeepDiveView";
import DivePanelPane, { InlineDiveAnswer, type DivePanelPaneProps } from "./DivePanelPane";
import InlineDiveMath from "./InlineDiveMath";
import TreeSummaryPanel from "./TreeSummaryPanel";
import { splitDiagram } from "./diagram";
import { DISCOVER_QUESTIONS, guideDiscovery, guidedShortAnswer, isQuestionAnswer, questionAnswer, readGuideOrientation, SIMPLIFY_ANSWER, type GuidedQuestionRequest } from "./guided";
import { treeAnswerCount } from "./summary";
import { childrenOf, panelById } from "./tree";
import type { DiveHighlight, DiveHighlightPlacement, DivePanel, DiveTurnRequest } from "./types";
import "./guidedDive.css";

type GuidedViewProps = DeepDiveViewProps & {
  guide: DivePanel;
  paneProps: (id: string) => DivePanelPaneProps;
  diagrams: boolean;
  treeSummary: boolean;
};
type CreateQuestion = GuidedViewProps["onCreateGuidedQuestion"];
type OpenQuestion = (id: string, opener?: HTMLButtonElement) => void;
type QuestionListView = "overview" | "thread";
type SelectSource = (panelId: string, trigger: HTMLButtonElement) => void;
type ContextSelection = { panelId: string; focusId: string; trigger: HTMLButtonElement };

export default function GuidedDiveView({
  guide, focusId, turnRequest, panels, paneProps, scrollPositions, rootSlotRef, onFocusChange,
  onCreateGuidedQuestion, onJumpToSource, onReturnToPassage, sourceAttachmentTarget, onSelectSourceText, diagrams,
  treeSummary, summaryJobs, onSummarizeTree, onCancelSummary, pageLabel,
}: GuidedViewProps) {
  const focused = focusId === guide.id ? null : panelById(panels, focusId);
  const focusedId = focused?.id;
  const [sourceVisible, setSourceVisible] = useState(false);
  const [summaryOpenFor, setSummaryOpenFor] = useState<string | null>(null);
  const [contextSelection, setContextSelection] = useState<ContextSelection | null>(null);
  const [inlineComposer, setInlineComposer] = useState<{ id: string; focusId: string; view: QuestionListView } | null>(null);
  const [originalAnswers, setOriginalAnswers] = useState<Record<string, boolean>>({});
  const selectOriginal = useCallback((id: string, original: boolean) => {
    setOriginalAnswers((answers) => Boolean(answers[id]) === original ? answers : { ...answers, [id]: original });
  }, []);
  const overviewRef = useRef<HTMLElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const sourceToggle = useRef<HTMLButtonElement>(null);
  const summaryToggle = useRef<HTMLButtonElement>(null);
  const contextHint = useRef<HTMLParagraphElement>(null);
  const openerRef = useRef<HTMLButtonElement | null>(null);
  const overviewKey = "questions:" + guide.id;
  const overview = paneProps(guide.id);
  const pickingContext = contextSelection?.focusId === focusId ? contextSelection : null;
  const activeInline = inlineComposer?.focusId === focusId ? inlineComposer : null;
  const attachmentPanelId = pickingContext?.panelId ?? activeInline?.id;
  const clearInlineComposer = useCallback((id: string) => {
    if (activeInline?.id === id) setInlineComposer((current) => current === activeInline ? null : current);
  }, [activeInline]);
  const summaryJob = summaryJobs[guide.id];
  const canSummarize = treeSummary && (guide.summary || summaryJob || treeAnswerCount(panels, guide.id) > 0);
  const summaryOpen = summaryOpenFor === guide.id;
  const closeSummary = () => {
    setSummaryOpenFor(null);
    summaryToggle.current?.focus({ preventScroll: true });
  };
  const finishSourceSelection = useCallback((selection: ContextSelection) => {
    setContextSelection(null);
    setSourceVisible(false);
    requestAnimationFrame(() => selection.trigger.focus({ preventScroll: true }));
  }, []);

  useLayoutEffect(() => {
    if (!attachmentPanelId) return;
    const target = { panelId: attachmentPanelId, onAttached: pickingContext ? () => {
      if (sourceAttachmentTarget.current === target) finishSourceSelection(pickingContext);
    } : undefined };
    sourceAttachmentTarget.current = target;
    return () => { if (sourceAttachmentTarget.current === target) sourceAttachmentTarget.current = null; };
  }, [pickingContext, attachmentPanelId, sourceAttachmentTarget, finishSourceSelection]);

  useLayoutEffect(() => {
    if (pickingContext) contextHint.current?.focus({ preventScroll: true });
  }, [pickingContext]);

  const selectSource: SelectSource = (panelId, trigger) => {
    onSelectSourceText();
    setContextSelection({ panelId, focusId, trigger });
  };
  const revealSource = (navigate: () => void) => {
    setSourceVisible(true);
    requestAnimationFrame(() => {
      sourceToggle.current?.focus({ preventScroll: true });
      navigate();
    });
  };
  const jump: GuidedViewProps["onJumpToSource"] = (source) => revealSource(() => onJumpToSource(source));
  const showOriginal = guide.anchorHighlightId || guide.pageNumber !== undefined
    ? () => revealSource(() => onReturnToPassage(guide.id, { keepQuestionOpen: true }))
    : undefined;

  useLayoutEffect(() => {
    if (focusedId) headingRef.current?.focus({ preventScroll: true });
    else if (overviewRef.current) {
      overviewRef.current.scrollTop = scrollPositions.get(overviewKey) ?? 0;
      openerRef.current?.focus({ preventScroll: true });
      openerRef.current = null;
    }
  }, [focusedId, overviewKey, scrollPositions]);

  const open = (id: string, opener?: HTMLButtonElement) => {
    if (opener && overviewRef.current?.contains(opener)) {
      openerRef.current = opener;
      scrollPositions.set(overviewKey, overviewRef.current.scrollTop);
    }
    setInlineComposer(null);
    setContextSelection(null);
    setSourceVisible(false);
    onFocusChange(id);
  };
  const questionList = (view: QuestionListView): GuidedQuestionListProps => ({
    paneProps, originalAnswers, open, onCreate: onCreateGuidedQuestion, onJump: jump, selectSource,
    inlineComposerId: activeInline?.view === view ? activeInline.id : null,
    setInlineComposerId: (id) => setInlineComposer(id ? { id, focusId, view } : null),
    clearInlineComposer,
  });

  return (
    <div className="deep-dive-view guided-dive">
      <nav className="guided-navigation" aria-label="Deep Dive">
        <button type="button" className="guided-action guided-back" aria-label="Back to reading" title="Back to reading" onClick={() => onFocusChange(null)}>
          <ArrowLeft size={15} aria-hidden /><span>Back to reading</span>
        </button>
        <span className="guided-navigation-title">Deep Dive</span>
        <div className="guided-navigation-actions">
          {canSummarize ? (
            <button type="button" ref={summaryToggle} className="guided-action guided-summary-toggle"
              aria-expanded={summaryOpen} aria-haspopup="dialog"
              onClick={() => setSummaryOpenFor(summaryOpen ? null : guide.id)}>
              <FileText size={15} aria-hidden /> {guide.summary ? "View dive summary" : "Summarize dive"}
            </button>
          ) : null}
          <button type="button" ref={sourceToggle} className={"guided-action guided-source-toggle" + (pickingContext ? " guided-context-done" : "")} aria-pressed={pickingContext ? undefined : sourceVisible} onClick={() => {
            setSummaryOpenFor(null);
            if (pickingContext) finishSourceSelection(pickingContext);
            else if (!sourceVisible && focused && showOriginal) showOriginal();
            else setSourceVisible(!sourceVisible);
          }}>
            {pickingContext ? "Done selecting" : sourceVisible ? (focused ? "Back to thread" : "Back to questions") : focused && showOriginal ? "Original passage" : "Source"}
          </button>
        </div>
      </nav>
      <div className={"guided-layout" + (focused ? " has-thread" : "") + (sourceVisible || pickingContext ? " showing-source" : "")}>
        <div className="guided-document">
          {pickingContext ? <p className="guided-context-hint" ref={contextHint} tabIndex={-1}>Select text in the document, then choose <strong>Add context</strong> in the selection toolbar.</p> : null}
          <div className="pdf-pane-slot" ref={rootSlotRef} />
        </div>
        <section className="guided-overview" aria-label="Questions about the selection" ref={overviewRef} onScroll={(event) => {
          if (event.currentTarget.clientHeight) scrollPositions.set(overviewKey, event.currentTarget.scrollTop);
        }}>
          <GuidedOverview key={guide.id} {...overview} onJumpToSource={jump} onShowOriginal={showOriginal} questionList={questionList("overview")} />
        </section>
        {focused ? (
          <section className="guided-thread" aria-label="Question thread">
            <nav className="guided-thread-nav" aria-label="Question thread">
              <button type="button" className="guided-action" onClick={() => open(guide.id)}>
                <ArrowLeft size={14} aria-hidden /> All questions
              </button>
              {focused.parentId && focused.parentId !== guide.id ? (
                <button type="button" className="guided-action" onClick={() => open(focused.parentId!)}>Parent question</button>
              ) : null}
              {showOriginal ? <button type="button" className="guided-action guided-thread-original" onClick={showOriginal}>
                <BookOpen size={14} aria-hidden /> Original passage
              </button> : null}
            </nav>
            <h2 ref={headingRef} tabIndex={-1}><InlineDiveMath text={focused.selection || focused.label} /></h2>
            <GuidedThread key={focused.id} {...paneProps(focused.id)} questionList={questionList("thread")}
              showOriginal={Boolean(originalAnswers[focused.id])} selectOriginal={selectOriginal}
              onComposeInThread={() => setInlineComposer(null)}
              onJumpToSource={jump} diagrams={diagrams} turnRequest={turnRequest?.panelId === focused.id ? turnRequest : undefined} />
          </section>
        ) : null}
        {canSummarize && summaryOpen ? (
          <TreeSummaryPanel key={guide.id} root={guide} panels={panels} pageLabel={pageLabel}
            onJumpToSource={(source) => { closeSummary(); jump(source); }}
            onSummarize={onSummarizeTree} job={summaryJob} onCancel={() => onCancelSummary(guide.id)} onClose={closeSummary} />
        ) : null}
      </div>
    </div>
  );
}

function ContextPicker({ onAdd, onSelectSource }: { onAdd: (text: string) => void; onSelectSource: (trigger: HTMLButtonElement) => void }) {
  const id = useId();
  const [text, setText] = useState("");
  const details = useRef<HTMLDetailsElement>(null);
  return (
    <details className="guided-context" ref={details}>
      <summary className="guided-action"><Paperclip size={14} aria-hidden /> Add context</summary>
      <div className="guided-context-body">
        <button type="button" className="guided-action" onClick={(event) => onSelectSource(event.currentTarget)}>Select text from document</button>
        <label htmlFor={id}>Background for this question</label>
        <textarea id={id} value={text} rows={2} onChange={(event) => setText(event.target.value)} maxLength={3000} />
        <button type="button" className="guided-action" disabled={!text.trim()} onClick={() => {
          onAdd(text.trim());
          setText("");
          if (details.current) {
            details.current.open = false;
            details.current.querySelector("summary")?.focus();
          }
        }}>Attach context</button>
      </div>
    </details>
  );
}

type FollowUpPane = Pick<DivePanelPaneProps, "panel" | "job" | "attachments" | "pageLabel" | "onAddToQuestion" | "onRemoveAttachment" | "onClearAttachments">;
type FollowUpOptions = Partial<Pick<GuidedQuestionRequest, "answerTurnIndex" | "attachments" | "diagram">>;

function useFollowUp(pane: FollowUpPane, answerTurnIndex: number, onCreate: CreateQuestion) {
  const notebook = useNotebook();
  const [draft, setDraft] = useReaderDraft(notebook?.store.drafts, "dive:" + pane.panel.id);
  const follow = (question: string, options: FollowUpOptions = {}) => {
    const id = onCreate({ parentId: pane.panel.id, question, answerTurnIndex, attachments: pane.attachments, ...options });
    if (!id) return;
    if (!options.diagram) {
      pane.onClearAttachments();
      setDraft("");
    }
    return id;
  };
  return { draft, setDraft, follow };
}

function FollowUpControls({ pane, turnIndex, followUps, editor, composing, onAsked, onCompose, onClose, onFocus, selectSource, composerRef, triggerRef }: {
  pane: FollowUpPane;
  turnIndex: number;
  followUps: DivePanel[];
  editor: ReturnType<typeof useFollowUp>;
  composing: boolean;
  onAsked: (id: string) => void;
  onCompose: () => void;
  onClose?: () => void;
  onFocus?: () => void;
  selectSource: SelectSource;
  composerRef: RefObject<HTMLTextAreaElement>;
  triggerRef?: RefObject<HTMLButtonElement>;
}) {
  const { panel, job, attachments, pageLabel, onAddToQuestion, onRemoveAttachment } = pane;
  const { draft, setDraft, follow } = editor;
  const ask = (text: string) => {
    const id = follow(text);
    if (id) onAsked(id);
  };
  const answer = panel.turns[turnIndex];
  if (!answer) return null;
  const inline = Boolean(onClose);
  const editorOpen = composing || (!inline && Boolean(attachments.length || draft));
  const canSuggest = (!inline || editorOpen) && !job && !draft.trim() && !answer.content.trimStart().startsWith("[not-covered]");
  const suggestions = canSuggest ? (answer.suggestions ?? []).filter((item) => item.kind === "ask" &&
    !followUps.some((question) => question.selection.trim().toLowerCase() === item.text.toLowerCase())) : [];
  return <>
    {suggestions.length ? <div className="guided-follow-up">
      <h3>Suggested follow-ups</h3>
      <ul className="guided-questions">{suggestions.map(({ text }) => <li key={text}>
        <button type="button" className="guided-child guided-suggested-follow-up" onClick={() => ask(text)}>
          <InlineDiveMath text={text} /><ChevronRight size={16} aria-hidden />
        </button>
      </li>)}</ul>
    </div> : null}
    {editorOpen ? <div className="guided-follow-up" onFocus={onFocus}>
      <QuestionComposer value={draft} onChange={setDraft} onSubmit={() => ask(draft.trim())} placeholder="Ask a follow-up…"
        submitLabel="Ask" busyLabel="Asking…" attachments={attachments} pageLabel={pageLabel}
        onRemoveAttachment={onRemoveAttachment} textareaRef={composerRef} />
      <div className="guided-actions">
        <ContextPicker onAdd={(text) => onAddToQuestion("context", text)} onSelectSource={(trigger) => selectSource(panel.id, trigger)} />
        {onClose ? <button type="button" className="guided-action" onClick={onClose}>Close</button> : null}
      </div>
    </div> : <button type="button" ref={triggerRef} className="guided-action guided-follow-up-button" onClick={onCompose}>Ask a follow-up</button>}
  </>;
}

interface GuidedQuestionListProps {
  paneProps: GuidedViewProps["paneProps"];
  originalAnswers: Record<string, boolean>;
  open: OpenQuestion;
  onCreate: CreateQuestion;
  onJump: DivePanelPaneProps["onJumpToSource"];
  inlineComposerId: string | null;
  setInlineComposerId: (id: string | null) => void;
  clearInlineComposer: (id: string) => void;
  selectSource: SelectSource;
}

function FollowUpQuestions({ questions, questionList, newQuestionId, nested = false }: {
  questions: DivePanel[];
  questionList: GuidedQuestionListProps;
  newQuestionId?: string;
  nested?: boolean;
}) {
  const newQuestionSummary = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (newQuestionId) newQuestionSummary.current?.focus();
  }, [newQuestionId]);

  return <ul className={"guided-questions" + (nested ? " guided-inline-children" : "")}>
    {questions.map((question) => <QuestionRow key={question.id} question={question} questionList={questionList}
      initiallyOpen={question.id === newQuestionId} summaryRef={question.id === newQuestionId ? newQuestionSummary : undefined} />)}
  </ul>;
}

function QuestionAnswerStatus({ panel, onSendMessage }: Pick<DivePanelPaneProps, "panel" | "onSendMessage">) {
  const latest = panel.turns.at(-1);
  const question = panel.turns.findLast((turn) => turn.role === "user");
  const content = question?.content ?? (panel.selection || panel.label);
  const message = latest?.error || (question ? "The answer was interrupted." : "No answer has been generated yet.");
  return <div className="guided-actions">
    <span role="status">{message}</span>
    {content.trim() ? <button type="button" className="guided-action" onClick={() => void onSendMessage(panel.id, content, undefined, {
      retry: Boolean(question),
      attachments: question?.attachments ?? [],
      diagram: question?.diagram,
      simplify: question?.simplify,
      reuseSources: question?.simplify,
    })}>{question ? "Retry" : "Generate answer"}</button> : null}
  </div>;
}

function QuestionRow({ question, questionList, initiallyOpen = false, summaryRef }: {
  question: DivePanel;
  questionList: GuidedQuestionListProps;
  initiallyOpen?: boolean;
  summaryRef?: RefObject<HTMLElement>;
}) {
  const { paneProps, originalAnswers, open, onCreate, onJump, inlineComposerId, setInlineComposerId, clearInlineComposer, selectSource } = questionList;
  const pane = paneProps(question.id);
  const { allPanels, diveHighlights, job, pageLabel } = pane;
  const [expanded, setExpanded] = useState(initiallyOpen);
  const [newChildId, setNewChildId] = useState<string>();
  const threadButton = useRef<HTMLButtonElement>(null);
  const followUpButton = useRef<HTMLButtonElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const { original, simpler } = questionAnswer(question);
  const turnIndex = simpler >= 0 && !originalAnswers[question.id] ? simpler : original;
  const answer = question.turns[turnIndex];
  const children = childrenOf(allPanels, question.id);
  const composing = expanded && inlineComposerId === question.id;
  const editor = useFollowUp(pane, turnIndex, onCreate);

  useLayoutEffect(() => {
    if (composing) return () => clearInlineComposer(question.id);
  }, [composing, clearInlineComposer, question.id]);

  const shortAnswer = answer ? guidedShortAnswer(answer) : job?.shortAnswerEnd !== undefined
    ? guidedShortAnswer({ content: job.text, shortAnswerEnd: job.shortAnswerEnd })
    : "";
  return (
    <li className={"guided-question" + (expanded ? " is-expanded" : "")}>
      <button type="button" className="guided-action guided-open-thread" ref={threadButton}
        title="Open thread" aria-label={"Open thread: " + question.selection}
        onClick={(event) => open(question.id, event.currentTarget)}><PanelRightOpen size={16} aria-hidden /><span>Open thread</span></button>
      <details open={expanded} onToggle={(event) => setExpanded(event.currentTarget.open)}>
        <summary ref={summaryRef}><InlineDiveMath text={question.selection || question.label} /></summary>
        {expanded ? <div className="guided-preview">
          {shortAnswer ? (
            <InlineDiveAnswer content={shortAnswer} sources={answer ? answer.sources : job?.sources} turnIndex={answer ? turnIndex : question.turns.length}
              highlights={diveHighlights.filter((mark) => mark.panelId === question.id)}
              pageLabel={pageLabel} onJumpToSource={onJump} onOpenDive={(id) => open(id, threadButton.current ?? undefined)} />
          ) : answer ? <p>The full answer is in the thread.</p>
            : job ? <p role="status">Preparing answer…</p>
            : <QuestionAnswerStatus panel={question} onSendMessage={pane.onSendMessage} />}
          {answer ? <div className="guided-inline-follow-up">
            <FollowUpControls pane={pane} turnIndex={turnIndex} followUps={children} editor={editor} composing={composing} selectSource={selectSource}
              onAsked={(id) => { setInlineComposerId(null); setNewChildId(id); }}
              composerRef={composerRef} triggerRef={followUpButton} onCompose={() => {
                setInlineComposerId(question.id);
                requestAnimationFrame(() => composerRef.current?.focus());
              }} onClose={() => {
                setInlineComposerId(null);
                requestAnimationFrame(() => followUpButton.current?.focus());
              }} />
          </div> : null}
          {children.length ? <FollowUpQuestions questions={children} questionList={questionList} newQuestionId={newChildId} nested /> : null}
        </div> : null}
      </details>
    </li>
  );
}

function GuidedOverview({ panel, allPanels, job, attachments, onAddToQuestion, onClearAttachments, onRemoveAttachment,
  onCancel, onSendMessage, pageLabel, onJumpToSource, onShowOriginal, questionList }: DivePanelPaneProps & {
  questionList: GuidedQuestionListProps;
  onShowOriginal?: () => void;
}) {
  const notebook = useNotebook();
  const [draft, setDraft] = useReaderDraft(notebook?.store.drafts, "dive:" + panel.id);
  const [custom, setCustom] = useState(false);
  const [choose, setChoose] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const customRef = useRef<HTMLInputElement>(null);
  const children = childrenOf(allPanels, panel.id);
  const { index: discoveryIndex, reply: latest, orientation: savedOrientation } = guideDiscovery(panel);
  const orientation = job ? readGuideOrientation(job.text) : savedOrientation;
  const asked = new Set(children.map((child) => child.selection.trim().toLowerCase()));
  const suggestions = (latest?.suggestions ?? []).map((suggestion) => suggestion.text).filter((question) => !asked.has(question.toLowerCase()));
  const questions = [...new Set([...suggestions.filter((question) => selected.includes(question)), draft.trim()].filter(Boolean))];
  const submit = (values: string[]) => {
    const added = values.map((question) => questionList.onCreate({ parentId: panel.id, question, attachments })).filter(Boolean);
    if (!added.length) return;
    onClearAttachments();
    setDraft("");
    setCustom(false);
    setChoose(false);
    setSelected([]);
  };
  const discovering = Boolean(job);
  const canRetry = !discovering && !latest?.suggestions?.length && !children.length;
  const startingPoint = panel.selectionImage
    ? "What does this image show, and how does it connect to the text?"
    : "What is the main connection I need to understand this passage?";
  return (
    <div className="guided-overview-content">
      <figure className={"guided-excerpt" + (orientation ? " has-orientation" : "")}>
        <blockquote className="guided-excerpt-text">
          {panel.selectionImage ? <img alt="Selected region" src={"data:" + panel.selectionImage.mediaType + ";base64," + panel.selectionImage.data} /> : null}
          {panel.selectionParts ? (
            <div className="guided-excerpt-content">{panel.selectionParts.map((part, index) =>
              part.kind === "math" ? <MathRun key={index} value={part.value} display={part.display} fallback={part.value} /> : part.value)}
            </div>
          ) : panel.selection ? <p><InlineDiveMath text={panel.selection} /></p> : null}
        </blockquote>
        {onShowOriginal ? <figcaption><button type="button" className="guided-action" onClick={onShowOriginal}>
          <BookOpen size={14} aria-hidden /> View original passage
        </button></figcaption> : null}
      </figure>
      {orientation ? <div className="guided-orientation">
        <AnswerMarkdown content={orientation} sources={(job ? job.sources : latest?.sources) ?? []}
          pageLabel={pageLabel} onJump={onJumpToSource} />
      </div> : null}
      {children.length ? <>
        <h2>Your questions</h2>
        <ul className="guided-questions">
          {children.map((child, index) => (
            <QuestionRow key={child.id} question={child} questionList={questionList} initiallyOpen={index === 0} />
          ))}
        </ul>
      </> : null}
      {!children.length || choose || Boolean(attachments.length) || Boolean(draft) ? (
        <form className="guided-chooser" onSubmit={(event) => { event.preventDefault(); submit(questions); }}>
          <h2>What would help you understand this?</h2>
          {discovering ? <div className="guided-actions"><span role="status">Finding likely questions…</span><button type="button" className="guided-action" onClick={() => onCancel(panel.id)}>Stop</button></div> : null}
          {canRetry ? <div className="guided-actions">
            {latest?.error ? <span role="status">{latest.error}</span> : null}
            <button type="button" className="guided-action" onClick={() => {
              const previous = panel.turns[discoveryIndex - 1];
              void onSendMessage(panel.id, DISCOVER_QUESTIONS, undefined, {
                retry: discoveryIndex >= 0 && discoveryIndex === panel.turns.length - 1,
                attachments: previous?.attachments ?? [],
              });
            }}>{latest ? "Try suggestions again" : "Find likely questions"}</button>
          </div> : null}
          {suggestions.length ? <fieldset className="guided-choices" aria-label="Suggested questions">
            {suggestions.map((question) => <label key={question}>
              <input type="checkbox" checked={selected.includes(question)} onChange={(event) => setSelected((values) => event.target.checked ? [...values, question] : values.filter((value) => value !== question))} />
              <InlineDiveMath text={question} />
            </label>)}
          </fieldset> : null}
          {custom || draft ? <input className="guided-own-question" aria-label="Your question" placeholder="A few words are enough…" ref={customRef} value={draft} onChange={(event) => setDraft(event.target.value)} /> : null}
          <AttachmentChips attachments={attachments} pageLabel={pageLabel} onRemove={onRemoveAttachment} />
          <div className="guided-actions guided-chooser-actions">
            {questions.length ? <button type="submit" className="guided-primary">{questions.length === 1 ? "Answer question" : "Answer " + questions.length + " questions"}</button> : null}
            {!custom && !draft ? <button type="button" className="guided-action" onClick={() => {
              setCustom(true);
              requestAnimationFrame(() => customRef.current?.focus());
            }}>Ask your own</button> : null}
            <ContextPicker onAdd={(text) => onAddToQuestion("context", text)} onSelectSource={(trigger) => questionList.selectSource(panel.id, trigger)} />
            {!discovering && !children.length && !questions.length ? <button type="button" className="guided-action" onClick={() => submit([startingPoint])}>Give me a starting point</button> : null}
          </div>
        </form>
      ) : (
        <button type="button" className="guided-action guided-more-questions" onClick={() => setChoose(true)}>
          {suggestions.length ? "More questions" : "Ask another question"} <ChevronRight size={14} aria-hidden />
        </button>
      )}
    </div>
  );
}

function GuidedThread({ questionList, diagrams, turnRequest, showOriginal, selectOriginal, onComposeInThread, ...pane }: DivePanelPaneProps & {
  questionList: GuidedQuestionListProps;
  diagrams: boolean;
  turnRequest?: DiveTurnRequest;
  showOriginal: boolean;
  selectOriginal: (id: string, original: boolean) => void;
  onComposeInThread: () => void;
}) {
  const { panel, allPanels, attachments, job, onSendMessage } = pane;
  const { open, onCreate } = questionList;
  const notebook = useNotebook();
  const [composing, setComposing] = useState(false);
  const [newChildId, setNewChildId] = useState<string>();
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const menuRef = useRef<HTMLDetailsElement>(null);
  const { original, simpler } = questionAnswer(panel);
  const originalId = panel.turns[original]?.id;
  const simplerId = panel.turns[simpler]?.id;
  const requestedMark = pane.diveHighlights.find((mark) => mark.id === pane.scrolledToDiveHighlightId && mark.panelId === panel.id);
  const requestedTurn = turnRequest?.turnId ?? panel.turns[requestedMark?.turnIndex ?? -1]?.id;
  useLayoutEffect(() => {
    if (requestedTurn && requestedTurn === originalId) selectOriginal(panel.id, true);
    if (requestedTurn && requestedTurn === simplerId) selectOriginal(panel.id, false);
  }, [turnRequest, panel.id, requestedTurn, originalId, simplerId, selectOriginal]);
  const index = !showOriginal && simpler >= 0 ? simpler : original;
  const answer = panel.turns[index];
  const children = childrenOf(allPanels, panel.id);
  const editor = useFollowUp(pane, index, onCreate);
  const needsAnswer = !job && !isQuestionAnswer(panel.turns.at(-1));
  const excluded = Boolean(answer?.content.trimStart().startsWith("[not-covered]"));
  const compose = () => {
    onComposeInThread();
    setComposing(true);
    requestAnimationFrame(() => composerRef.current?.focus());
  };
  const diveIntoSelection = (selection: string, { turnIndex = index, occurrence }: DiveHighlightPlacement, mark?: DiveHighlight) => {
    const existing = mark ?? pane.diveHighlights.find((item) =>
      item.panelId === panel.id && item.turnIndex === turnIndex && item.text === selection && (item.occurrence ?? 0) === (occurrence ?? 0));
    if (existing?.divePanelId && panelById(allPanels, existing.divePanelId)) {
      open(existing.divePanelId);
      return;
    }
    const attachment = makeAttachment("answer", selection);
    const id = editor.follow("Can you explain this part of your answer?", {
      answerTurnIndex: turnIndex,
      attachments: attachment ? addAttachment(attachments, attachment) : attachments,
    });
    if (!id) return;
    if (existing) pane.onEditHighlight(existing.id, { divePanelId: id });
    else pane.onAddHighlight(panel.id, selection, "", { turnIndex, occurrence, divePanelId: id });
    open(id);
  };
  const footer = (
    <div className="guided-thread-footer">
      {needsAnswer ? <QuestionAnswerStatus panel={panel} onSendMessage={onSendMessage} /> : null}
      {answer && !job && !excluded ? (
        <div className="guided-actions guided-answer-actions">
          {simpler >= 0 ? <button type="button" className="guided-action" onClick={() => selectOriginal(panel.id, !showOriginal)}>{showOriginal ? "Show simpler answer" : "Show original"}</button>
            : !needsAnswer ? <button type="button" className="guided-action" onClick={() => {
              selectOriginal(panel.id, false);
              void onSendMessage(panel.id, SIMPLIFY_ANSWER, undefined, { simplify: true, reuseSources: true, attachments: panel.turns[0]?.attachments ?? [] });
            }}>Simplify answer</button> : null}
          {notebook || diagrams && !splitDiagram(answer.content).code ? <details ref={menuRef} className="guided-menu">
            <summary className="guided-action" aria-label="Answer options" title="Answer options"><Ellipsis size={18} aria-hidden /></summary>
            <div className="guided-menu-options" onClick={() => { if (menuRef.current) menuRef.current.open = false; }}>
              {diagrams && !splitDiagram(answer.content).code ? <button type="button" onClick={() => {
                const id = editor.follow("Show this as a diagram.", { diagram: true, attachments: [] });
                if (id) open(id);
              }}>Show a diagram</button> : null}
              {notebook ? <button type="button" onClick={() => void saveNotebookExcerpt(notebook.store, panel.selection + "\n\n" + answer.content,
                { context: panel.selection, sources: answer.sources, conversationId: panel.id, turnId: answer.id })}>Save to Notebook</button> : null}
            </div>
          </details> : null}
        </div>
      ) : null}
      {children.length ? <div className="guided-children">
        <h3>Follow-up questions</h3>
        <FollowUpQuestions questions={children} questionList={questionList} newQuestionId={newChildId} />
      </div> : null}
      <FollowUpControls pane={pane} turnIndex={index} followUps={children} editor={editor} composing={composing} selectSource={questionList.selectSource}
        onAsked={(id) => { setComposing(false); setNewChildId(id); }}
        onCompose={compose} onFocus={onComposeInThread} composerRef={composerRef} />
    </div>
  );
  return <DivePanelPane {...pane}
    onOpenDive={open}
    onNestedDive={({ selection, turnIndex, occurrence }) => diveIntoSelection(selection, { turnIndex, occurrence })}
    onDiveFromHighlight={(highlight) => diveIntoSelection(highlight.text, highlight, highlight)}
    guidedAnswer={{ turnIndex: index, footer, onAttach: compose }} />;
}

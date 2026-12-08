// Content script entry. Inert until the side panel sends a request.
// Adapter selection by host: claude.ai -> Claude parsers, chatgpt.com -> GPT,
// gemini.google.com -> Gemini, copilot.microsoft.com -> Copilot.
import { isEmptyConversation, parseConversation, parseProjectFiles } from './dom.ts';
import { detectSource } from './detect.ts';
import { loadAll, nextFrame, type LazyCancel } from './lazyload.ts';
import { parseChatgpt, isChatgptConversationEmpty, findChatgptScroller, chatgptTurnSelector, findChatgptTurns } from './chatgpt.ts';
import { parseGemini, isGeminiConversationEmpty, findGeminiScroller, geminiSelectors } from './gemini.ts';
import { parseCopilot, isCopilotConversationEmpty, findCopilotScroller, copilotSelectors } from './copilot.ts';
import { chatSelectors } from './selectors.ts';
import type { ContentRequest, ContentResponse, CaptureStatus } from '../protocol.ts';
import { initFab } from './fab.ts';

const isChatgptHost = (): boolean =>
  location.hostname === 'chatgpt.com' || location.hostname === 'chat.openai.com' || location.hostname.endsWith('.chatgpt.com');
const isGeminiHost = (): boolean =>
  location.hostname === 'gemini.google.com' || location.hostname.endsWith('.gemini.google.com');
const isCopilotHost = (): boolean =>
  location.hostname === 'copilot.microsoft.com' || location.hostname === 'copilot.cloud.microsoft' || location.hostname.endsWith('.copilot.microsoft.com');

/** Returns false when the extension has been reloaded and this content script is orphaned. */
const isContextValid = (): boolean => {
  try { return typeof chrome.runtime.id === 'string'; } catch { return false; }
};

// Initialize floating split buttons on Claude pages
if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => initFab());
  } else {
    initFab();
  }
}

const captures = new Map<string, LazyCancel>();
type ReadRequest = Exclude<ContentRequest, { type: 'cancelCapture' }>;

function findScroller(doc: Document): HTMLElement {
  return doc.querySelector('main [class*="scroll"], main') instanceof HTMLElement
    ? (doc.querySelector('main') as HTMLElement)
    : doc.documentElement;
}

/** Stable identity for a virtualized turn: ChatGPT's data-message-id, falling
 * back to a content signature when the attribute is absent. */
function turnKey(el: Element): string {
  const id = el.getAttribute('data-message-id') || el.getAttribute('data-content-search-unit-key') ||
    el.getAttribute('data-turn-id');
  if (id !== null && id !== '') return id;
  return `sig:${(el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 120)}`;
}

/** Step the scroller from top to bottom, capturing a clone of every virtualized
 * turn. Virtualized lists mount turns as empty placeholder shells before their
 * content hydrates, so we keep the RICHEST snapshot per turn (most text)
 * rather than the first — an early empty capture would otherwise win forever
 * and produce blank rows in the export. Returns a detached container holding
 * every distinct turn in first-seen (top-to-bottom) order. */
async function harvestChatgptTurns(scroller: HTMLElement, cancel: LazyCancel): Promise<{ root: ParentNode; limited: boolean }> {
  const captured = new Map<string, { el: Element; weight: number }>();
  let limited = false;
  const weightOf = (el: Element): number => (el.textContent ?? '').trim().length;
  const captureMounted = (): void => {
    for (const el of findChatgptTurns(document)) {
      const key = turnKey(el);
      const w = weightOf(el);
      const prev = captured.get(key);
      // Skip zero-content shells entirely if we already have anything better;
      // replace an earlier thinner capture when a richer one arrives.
      if (prev === undefined || w > prev.weight) captured.set(key, { el: el.cloneNode(true) as Element, weight: w });
    }
  };

  // One top-to-bottom sweep pass. captureMounted() replaces thinner captures
  // with richer ones, so a second pass after shells hydrate upgrades them.
  const sweepPass = async (settleMs: number): Promise<void> => {
    scroller.scrollTop = 0;
    await nextFrame();
    await nextFrame();
    if (settleMs > 0) await new Promise((r) => setTimeout(r, settleMs));
    captureMounted();
    const maxSteps = 80;
    let idle = 0;
    for (let step = 0; step < maxSteps && idle < 3 && !cancel.cancelled; step++) {
      const prev = scroller.scrollTop;
      scroller.scrollTop = Math.min(prev + scroller.clientHeight * 0.8, scroller.scrollHeight);
      await nextFrame();
      await nextFrame();
      if (settleMs > 0) await new Promise((r) => setTimeout(r, settleMs));
      captureMounted();
      if (scroller.scrollTop === prev) idle++;
      else idle = 0;
    }
    limited = idle < 3;
  };

  // Pass 1: fast capture of the layout (shells included — they carry ids).
  await sweepPass(0);
  // Repair passes: placeholder shells hydrate on a timer, and background-tab
  // timers are throttled to ≥1s by Chrome while the user reads the panel.
  // Keep re-sweeping until every captured turn carries content (or give up
  // after a few tries); 1100ms settle covers the background-throttle quantum.
  for (let repair = 0; repair < 3 && !cancel.cancelled; repair++) {
    const hasEmpty = [...captured.values()].some((v) => v.weight === 0);
    if (!hasEmpty) break;
    await sweepPass(1_100);
  }

  const container = document.createElement('div');
  for (const { el } of captured.values()) container.appendChild(el);
  return { root: container, limited: limited || [...captured.values()].some((v) => v.weight === 0) };
}

async function handleChatgpt(req: ReadRequest, cancel: LazyCancel): Promise<ContentResponse> {
  if (req.type === 'detect') return { type: 'detect', source: 'chatgpt' };
  let capture: CaptureStatus = 'visible';
  if (req.lazy) {
    const scroller = findChatgptScroller(document);
    const sweep = await loadAll(document, scroller, (done, total) => {
      if (isContextValid()) {
        chrome.runtime.sendMessage({ type: 'progress', requestId: req.requestId, progress: { done, total } }).catch(() => {});
      }
    }, cancel, chatgptTurnSelector);
    // ChatGPT virtualizes its list: turns outside the viewport are unmounted,
    // so no single scroll position has the whole conversation in the DOM.
    // Harvest a clone of every turn while stepping the scroller from top to
    // bottom, then parse the assembled snapshot.
    if (cancel.cancelled) return { type: 'error', message: 'Capture cancelled.' };
    const harvested = await harvestChatgptTurns(scroller, cancel);
    capture = harvested.limited || sweep === 'limited' ? 'limited' : 'unverified';
    const conversation = parseChatgpt(harvested.root, 'current', document.title, { url: location.href });
    if (isChatgptConversationEmpty(conversation)) {
      return {
        type: 'error',
        drift: true,
        message: 'ChatGPT\'s UI may have changed — this page version is not recognized. Please update the extension.',
      };
    }
    return { type: 'getConversation', conversation, capture };
  }
  // Non-lazy: parse whatever is currently mounted (single-viewport chats fit).
  const conversation = parseChatgpt(document, 'current', document.title, { url: location.href });
  if (isChatgptConversationEmpty(conversation)) {
    return {
      type: 'error',
      drift: true,
      message: 'ChatGPT\'s UI may have changed — this page version is not recognized. Please update the extension.',
    };
  }
  return { type: 'getConversation', conversation, capture };
}

async function handleGemini(req: ReadRequest, cancel: LazyCancel): Promise<ContentResponse> {
  if (req.type === 'detect') return { type: 'detect', source: 'gemini' };
  let capture: CaptureStatus = 'visible';
  if (req.lazy) {
    const scroller = findGeminiScroller(document);
    const sweep = await loadAll(document, scroller, (done, total) => {
      if (isContextValid()) {
        chrome.runtime.sendMessage({ type: 'progress', requestId: req.requestId, progress: { done, total } }).catch(() => {});
      }
    }, cancel, geminiSelectors.turn);
    capture = sweep === 'limited' ? 'limited' : 'unverified';
    if (cancel.cancelled) return { type: 'error', message: 'Capture cancelled.' };
  }
  const conversation = parseGemini(document, 'current', document.title, { url: location.href });
  if (isGeminiConversationEmpty(conversation)) {
    return {
      type: 'error',
      drift: true,
      message: 'Gemini\'s UI may have changed — this page version is not recognized. Please update the extension.',
    };
  }
  return { type: 'getConversation', conversation, capture };
}

async function handleCopilot(req: ReadRequest, cancel: LazyCancel): Promise<ContentResponse> {
  if (req.type === 'detect') return { type: 'detect', source: 'copilot' };
  let capture: CaptureStatus = 'visible';
  if (req.lazy) {
    const scroller = findCopilotScroller(document);
    const sweep = await loadAll(document, scroller, (done, total) => {
      if (isContextValid()) {
        chrome.runtime.sendMessage({ type: 'progress', requestId: req.requestId, progress: { done, total } }).catch(() => {});
      }
    }, cancel, copilotSelectors.turn);
    capture = sweep === 'limited' ? 'limited' : 'unverified';
    if (cancel.cancelled) return { type: 'error', message: 'Capture cancelled.' };
  }
  const conversation = parseCopilot(document, 'current', document.title, { url: location.href });
  if (isCopilotConversationEmpty(conversation)) {
    return {
      type: 'error',
      drift: true,
      message: 'Copilot\'s UI may have changed — this page version is not recognized. Please update the extension.',
    };
  }
  return { type: 'getConversation', conversation, capture };
}

async function handle(req: ReadRequest, cancel: LazyCancel): Promise<ContentResponse> {
  if (isChatgptHost()) return handleChatgpt(req, cancel);
  if (isGeminiHost()) return handleGemini(req, cancel);
  if (isCopilotHost()) return handleCopilot(req, cancel);
  if (req.type === 'detect') {
    return { type: 'detect', source: detectSource(new URL(location.href), document) };
  }
  const source = detectSource(new URL(location.href), document);
  let capture: CaptureStatus = req.lazy ? 'unverified' : 'visible';
  if (req.lazy && source !== 'shared') {
    const scroller = findScroller(document);
    const sweep = await loadAll(document, scroller, (done, total) => {
      if (isContextValid()) {
        chrome.runtime.sendMessage({ type: 'progress', requestId: req.requestId, progress: { done, total } }).catch(() => {});
      }
    }, cancel, chatSelectors.assistantTurn);
    capture = sweep === 'limited' ? 'limited' : 'unverified';
    if (cancel.cancelled) return { type: 'error', message: 'Capture cancelled.' };
    // Scroll back to top and wait until messages are visible in the DOM.
    // Claude virtualizes messages; the full list is available at scroll-top.
    scroller.scrollTop = 0;
    const deadline = Date.now() + 1500;
    await new Promise<void>((r) => {
      const check = (): void => {
        if (
          document.querySelector(chatSelectors.userTurn) !== null ||
          document.querySelector(chatSelectors.assistantTurn) !== null ||
          Date.now() >= deadline
        ) {
          r();
        } else {
          requestAnimationFrame(check);
        }
      };
      requestAnimationFrame(check);
    });
  }
  if (source === 'unknown') {
    return { type: 'error', message: 'No conversation found on this page.' };
  }
  const conversation = parseConversation(document, source, 'current', document.title, { url: location.href });
  if (isEmptyConversation(conversation)) {
    // 5.3 selector drift: the page shell was recognized but no message content parsed.
    return {
      type: 'error',
      drift: true,
      message: 'Claude.ai\'s UI may have changed — this page version is not recognized. Please update the extension.',
    };
  }
  if (source === 'project') {
    const files = parseProjectFiles(document);
    return {
      type: 'getConversation',
      capture,
      conversation: { id: 'project', title: document.title, source: 'project', messages: [], files },
    };
  }
  return { type: 'getConversation', conversation, capture };
}

chrome.runtime.onMessage.addListener((req: ContentRequest, _sender, send: (r: ContentResponse) => void) => {
  if (!isContextValid()) return false;
  if (req.type === 'cancelCapture') {
    const job = captures.get(req.requestId);
    if (job !== undefined) job.cancelled = true;
    return false;
  }
  if (req.type !== 'detect' && req.type !== 'getConversation') return false;
  const job = { cancelled: false };
  const url = location.href;
  if (req.type === 'getConversation') captures.set(req.requestId, job);
  void handle(req, job).then((result) => {
    send(job.cancelled || location.href !== url ? { type: 'error', message: 'Capture cancelled or chat changed.' } : result);
  }).catch((e: unknown) => send({ type: 'error', message: String(e) }))
    .finally(() => { if (req.type === 'getConversation') captures.delete(req.requestId); });
  return true;
});

export {};

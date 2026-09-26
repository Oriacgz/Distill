import { describe, expect, it } from 'vitest';

import { renderAnalytics, renderAnalyticsEmpty } from '../src/panel/analyticsView.ts';
import { analyzeConversation } from '../../core/src/irs/analytics.ts';
import type { Conversation } from '../../core/src/model.ts';

const conv: Conversation = {
  id: 'v1',
  title: 'View test',
  source: 'chat',
  messages: [
    { id: 'u0', role: 'user', parts: [{ kind: 'text', text: 'Please review this module for me in detail.' }] },
    { id: 'a0', role: 'assistant', parts: [{ kind: 'text', text: 'Sure, here is my review with lots of detail included.' }] },
  ],
};

describe('Phase F: analytics view rendering', () => {
  it('renders the role bar, the conversation title, and the per-model table — no per-message rows', () => {
    document.body.textContent = '';
    const el = document.createElement('div');
    document.body.append(el);
    renderAnalytics(el, analyzeConversation(conv), conv.title);

    expect(el.querySelector('.analytics-bar')).not.toBeNull();
    expect(el.querySelector('.analytics-legend')?.textContent).toContain('Human');
    // User request: the chat title is shown; individual messages are not.
    expect(el.textContent).toContain('View test');
    expect(el.querySelectorAll('.analytics-line').length).toBe(0);
    expect(el.querySelector('.analytics-tokens')?.textContent).not.toBeNull();
    const rows = el.querySelectorAll('.analytics-costs tr');
    expect(rows.length).toBe(6);
    expect(el.textContent).toContain('GPT-5.5');
    expect(el.textContent).toContain('Claude Sonnet 4.6');
    expect(el.textContent).toContain('Estimated tokens to send input');
    expect(el.textContent).not.toContain('Heaviest messages');
    expect(el.textContent).toContain('estimates');
  });

  it('the user segment width reflects the role split', () => {
    document.body.textContent = '';
    const el = document.createElement('div');
    document.body.append(el);
    renderAnalytics(el, analyzeConversation(conv));
    const userSeg = el.querySelector('.analytics-user') as HTMLElement;
    const width = Number(userSeg.style.width.replace('%', ''));
    expect(width).toBeGreaterThan(0);
    expect(width).toBeLessThan(100);
  });

  it('empty-state message when no conversation is loaded', () => {
    const el = document.createElement('div');
    renderAnalyticsEmpty(el);
    expect(el.textContent).toContain('Load a conversation');
  });
});

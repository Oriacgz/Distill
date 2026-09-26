// Selector constants for the Claude.ai DOM, isolated per source so UI drift is a one-file fix.
// chat/shared/cowork share the turn structure; only page shells differ.

export const chatSelectors = {
  userTurn: '[data-testid="user-message"], [data-testid="human-message"], [data-testid="chat-message-user"], .font-user-message, [class*="font-user-message"], [class*="user-message"]',
  assistantTurn: '[data-test-render-id], [data-testid="assistant-message"], [data-testid="chat-message-assistant"], .font-claude-message, [class*="font-claude-message"], [class*="font-claude-response"], [class*="claude-response"], [data-testid="claude-message"]',
  thinking: 'details',
  thinkingSummary: 'summary p',
  thinkingBody: 'details > div',
  codeBlock: 'pre',
  codeLang: 'code[class*="language-"]',
  mathDisplay: '.math-inline, .math-display, mjx-container',
  table: 'table',
  img: 'img',
  artifactCard: '[data-testid="artifact-card"]',
  toolUse: '[data-testid="tool-use"]',
  searchSource: '[data-testid="web-search-results"] a',
} as const;

// Phase F: Analytics view renderer — per-role bars (pure CSS widths), the
// conversation title, and clearly-labeled per-model token/cost estimates.
// textContent-only DOM.
import type { TokenReport } from '@aice/core/irs/analytics';

export function renderAnalytics(container: HTMLElement, report: TokenReport, conversationTitle?: string): void {
  container.textContent = '';

  const title = document.createElement('div');
  title.className = 'settings-item-label';
  // User request: show the chat title here, not the individual messages.
  const titlePart = conversationTitle !== undefined && conversationTitle !== '' ? ` — "${conversationTitle}"` : '';
  title.textContent = `Token analytics${titlePart} — ~${report.totalTokens.toLocaleString()} tokens total (estimates)`;
  container.append(title);

  // Per-role bar
  const bar = document.createElement('div');
  bar.className = 'analytics-bar';
  const total = Math.max(1, report.totalTokens);
  const userPct = (report.byRole.user / total) * 100;
  const userSeg = document.createElement('div');
  userSeg.className = 'analytics-seg analytics-user';
  userSeg.style.width = `${userPct}%`;
  const asstSeg = document.createElement('div');
  asstSeg.className = 'analytics-seg analytics-assistant';
  asstSeg.style.width = `${100 - userPct}%`;
  bar.append(userSeg, asstSeg);

  const legend = document.createElement('div');
  legend.className = 'analytics-legend';
  legend.textContent = `Human ${Math.round(userPct)}% · Assistant ${Math.round(100 - userPct)}%`;
  container.append(bar, legend);

  // Heaviest messages were removed by user request: title only, no per-message
  // previews.

  // Per-model estimates: how many tokens this conversation costs to send as
  // input to the models people actually use, plus the dollar estimate.
  const costTitle = document.createElement('div');
  costTitle.className = 'settings-item-label sub-label';
  costTitle.textContent = 'Estimated tokens to send input';
  container.append(costTitle);
  const table = document.createElement('table');
  table.className = 'analytics-costs';
  for (const row of report.estimatedCosts) {
    const tr = document.createElement('tr');
    const model = document.createElement('td');
    model.textContent = row.model;
    const tok = document.createElement('td');
    tok.textContent = `~${report.totalTokens.toLocaleString()} tok`;
    const price = document.createElement('td');
    price.textContent = `$${row.inputUsdPer1M}/1M`;
    const cost = document.createElement('td');
    cost.textContent = row.costUsd < 0.01 && row.costUsd > 0 ? `<$0.01` : `$${row.costUsd.toFixed(2)}`;
    tr.append(model, tok, price, cost);
    table.append(tr);
  }
  container.append(table);
}

export function renderAnalyticsEmpty(container: HTMLElement): void {
  container.textContent = '';
  const p = document.createElement('p');
  p.className = 'history-empty';
  p.textContent = 'Load a conversation to see token analytics.';
  container.append(p);
}

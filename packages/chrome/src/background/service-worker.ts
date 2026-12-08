// Service worker entry: opens the side panel on toolbar action click and
// relays the FAB's selection preset into session storage for the panel's
// initial load (content scripts cannot write chrome.storage.session).
import { presetKey } from '../protocol.ts';

chrome.sidePanel
  .setPanelBehavior({ openPanelOnActionClick: true })
  .catch((error: unknown) => console.error(error));

chrome.runtime.onMessage.addListener((msg: unknown, sender) => {
  if (
    typeof msg === 'object' &&
    msg !== null &&
    'type' in msg
  ) {
    const m = msg as { type: string; preset?: unknown };
    if (m.type === 'openSidePanel' && sender.tab?.id !== undefined) {
      const tabId = sender.tab.id;
      const windowId = sender.tab.windowId;
      chrome.sidePanel.open({ tabId }).catch(() => {
        if (windowId !== undefined) {
          chrome.sidePanel.open({ windowId }).catch(() => {});
        }
      });
      // Relay a valid preset and triggering tab ID; the panel consumes+clears it on boot.
      if (m.preset === 'all' || m.preset === 'user' || m.preset === 'assistant' || m.preset === 'none') {
        void chrome.storage.session.set({ [presetKey(tabId)]: m.preset }).catch(() => {});
      }
    } else if (m.type === 'closeSidePanel') {
      const sp = chrome.sidePanel as { close?: (opts: { tabId?: number; windowId?: number }) => Promise<void> };
      if (typeof sp.close === 'function') {
        if (sender.tab?.id !== undefined) {
          sp.close({ tabId: sender.tab.id }).catch(() => {
            if (sender.tab?.windowId !== undefined) {
              sp.close?.({ windowId: sender.tab.windowId }).catch(() => {});
            }
          });
        }
      }
    }
  }
});

export {};

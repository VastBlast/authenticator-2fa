import { decodeQrDataUrlInWorker, isPageScanCaptureRect } from './lib/auth/qrWorker';
import type { PageContext } from './lib/auth/accountRanking';
import type { PageScanCaptureRect } from './lib/auth/pageScanSelection';
import { getImportResultMessage, importTextIntoStoredVault } from './lib/auth/vaultImport';
import { installBrowserSyncCleanup } from './lib/auth/browserSyncCleanup';
import { expireVaultSessionKey, VAULT_AUTO_LOCK_ALARM } from './lib/auth/storage';
import { withVaultLock } from './lib/auth/vaultLock';

installBrowserSyncCleanup();

// Auto-lock wipes the unlocked key on time, even when no extension page is open.
// The vault lock keeps this from racing a page that is postponing the deadline.
const expireUnusedVaultKey = () => void withVaultLock(expireVaultSessionKey).catch(() => undefined);
chrome.alarms.onAlarm.addListener(({ name }) => {
  if (name === VAULT_AUTO_LOCK_ALARM) expireUnusedVaultKey();
});
expireUnusedVaultKey();

interface MessageResponse {
  ok: boolean;
  error?: string;
  pasted?: boolean;
  pageContext?: PageContext | null;
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'paste-code') {
    respond(sendResponse, pasteCodeIntoActivePage(message.code, readWindowId(message.windowId)));
    return true;
  }

  if (message?.type === 'start-page-scan') {
    respond(sendResponse, startPageScan(readWindowId(message.windowId)));
    return true;
  }

  if (message?.type === 'get-active-page-context') {
    respond(sendResponse, getActivePageContext(readWindowId(message.windowId)));
    return true;
  }

  if (message?.type === 'page-scan:capture') {
    respond(
      sendResponse,
      captureSelection(sender.tab?.windowId, sender.tab?.id, message.rect),
      sender.tab?.id
    );
    return true;
  }

  if (message?.type === 'page-scan:failed') {
    respond(sendResponse, reportScanFailure(sender.tab?.id, message.message));
    return true;
  }

  return undefined;
});

chrome.tabs.onActivated.addListener(({ windowId }) => notifyActivePageChanged(windowId, true));
chrome.tabs.onUpdated.addListener((_tabId, changeInfo, tab) => {
  if (!tab.active) {
    return;
  }
  if (changeInfo.url !== undefined || changeInfo.status !== undefined) {
    notifyActivePageChanged(tab.windowId, true);
  } else if (changeInfo.title !== undefined) {
    notifyActivePageChanged(tab.windowId, false);
  }
});
// Mobile browsers have no window management; tab activation covers them.
chrome.windows?.onFocusChanged.addListener((windowId) => {
  if (windowId !== chrome.windows.WINDOW_ID_NONE) {
    notifyActivePageChanged(windowId, true);
  }
});

async function getActivePageContext(windowId: number | undefined): Promise<Partial<MessageResponse>> {
  const tab = await getActiveTab(windowId);
  if (!tab?.url || isRestrictedPage(tab.url)) {
    return { pageContext: null };
  }

  try {
    const url = new URL(tab.url);
    if (!['http:', 'https:'].includes(url.protocol)) {
      return { pageContext: null };
    }
    return {
      pageContext: {
        hostname: url.hostname,
        ...(tab.title ? { title: tab.title.slice(0, 512) } : {})
      }
    };
  } catch {
    return { pageContext: null };
  }
}

function notifyActivePageChanged(windowId: number, clearCurrent: boolean): void {
  sendRuntimeMessage({ type: 'active-page-context-changed', windowId, clearCurrent });
}

async function startPageScan(windowId: number | undefined): Promise<void> {
  const tab = await getActiveTab(windowId);
  if (!tab?.id) {
    throw new Error('No active tab is available to scan.');
  }

  if (isRestrictedPage(tab.url)) {
    throw new Error('Page scan is unavailable on internal or extension pages.');
  }

  await executeScript(tab.id, 'assets/pageScanner.js');
  await sendTabMessage(tab.id, { type: 'page-scan:start' });
}

async function pasteCodeIntoActivePage(
  code: unknown,
  windowId: number | undefined
): Promise<Partial<MessageResponse>> {
  if (typeof code !== 'string' || code.length === 0 || code.length > 32) {
    throw new Error('Auto-paste code is invalid.');
  }

  const tab = await getActiveTab(windowId);
  if (!tab?.id) {
    throw new Error('No active tab is available for auto-paste.');
  }

  if (isRestrictedPage(tab.url)) {
    throw new Error('Auto-paste is unavailable on internal or extension pages.');
  }

  await executeScript(tab.id, 'assets/codePaster.js');
  const response = await sendTabMessage<MessageResponse>(tab.id, { type: 'code-paste:run', code });
  if (!response?.ok) {
    throw new Error(response?.error ?? 'Auto-paste failed.');
  }

  return { pasted: Boolean(response.pasted) };
}

async function captureSelection(
  windowId: number | undefined,
  tabId: number | undefined,
  rect: unknown
): Promise<void> {
  if (tabId === undefined || !isPageScanCaptureRect(rect)) {
    throw new Error('No scan area was selected.');
  }

  const dataUrl = await captureVisibleTab(windowId);
  await completePageScan(tabId, dataUrl, rect);
}

function respond(
  sendResponse: (response: MessageResponse) => void,
  action: Promise<Partial<MessageResponse> | void>,
  failureTabId?: number
): void {
  action
    .then((payload) => {
      const data = payload && typeof payload === 'object' ? payload : {};
      sendResponse({ ok: true, ...data });
    })
    .catch(async (error) => {
      const message = error instanceof Error ? error.message : 'Page scan failed.';
      if (failureTabId !== undefined) {
        await alertPageScanResult(failureTabId, message);
        sendRuntimeMessage({ type: 'page-scan:completed', ok: false, message });
      }
      sendResponse({ ok: false, error: message });
    });
}

async function completePageScan(
  tabId: number,
  dataUrl: string,
  rect: PageScanCaptureRect
): Promise<void> {
  const text = await decodeQrDataUrlInWorker(dataUrl, rect);
  const result = await importTextIntoStoredVault(text);
  const message = getImportResultMessage(result);
  await alertPageScanResult(tabId, message);
  sendRuntimeMessage({ type: 'page-scan:completed', ok: result.imported > 0, message });
}

async function reportScanFailure(tabId: number | undefined, message: unknown): Promise<void> {
  const resultMessage = typeof message === 'string' && message ? message : 'Page scan failed.';
  if (tabId !== undefined) {
    await alertPageScanResult(tabId, resultMessage);
  }
  sendRuntimeMessage({ type: 'page-scan:completed', ok: false, message: resultMessage });
}

function getActiveTab(windowId?: number): Promise<chrome.tabs.Tab | undefined> {
  return new Promise((resolve, reject) => {
    const query = windowId === undefined ? { active: true, currentWindow: true } : { active: true, windowId };
    chrome.tabs.query(query, (tabs) => {
      settleChromeCallback(() => resolve(tabs[0]), reject);
    });
  });
}

function readWindowId(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function executeScript(tabId: number, file: string): Promise<void> {
  return new Promise((resolve, reject) => {
    chrome.scripting.executeScript(
      {
        target: { tabId },
        files: [file]
      },
      () => settleChromeCallback(resolve, reject)
    );
  });
}

function captureVisibleTab(windowId: number | undefined): Promise<string> {
  return new Promise((resolve, reject) => {
    const callback = (dataUrl: string) => settleChromeCallback(() => resolve(dataUrl), reject);
    if (windowId === undefined) {
      chrome.tabs.captureVisibleTab({ format: 'png' }, callback);
    } else {
      chrome.tabs.captureVisibleTab(windowId, { format: 'png' }, callback);
    }
  });
}

function sendTabMessage<T = unknown>(tabId: number, message: unknown): Promise<T> {
  return new Promise((resolve, reject) => {
    chrome.tabs.sendMessage(tabId, message, { frameId: 0 }, (response: T) => {
      const errorMessage = chrome.runtime.lastError?.message;
      if (errorMessage) {
        reject(new Error(errorMessage));
      } else {
        resolve(response);
      }
    });
  });
}

async function alertPageScanResult(tabId: number, message: string): Promise<void> {
  try {
    await sendTabMessage(tabId, { type: 'page-scan:result', message });
  } catch {
    await executeAlert(tabId, message);
  }
}

function executeAlert(tabId: number, message: string): Promise<void> {
  return new Promise((resolve) => {
    chrome.scripting.executeScript(
      {
        target: { tabId },
        func: (text: string) => window.alert(text),
        args: [message]
      },
      () => resolve()
    );
  });
}

function sendRuntimeMessage(message: unknown): void {
  chrome.runtime.sendMessage(message, () => chrome.runtime.lastError);
}

function settleChromeCallback(resolve: () => void, reject: (error: Error) => void): void {
  const message = chrome.runtime.lastError?.message;
  if (message) {
    reject(new Error(message));
  } else {
    resolve();
  }
}

function isRestrictedPage(url: string | undefined): boolean {
  if (!url) {
    return true;
  }

  return /^(chrome|edge|about|moz-extension|chrome-extension|devtools):/i.test(url);
}

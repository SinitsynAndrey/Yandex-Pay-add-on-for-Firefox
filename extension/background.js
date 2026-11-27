browser.webRequest.onBeforeRequest.addListener(
  (details) => {
    if (details.tabId < 0 || details.frameId !== 0) {
      return;
    }
    const request = PayFeed.firstPageRequest(details);
    if (request) {
      browser.tabs.sendMessage(details.tabId, { type: "pay-export:request", request }).catch(() => {});
    }
  },
  { urls: [PayFeed.origin + PayFeed.path + "*"], types: ["xmlhttprequest"] },
  ["requestBody"],
);

async function exportFromTab(tab) {
  if (typeof tab.id !== "number") {
    return;
  }
  if (!tab.url?.startsWith(PayFeed.origin + "/")) {
    await browser.action.setTitle({ tabId: tab.id, title: "Откройте историю на bank.yandex.ru" });
    return;
  }
  try {
    await browser.tabs.sendMessage(tab.id, { type: "pay-export:start" });
    await browser.action.setBadgeText({ tabId: tab.id, text: "" });
    await browser.action.setTitle({ tabId: tab.id, title: "Скачать историю Карты Пэй в CSV" });
  } catch {
    await browser.action.setTitle({ tabId: tab.id, title: "Обновите вкладку Яндекс Пэй после установки" });
    await browser.action.setBadgeText({ tabId: tab.id, text: "!" });
  }
}

browser.action.onClicked.addListener(exportFromTab);

const downloadUrls = new Map();

function releaseDownloadUrl(id, state) {
  const url = downloadUrls.get(id);
  if (url && (state === "complete" || state === "interrupted")) {
    URL.revokeObjectURL(url);
    downloadUrls.delete(id);
  }
}

browser.downloads.onChanged.addListener(({ id, state }) => {
  releaseDownloadUrl(id, state?.current);
});

async function downloadCsv(csv) {
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  let id;
  try {
    id = await browser.downloads.download({
      url,
      filename: `yandex-pay-${new Date().toISOString().slice(0, 10)}.csv`,
      conflictAction: "uniquify",
    });
  } catch {
    URL.revokeObjectURL(url);
    return false;
  }
  downloadUrls.set(id, url);
  // A small local file can finish before its download ID becomes available.
  const [item] = await browser.downloads.search({ id }).catch(() => []);
  releaseDownloadUrl(id, item?.state);
  return true;
}

browser.runtime.onMessage.addListener((message, sender) => {
  if (message.type === "pay-export:save" && sender.id === browser.runtime.id &&
      sender.frameId === 0 && sender.url?.startsWith(PayFeed.origin + "/") &&
      typeof message.csv === "string") {
    return downloadCsv(message.csv);
  }
});

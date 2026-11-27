(() => {
  let firstPage;
  let running = false;
  let notice;
  let noticeTimeout;

  function showNotice(message, finished = false) {
    clearTimeout(noticeTimeout);
    if (!notice?.isConnected) {
      notice = document.createElement("aside");
      notice.id = "pay-local-csv-notice";
      notice.setAttribute("role", "status");
      document.documentElement.append(notice);
    }
    notice.textContent = message;
    if (finished) {
      noticeTimeout = setTimeout(() => notice.remove(), 12000);
    }
  }

  async function loadPage(path, body) {
    const response = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Accept": "application/json" },
      credentials: "same-origin",
      redirect: "manual",
      signal: AbortSignal.timeout(20000),
      body: JSON.stringify(body),
    });
    if (response.type === "opaqueredirect" || [401, 403].includes(response.status)) {
      throw new Error("Кабинет не разрешил запрос. Проверьте вход в Яндекс Пэй.");
    }
    if (!response.ok) {
      throw new Error(`Яндекс Пэй вернул HTTP ${response.status}.`);
    }
    try {
      return await response.json();
    } catch {
      throw new Error("Кабинет не вернул JSON. Проверьте, открывается ли история без повторного входа.");
    }
  }

  async function startExport() {
    if (running) {
      return;
    }
    if (!firstPage) {
      showNotice("Откройте историю, выберите Карту Пэй и период, дождитесь загрузки и нажмите кнопку ещё раз.", true);
      return;
    }
    running = true;
    showNotice("Загружаю историю Карты Пэй…");
    try {
      const records = await PayFeed.collect(firstPage, loadPage, (pages, count) => {
        showNotice(`Загружено страниц: ${pages}. Операций Карты Пэй: ${count}.`);
      });
      const csv = await PayFeed.toCsv(records);
      const started = await browser.runtime.sendMessage({ type: "pay-export:save", csv });
      if (!started) {
        throw new Error("Firefox не начал скачивание CSV.");
      }
      showNotice(`CSV сформирован. Операций Карты Пэй: ${records.length}.`, true);
    } catch (error) {
      showNotice(`Выгрузка прервана. ${error.message}`, true);
    } finally {
      running = false;
    }
  }

  browser.runtime.onMessage.addListener((message, sender) => {
    if (sender.id !== browser.runtime.id) {
      return;
    }
    if (message.type === "pay-export:request") {
      if (!running) {
        firstPage = message.request;
      }
      return;
    }
    if (message.type === "pay-export:start") {
      void startExport();
    }
  });
})();

/* Shared by the Firefox background page and the content script. */
globalThis.PayFeed = (() => {
  const origin = "https://bank.yandex.ru";
  const path = "/transactions/api/graphql";
  const operationName = "TransactionsFeedPfm";

  function firstPageRequest(details) {
    const url = new URL(details.url);
    const hash = url.searchParams.get("operationId");
    if (details.method !== "POST" || url.origin !== origin || url.pathname !== path ||
        !/^[a-f0-9]{64}$/.test(hash ?? "")) {
      return null;
    }

    const chunks = details.requestBody?.raw;
    if (!chunks?.length || chunks.some((chunk) => !chunk.bytes)) {
      return null;
    }
    const decoder = new TextDecoder();
    const text = chunks.map(({ bytes }) => decoder.decode(bytes, { stream: true })).join("") + decoder.decode();
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      return null;
    }

    const input = body?.variables?.input;
    const query = body?.extensions?.persistedQuery;
    if (body?.operationName !== operationName || query?.version !== 1 || query.sha256Hash !== hash ||
        !input || typeof input !== "object" || Array.isArray(input) || input.cursor) {
      return null;
    }
    return { path: url.pathname + url.search, body };
  }

  function readPage(response) {
    if (response?.errors?.length) {
      throw new Error("Яндекс Пэй вернул ошибку GraphQL. Проверьте, что история открывается в кабинете.");
    }
    const page = response?.data?.getTransactionsFeedPfm;
    if (!Array.isArray(page?.items) || !Object.hasOwn(page, "cursor") ||
        (page.cursor !== null && typeof page.cursor !== "string")) {
      throw new Error("Ответ Яндекс Пэй не содержит ожидаемую страницу истории.");
    }
    return page;
  }

  async function collect(request, loadPage, onProgress = () => {}) {
    const records = new Map();
    const cursors = new Set();
    const body = structuredClone(request.body);

    for (let pageNumber = 1; pageNumber <= 200; pageNumber += 1) {
      const page = readPage(await loadPage(request.path, body));
      for (const item of page.items) {
        if (item?.__typename !== "TransactionFeedOperation" || item.rightSubTitle !== "Карта Пэй") {
          continue;
        }
        if (typeof item.id !== "string" || !item.id || !Number.isFinite(Date.parse(item.date))) {
          throw new Error("В операции Карты Пэй отсутствует идентификатор или дата.");
        }
        records.set(item.id, item);
      }
      onProgress(pageNumber, records.size);
      if (page.cursor === null || page.cursor === "") {
        return [...records.values()].sort((left, right) => Date.parse(right.date) - Date.parse(left.date));
      }
      if (cursors.has(page.cursor)) {
        throw new Error("Яндекс Пэй повторил курсор. Полноту выгрузки подтвердить не удалось.");
      }
      cursors.add(page.cursor);
      body.variables.input.cursor = page.cursor;
    }
    throw new Error("Достигнут предел в 200 страниц. Выберите более короткий период.");
  }

  function csvText(value) {
    const text = String(value ?? "");
    const safeText = /^[\s\uFEFF]*[=+@-]|^[\t\r\n]/u.test(text) ? "'" + text : text;
    return '"' + safeText.replaceAll('"', '""') + '"';
  }

  async function toCsv(records) {
    const headers = ["date", "amount", "currency", "title", "category", "direction", "status", "id"];
    const encoder = new TextEncoder();
    const rows = await Promise.all(records.map(async (item) => {
      const money = item.amount?.money;
      if (typeof money?.amount !== "string" || !/^-?\d+(?:\.\d+)?$/.test(money.amount) ||
          typeof money.currency !== "string" || !/^[A-Z]{3}$/.test(money.currency)) {
        throw new Error("В операции Карты Пэй обнаружена сумма в неизвестном формате.");
      }
      const title = item.title?.plain ?? [
        item.title?.compound?.firstPart,
        item.title?.compound?.secondPart,
      ].filter(Boolean).join(" → ");
      const digest = await crypto.subtle.digest("SHA-256", encoder.encode(item.id));
      const idHash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
      return [
        csvText(item.date),
        money.amount,
        csvText(money.currency),
        csvText(title),
        csvText(item.description),
        csvText(item.direction),
        csvText(item.statusCode),
        csvText(idHash),
      ].join(",");
    }));
    return "\uFEFF" + [headers.join(","), ...rows].join("\r\n") + "\r\n";
  }

  return { origin, path, firstPageRequest, collect, toCsv };
})();

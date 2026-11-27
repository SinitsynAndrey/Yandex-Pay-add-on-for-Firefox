const assert = require("node:assert/strict");
const test = require("node:test");

require("../extension/feed.js");
const { firstPageRequest, collect, toCsv } = globalThis.PayFeed;
const hash = "a".repeat(64);
const url = `https://bank.yandex.ru/transactions/api/graphql?operationId=${hash}`;
const body = {
  operationName: "TransactionsFeedPfm",
  variables: { dailySpendingsEnabled: true, input: { categories: ["тестовый фильтр"] } },
  extensions: { persistedQuery: { version: 1, sha256Hash: hash } },
};

function details(payload = body, overrides = {}) {
  const encoded = new TextEncoder().encode(JSON.stringify(payload));
  const split = encoded.findIndex((byte) => byte >= 128) + 1;
  return {
    url,
    method: "POST",
    requestBody: { raw: [{ bytes: encoded.slice(0, split) }, { bytes: encoded.slice(split) }] },
    ...overrides,
  };
}

function record(id, overrides = {}) {
  return {
    __typename: "TransactionFeedOperation",
    id,
    rightSubTitle: "Карта Пэй",
    date: "2026-11-25T09:24:30.333Z",
    description: "Супермаркеты",
    title: { plain: 'Магазин, "Тест"' },
    direction: "DEBIT",
    statusCode: "CLEAR",
    amount: { money: { amount: "219.00", currency: "RUB" } },
    ...overrides,
  };
}

function page(items, cursor = null) {
  return { data: { getTransactionsFeedPfm: { items, cursor } } };
}

test("captures only the history operation and preserves its first-page filters", () => {
  assert.deepEqual(firstPageRequest(details()).body, body);
  assert.equal(firstPageRequest(details({ ...body, operationName: "SomethingElse" })), null);
  assert.equal(firstPageRequest(details(body, { url: url.replace(hash, "b".repeat(64)) })), null);
  assert.equal(firstPageRequest(details({
    ...body,
    variables: { input: { categories: [], cursor: "already-paginating" } },
  })), null);
});

test("follows successive cursors, keeps only Card rows and updates duplicate IDs", async () => {
  const resultPages = [
    page([record("1", { statusCode: "HOLD" }), record("savings", { rightSubTitle: "Счёт в Сейвах" })], "next"),
    page([record("1"), record("2", { date: "2026-11-24T11:23:45.000Z" })]),
  ];
  const seenCursors = [];
  const result = await collect(firstPageRequest(details()), async (path, payload) => {
    assert.equal(path, new URL(url).pathname + new URL(url).search);
    assert.deepEqual(payload.variables.input.categories, body.variables.input.categories);
    seenCursors.push(payload.variables.input.cursor);
    return resultPages.shift();
  });
  assert.deepEqual(seenCursors, [undefined, "next"]);
  assert.deepEqual(result.map(({ id, statusCode }) => [id, statusCode]), [["1", "CLEAR"], ["2", "CLEAR"]]);
});

test("stops instead of returning an incomplete or repeating result", async () => {
  const request = firstPageRequest(details());
  await assert.rejects(collect(request, async () => page([], "repeat")), /повторил курсор/);
  await assert.rejects(collect(request, async () => ({ errors: [{ message: "Access denied" }] })), /GraphQL/);
  await assert.rejects(collect(request, async () => ({ data: { getTransactionsFeedPfm: { items: [] } } })), /страницу/);
});

test("writes UTF-8 CSV with stable SHA-256 IDs, escaped labels and exact amounts", async () => {
  const records = [
    record("a"),
    record("b", { title: { plain: "=1+1" } }),
    record("c", { title: { compound: { firstPart: "А", secondPart: "Б" } } }),
  ];
  const csv = await toCsv(records);
  assert.ok(csv.startsWith("\uFEFFdate,amount,currency,title,category,direction,status,id\r\n"));
  assert.ok(csv.includes('219.00,"RUB","Магазин, ""Тест"""'));
  assert.ok(csv.includes('"\'=1+1"'));
  assert.ok(csv.includes('"А → Б"'));
  assert.ok(csv.includes(',"ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb"\r\n'));
  assert.doesNotMatch(csv, /,"[abc]"\r\n/);
  assert.equal(await toCsv(records), csv);
  await assert.rejects(toCsv([record("a", { amount: { money: null } })]), /неизвестном формате/);
});

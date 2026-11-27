# Notes for Mozilla Add-ons reviewers

This is an independent desktop Firefox extension for exporting the user's own Yandex Pay Card transaction history to a local CSV. It runs on Firefox 142 or newer. The ZIP contains the original JavaScript, JSON and CSS. There is no build or external dependency.

**Host permission.** The single permitted host is `https://bank.yandex.ru/*`. The `webRequest` listener observes the body of the history request made by the site. It checks the endpoint, method, operation name and matching persisted query ID. It keeps the most recent first-page request in the corresponding tab so that the export can reuse the selected filters.

**Network activity and consent.** Clicking the toolbar action on the history page runs history queries only against the bank's origin. Firefox attaches the current session automatically. The request can include the selected card identifier, date filters and pagination cursor. The manifest declares authentication and financial information to cover that exchange with the bank. The extension does not request a password or OTP, access the cookies API, or transmit the response, CSV or telemetry to the developer.

**Download permission.** The extension uses `downloads` to write a generated CSV from an extension-owned blob URL. It does not expose that URL to the bank page. The CSV is unencrypted and contains SHA-256 hashes in the `id` column. Private browsing is disabled.

## Functional verification

With a test account, sign in on the Yandex Pay website, open transaction history, select the Pay Card and a short period, then click the extension's toolbar action. The status appears on the history page and Firefox downloads a CSV. The extension reports an error if the session expires or a page fails.

To reproduce the workflow without a bank account, use the accompanying synthetic [Firefox smoke test](../tests/firefox-smoke.py). It stages an isolated test copy of the package that targets a loopback fixture. It runs Firefox with a temporary profile, serves two synthetic pages and verifies the downloaded CSV, selected filters, browser session handling and hashed identifiers. The fixture and test hook are outside the submitted ZIP.

```bash
python3 tests/firefox-smoke.py dist/yandex-pay-export-0.2.0.zip
```

The smoke test requires Firefox and geckodriver. The parser and CSV checks also run with `node --test tests/feed.test.cjs` from the project directory.

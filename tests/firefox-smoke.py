"""Exercise the packaged extension in Firefox against a synthetic loopback bank."""

import argparse
import contextlib
import csv
import hashlib
import http.server
import json
import pathlib
import socket
import subprocess
import tempfile
import threading
import time
import urllib.request
import zipfile

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("archive", type=pathlib.Path, help="ZIP from the release build")
release_archive = parser.parse_args().archive.resolve()
if not release_archive.is_file():
    parser.error("release ZIP does not exist")
bank_origin = "https://bank.yandex.ru"
seen = []
hash_value = "a" * 64
body = {
    "operationName": "TransactionsFeedPfm",
    "variables": {"input": {"categories": [], "sampleDateFilter": "fixture"}},
    "extensions": {"persistedQuery": {"version": 1, "sha256Hash": hash_value}},
}
api_path = f"/transactions/api/graphql?operationId={hash_value}"


class Bank(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def send_body(self, body, content_type, cookie=None, status=200):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        if cookie:
            self.send_header("Set-Cookie", cookie)
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        script = f"fetch('{api_path}', {{method: 'POST', headers: {{'Content-Type': 'application/json'}}, body: JSON.stringify({json.dumps(body)})}}).then(() => document.body.dataset.ready = 'yes')"
        self.send_body(
            f"<!doctype html><body><script>{script}</script>".encode(),
            "text/html",
            "fixture_session=yes; HttpOnly; SameSite=Lax",
        )

    def do_POST(self):
        payload = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        if self.path != api_path or self.headers.get("Cookie") != "fixture_session=yes":
            self.send_body(b"{}", "application/json", status=403)
            return
        current = payload["variables"]["input"]
        cursor = current.get("cursor")
        seen.append((cursor, current.get("sampleDateFilter")))
        index = 2 if cursor == "more" else 1
        item = {
            "__typename": "TransactionFeedOperation",
            "id": str(index),
            "rightSubTitle": "Карта Пэй",
            "date": f"2026-11-{26 - index}T10:00:00.000Z",
            "description": "Тест",
            "amount": {"money": {"amount": "10.50", "currency": "RUB"}},
            "title": {"plain": f"Магазин {index}"},
            "direction": "DEBIT",
            "statusCode": "CLEAR",
        }
        response = {
            "data": {
                "getTransactionsFeedPfm": {
                    "items": [item],
                    "cursor": None if index == 2 else "more",
                }
            }
        }
        self.send_body(json.dumps(response).encode(), "application/json")


def wait_until(predicate, duration=15):
    deadline = time.monotonic() + duration
    while time.monotonic() < deadline:
        result = predicate()
        if result:
            return result
        time.sleep(0.2)
    raise RuntimeError("Timed out waiting for browser")


def webdriver(path, method="GET", data=None):
    payload = None if data is None else json.dumps(data).encode()
    request = urllib.request.Request(
        f"http://127.0.0.1:{driver_port}{path}",
        method=method,
        data=payload,
        headers={"Content-Type": "application/json"},
    )
    with urllib.request.urlopen(request, timeout=30) as response:
        return json.load(response)["value"]


with contextlib.ExitStack() as stack:
    bank = stack.enter_context(http.server.ThreadingHTTPServer(("127.0.0.1", 0), Bank))
    threading.Thread(target=bank.serve_forever, daemon=True).start()
    stack.callback(bank.shutdown)
    fixture_origin = f"http://127.0.0.1:{bank.server_port}"
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        driver_port = probe.getsockname()[1]
    work = pathlib.Path(
        stack.enter_context(
            tempfile.TemporaryDirectory(
                prefix="browser-check-", dir=release_archive.parent
            )
        )
    )
    archive = work / "fixture.zip"
    with (
        zipfile.ZipFile(release_archive) as release,
        zipfile.ZipFile(archive, "w") as package,
    ):
        for name in release.namelist():
            if name.endswith("/"):
                continue
            value = (
                release.read(name).decode("utf-8").replace(bank_origin, fixture_origin)
            )
            if name == "manifest.json":
                # WebExtension match patterns select the host, independent of port.
                value = value.replace(fixture_origin, "http://127.0.0.1")
            if name == "background.js":
                value = value.replace(
                    "PayFeed.origin + PayFeed.path", '"http://127.0.0.1" + PayFeed.path'
                )
                value += """
browser.runtime.onMessage.addListener((message, sender) => {
  if (message.type === "fixture-click") { void exportFromTab(sender.tab); }
});
"""
            if name == "content.js":
                value += """
document.addEventListener("fixture-click", () => browser.runtime.sendMessage({ type: "fixture-click" }));
"""
            package.writestr(name, value)

    log = stack.enter_context((work / "driver.log").open("w"))
    driver = subprocess.Popen(
        ["geckodriver", "--port", str(driver_port)],
        stdout=log,
        stderr=subprocess.STDOUT,
    )
    try:

        def ready():
            if driver.poll() is not None:
                raise RuntimeError((work / "driver.log").read_text())
            try:
                return webdriver("/status")["ready"]
            except OSError:
                return False

        wait_until(ready)
        session = webdriver(
            "/session",
            "POST",
            {
                "capabilities": {
                    "alwaysMatch": {
                        "browserName": "firefox",
                        "moz:firefoxOptions": {
                            "args": ["-headless"],
                            "prefs": {
                                "browser.download.folderList": 2,
                                "browser.download.dir": str(work),
                                "browser.download.useDownloadDir": True,
                                "browser.helperApps.neverAsk.saveToDisk": "text/csv",
                            },
                        },
                    }
                }
            },
        )["sessionId"]
        prefix = f"/session/{session}"
        try:
            webdriver(
                prefix + "/moz/addon/install",
                "POST",
                {"path": str(archive), "temporary": True},
            )
            webdriver(prefix + "/url", "POST", {"url": fixture_origin + "/fixture"})

            def execute(script):
                return webdriver(
                    prefix + "/execute/sync", "POST", {"script": script, "args": []}
                )

            wait_until(lambda: execute("return document.body.dataset.ready === 'yes'"))
            execute("document.dispatchEvent(new Event('fixture-click'))")
            try:
                wait_until(
                    lambda: execute(
                        "return document.getElementById('pay-local-csv-notice')?.textContent.startsWith('CSV сформирован')"
                    )
                )
                exported = wait_until(
                    lambda: next(iter(work.glob("yandex-pay-*.csv")), None)
                )
            except RuntimeError:
                print(
                    "Notice:",
                    execute(
                        "return document.getElementById('pay-local-csv-notice')?.textContent ?? null"
                    ),
                    "Requests:",
                    seen,
                )
                raise
            with exported.open(encoding="utf-8-sig", newline="") as file:
                rows = list(csv.DictReader(file))
            expected_rows = [
                (
                    hashlib.sha256(str(index).encode()).hexdigest(),
                    "10.50",
                    f"Магазин {index}",
                )
                for index in (1, 2)
            ]
            assert [
                (row["id"], row["amount"], row["title"]) for row in rows
            ] == expected_rows, rows
            assert seen == [
                (None, "fixture"),
                (None, "fixture"),
                ("more", "fixture"),
            ], seen
            print(
                "Firefox: addon installed, native request captured, session cookie applied, two pages downloaded and CSV verified."
            )
        finally:
            webdriver(prefix, "DELETE")
    except Exception:
        print((work / "driver.log").read_text())
        raise
    finally:
        driver.terminate()
        driver.wait(timeout=10)

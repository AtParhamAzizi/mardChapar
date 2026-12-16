import json
import os
import socket
import sqlite3
import subprocess
import sys
import time
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import ProxyHandler, Request, build_opener


class WebDriverError(Exception):
    pass


HTTP = build_opener(ProxyHandler({}))
ELEMENT = "element-6066-11e4-a52e-4f735466cecf"


def request(method, path, body=None):
    data = json.dumps(body).encode() if body is not None else None
    req = Request(
        f"http://127.0.0.1:4444{path}", data, {"Content-Type": "application/json"}, method=method
    )
    try:
        with HTTP.open(req, timeout=25) as response:
            return json.load(response)["value"]
    except HTTPError as error:
        detail = json.load(error)["value"]
        if detail["error"] == "no such element":
            return None
        raise WebDriverError(f'{detail["error"]}: {detail["message"]}') from error


def wait_until(action, description="desktop state"):
    deadline = time.monotonic() + 12
    while time.monotonic() < deadline:
        value = action()
        if value:
            return value
        time.sleep(0.15)
    raise AssertionError(f"Timed out waiting for {description}")


def driver_ready():
    try:
        return request("GET", "/status").get("ready")
    except URLError:
        return False


class Desktop:
    def __enter__(self):
        session = request("POST", "/session", {
            "capabilities": {
                "alwaysMatch": {"tauri:options": {"application": sys.argv[1]}}
            },
        })
        self.path = f'/session/{session["sessionId"]}'
        return self

    def __exit__(self, *_):
        request("DELETE", self.path)

    def find(self, selector, strategy="css selector"):
        return request("POST", self.path + "/element", {"using": strategy, "value": selector})

    def click(self, selector, strategy="css selector"):
        element = wait_until(lambda: self.find(selector, strategy))
        request("POST", f'{self.path}/element/{element[ELEMENT]}/click', {})

    def button(self, text, scope=""):
        self.click(f'{scope}//button[normalize-space(.)="{text}"]', "xpath")

    def type(self, selector, text, clear=False):
        element = wait_until(lambda: self.find(selector))
        prefix = f'{self.path}/element/{element[ELEMENT]}'
        if clear:
            request("POST", prefix + "/clear", {})
        request("POST", prefix + "/value", {"text": text, "value": list(text)})

    def js(self, script):
        return request("POST", self.path + "/execute/sync", {"script": script, "args": []})

    def heading(self, name):
        wait_until(
            lambda: self.js("return document.querySelector('h1')?.textContent") == name,
            f"visible heading {name!r}",
        )

    def new_workspace(self, name):
        self.click(".sidebar-new")
        self.type("dialog input", name)
        self.button("Create workspace", "//dialog")


def run():
    assert {name for _, name in socket.if_nameindex()} == {"lo"}, "Network is not isolated"
    path = Path(os.environ["XDG_DATA_HOME"]) / "app.mardchapar.desktop" / "mardchapar.sqlite3"
    assert not path.exists()
    with subprocess.Popen(["tauri-driver"], env={**os.environ, "TAURI_WEBVIEW_AUTOMATION": "true"}) as driver:
        try:
            wait_until(driver_ready)
            with Desktop() as app:
                app.heading("Personal")
                assert app.js("return location.protocol") == "tauri:", "Frontend is using a dev server"
                assert path.is_file()

                app.new_workspace("Offline API")
                app.heading("Offline API")
                app.new_workspace(" offline API ")
                wait_until(lambda: app.find("dialog [role=alert]"))
                app.button("Cancel", "//dialog")

                app.click('[aria-label="Rename Offline API"]')
                app.type("dialog input", "Offline API v2", clear=True)
                app.button("Save name", "//dialog")
                app.heading("Offline API v2")

                app.new_workspace("Temporary")
                app.heading("Temporary")
                app.click('[aria-label="Delete Temporary"]')
                app.button("Delete workspace", "//dialog")
                app.heading("Personal")
                app.click("//li/button[.//strong[text()='Offline API v2']]", "xpath")
                app.heading("Offline API v2")

                app.click('[aria-label="Open guide search"]')
                app.heading("Offline guide")
                app.type('input[type="search"]', "SQLite database")
                wait_until(
                    lambda: app.js("return document.querySelectorAll('details').length") == 1,
                    "one guide result",
                )
                assert app.js("return document.querySelector('summary strong').textContent") == "Find your local data"
                app.click("details summary")
                assert app.js("return document.querySelector('details').open")

                app.button("Settings")
                app.button("White Crimson")
                wait_until(lambda: app.js("return getComputedStyle(document.documentElement).colorScheme") == "light")
                app.click('[aria-label="Light theme"]')
                wait_until(lambda: app.js("return getComputedStyle(document.documentElement).colorScheme") == "dark")
                assert app.find('.theme-option[aria-pressed="true"][type="button"] [data-palette="dark"]')
                app.click('[aria-label="Light theme"]')
                wait_until(lambda: app.js("return getComputedStyle(document.documentElement).colorScheme") == "light")

            with Desktop() as app:
                app.heading("Offline API v2")
                assert app.js("return document.documentElement.dataset.theme") == "light"
                assert app.js("return document.querySelectorAll('select option').length") == 2
                assert app.js("return getComputedStyle(document.querySelector('.desktop')).display") == "grid"

            with sqlite3.connect(path) as db:
                assert db.execute("PRAGMA integrity_check").fetchone() == ("ok",)
        finally:
            driver.terminate()
            driver.wait(timeout=10)
    print("PASS: bundled Linux desktop launched and relaunched with loopback only; workspace lifecycle, guide search and theme persisted.")


if __name__ == "__main__":
    run()

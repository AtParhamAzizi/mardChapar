import base64
import hashlib
import hmac
import json
import os
import socket
import sqlite3
import ssl
import subprocess
import sys
import threading
import time
from contextlib import contextmanager
from http.client import RemoteDisconnected
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qsl, quote, unquote, urlsplit
from urllib.request import ProxyHandler, Request, build_opener, parse_http_list, parse_keqv_list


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
        try:
            value = action()
        except WebDriverError as error:
            if not str(error).startswith("stale element reference:"):
                raise
            value = None
        if value:
            return value
        time.sleep(0.15)
    raise AssertionError(f"Timed out waiting for {description}")


def driver_ready():
    try:
        return request("GET", "/status").get("ready")
    except (URLError, RemoteDisconnected):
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

    def script_stage(self, stage):
        self.button("Scripts")
        self.button(stage)

    def request_tool(self, name):
        self.click(f'//*[@aria-label="Request tools tabs"]//*[@role="tab" and normalize-space(.)="{name}"]', "xpath")

    def type(self, selector, text, clear=False):
        element = wait_until(lambda: self.find(selector))
        prefix = f'{self.path}/element/{element[ELEMENT]}'
        if clear:
            request("POST", prefix + "/clear", {})
        if text:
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


def verify_intellisense(app):
    app.script_stage("Pre-request")
    editor = 'textarea[aria-label="Pre-request JavaScript"]'
    options = '[role="listbox"][aria-label="Completions"]'

    def listed():
        return app.js(f"return Array.from(document.querySelectorAll('{options} .code-completion-name'), item => item.textContent)")

    def selected():
        return app.js(f"""return document.querySelector('{options} [aria-selected="true"] .code-completion-name')?.textContent""")

    app.type(editor, "mc.", clear=True)
    wait_until(lambda: "setHeader" in listed(), "pre-request JavaScript completions")
    assert "environment" not in listed()
    first = selected()
    app.type(editor, "\ue015")
    wait_until(lambda: selected() != first, "keyboard completion selection")
    app.type(editor, "\ue013")
    wait_until(lambda: selected() == first, "reverse keyboard completion selection")
    app.type(editor, "\ue00c")
    wait_until(lambda: not listed(), "dismissed completion list")
    app.js(f"""document.querySelector('{editor}').dispatchEvent(
        new KeyboardEvent('keydown', {{code:'Space', key:' ', ctrlKey:true, bubbles:true, cancelable:true}}))""")
    wait_until(lambda: "setHeader" in listed(), "manually opened completion list")
    app.type(editor, "setvaria")
    wait_until(lambda: listed() == ["setvariable"], "filtered method completion")
    app.type(editor, "\ue003")
    wait_until(lambda: listed() == ["setvariable"], "updated completion after Backspace")
    app.type(editor, "\ue007")
    assert app.js(f"""const editor = document.querySelector('{editor}');
        return [editor.value, editor.selectionStart, editor.selectionEnd];""") == ["mc.setvariable", 14, 14]
    app.type(editor, 'mc.request.url = "{{', clear=True)
    wait_until(lambda: "$timestamp" in listed(), "dynamic request template completion")
    app.type(editor, "$time")
    wait_until(lambda: listed() == ["$timestamp"], "filtered dynamic completion")
    app.type(editor, "\ue004")
    assert app.js(f"return document.querySelector('{editor}').value") == 'mc.request.url = "{{$timestamp}}'
    app.type(editor, "mc.setvariable", clear=True)
    wait_until(lambda: listed() == ["setvariable"], "completion before hover")
    app.type(editor, "\ue00c")
    app.js(f"""const editor = document.querySelector('{editor}');
        const box = editor.getBoundingClientRect();
        editor.dispatchEvent(new MouseEvent('mousemove', {{bubbles:true, clientX:box.left+55, clientY:box.top+17}}));""")
    wait_until(lambda: app.js("return document.querySelector('.code-completion-detail[role=tooltip]')?.textContent?.includes('workspace session')"),
               "runtime method hover documentation")
    app.type(editor, "", clear=True)
    app.script_stage("Post-response")
    post = 'textarea[aria-label="Post-response JavaScript"]'
    app.type(post, "mc.response.", clear=True)
    wait_until(lambda: "json" in listed() and "status" in listed(), "post-response nested completions")
    assert "setHeader" not in listed()
    app.type(post, "", clear=True)


def editor_key(app, selector, key, options=""):
    app.js(f"""document.querySelector({json.dumps(selector)}).dispatchEvent(
        new KeyboardEvent('keydown', {{key:{json.dumps(key)}, bubbles:true, cancelable:true{options}}}))""")


def verify_phase3_editor(app, origin):
    app.button("HTTP client")
    app.button("New request")
    url = '[aria-label="Request URL"]'
    app.type(url, origin + "/{{missingValue}}")
    app.click(".url-variable-preview summary")
    assert "Missing" in app.js("return document.querySelector('.url-variable-preview').innerText")
    app.type(url, origin, clear=True)
    app.button("Body", "//div[@aria-label='Request sections']")
    app.click('//select[option[@value="json"]]/option[@value="json"]', "xpath")
    editor = 'textarea[aria-label="Request body"]'
    app.type(editor, '{"name":"Ada",}', clear=True)
    wait_until(lambda: app.js(f"return document.querySelector('{editor}')?.getAttribute('aria-invalid')") == "true",
               "invalid JSON diagnosed")
    app.type(editor, '{"name":"Ada","items":[1,2]}', clear=True)
    app.button("Format JSON")
    assert "\n  " in app.js(f"return document.querySelector('{editor}').value")
    editor_key(app, editor, "h", ", ctrlKey:true")
    app.type('[aria-label="Find text"]', "Ada")
    app.type('[aria-label="Replacement text"]', "Grace")
    app.button("Next", "//div[@aria-label='Find in editor']")
    app.button("Replace match")
    assert "Grace" in app.js(f"return document.querySelector('{editor}').value")
    editor_key(app, editor, "Escape")
    assert not app.js("return document.querySelector('.editor-find') !== null")
    app.button("Hide response")
    assert app.js("return document.querySelector('#workbench-response').hidden")
    app.button("Show response")
    assert not app.js("return document.querySelector('#workbench-response').hidden")
    app.button("Send")
    wait_until(lambda: app.find('.http-response-meta strong'), "edited request response")
    app.button("Timing", "//div[@aria-label='Response sections']")
    assert "Until response headers" in app.js("return document.querySelector('[aria-label=\"Measured request timing\"]').innerText")


def verify_saved_variables(origin, path):
    first = "persist_fixture"
    second = "unrevealed_fixture"
    first_value = "workspace-variable-Fixture"
    second_value = "second-variable-Fixture"

    def stored():
        with sqlite3.connect(path) as database:
            row = database.execute("SELECT values_json FROM workspace_variables WHERE workspace_id = ?", (workspace_id,)).fetchone()
        return json.loads(row[0]) if row else {}

    def show(app, name):
        app.click(f'[aria-label="Show value for {name}"]')

    with Desktop() as app:
        try:
            app.heading("HTTP client")
        except AssertionError:
            raise AssertionError(app.js("""return {
                heading: document.querySelector('h1')?.textContent,
                loading: document.querySelector('.workspace-notice [role=status], .workspace-notice[role=status]')?.textContent,
                failure: document.querySelector('.workspace-notice [role=alert], .startup [role=alert]')?.textContent
            }""")) from None
        app.button("Overview")
        app.new_workspace("Saved variable test")
        app.heading("Saved variable test")
        workspace_id = int(app.js("return document.querySelector('[aria-label=\"Active workspace\"]').value"))
        app.button("HTTP client")
        app.request_tool("Variables")
        for key, value in ((first, first_value), (second, second_value)):
            app.type('.http-editor input[maxlength="128"]', key)
            app.type('.http-editor input[type="password"]', value)
            app.button("Set variable")
        wait_until(lambda: stored().get(first) == first_value and stored().get(second) == second_value,
                   "both workspace values saved")
        assert first_value not in app.js("return document.querySelector('.http-variables').textContent")
        show(app, first)
        contents = app.js("return document.querySelector('.http-variables').textContent")
        assert first_value in contents and second_value not in contents
        app.click(f'[aria-label="Hide value for {first}"]')
        assert first_value not in app.js("return document.querySelector('.http-variables').textContent")
        show(app, first)

    with Desktop() as app:
        app.heading("HTTP client")
        app.request_tool("Variables")
        assert first_value not in app.js("return document.querySelector('.http-variables').textContent")
        show(app, first)
        assert first_value in app.js("return document.querySelector('.http-variables').textContent")
        app.type('[aria-label="Request URL"]', origin + "/{{" + first + "}}", clear=True)
        app.button("Send")
        wait_until(lambda: app.js("""return JSON.parse(
            document.querySelector('[aria-label="Response body"]')?.textContent || '{}').path""") == "/" + first_value,
            "a saved workspace variable resolves in a request after restart")
        app.click(f'[aria-label="Remove variable {first}"]')
        wait_until(lambda: first not in stored() and stored().get(second) == second_value, "removal saved")

    with Desktop() as app:
        app.heading("HTTP client")
        app.request_tool("Variables")
        assert not app.find(f'[aria-label="Show value for {first}"]')
        assert app.find(f'[aria-label="Show value for {second}"]')


def verify_script_workspace(app, origin):
    app.button("New request")
    app.type('[aria-label="Request URL"]', origin + "/script-workspace")
    app.script_stage("Pre-request")
    editor = 'textarea[aria-label="Pre-request JavaScript"]'
    layout = app.js("""
        const dock = document.querySelector('.request-tools').getBoundingClientRect();
        const editor = document.querySelector('.script-workspace .code-input').getBoundingClientRect();
        const tab = document.querySelector('.request-tools [role=tab]').getBoundingClientRect();
        return {dock: dock.toJSON(), editor: editor.toJSON(), tab: tab.toJSON(), width: innerWidth};
    """)
    assert layout["dock"]["left"] >= layout["editor"]["right"] and layout["editor"]["height"] >= 340, layout
    app.request_tool("Variables")
    app.type(editor, "const value=;", clear=True)
    wait_until(lambda: app.find('.script-issues button'), "syntax diagnostic with a location")
    app.click('.script-issues button')
    assert app.js("return document.activeElement.selectionStart") == len("const value=")
    app.type(editor, 'const value=1+2; console.log("pre stage",value);', clear=True)
    app.button("Format JavaScript")
    wait_until(lambda: app.js(f"return document.querySelector({json.dumps(editor)}).value.includes('value = 1 + 2')"),
               "formatted JavaScript")
    formatted = app.js(f"return document.querySelector({json.dumps(editor)}).value")
    app.js(f"const field = document.querySelector({json.dumps(editor)}); field.setSelectionRange(field.value.length, field.value.length);")
    editor_key(app, editor, "/", ", ctrlKey:true")
    wait_until(lambda: app.js(f"return document.querySelector({json.dumps(editor)}).value.startsWith('//')"),
               "line commented with the editor shortcut")
    editor_key(app, editor, "/", ", ctrlKey:true")
    wait_until(lambda: app.js(f"return document.querySelector({json.dumps(editor)}).value") == formatted,
               "line uncommented with the editor shortcut")
    app.script_stage("Post-response")
    app.type('textarea[aria-label="Post-response JavaScript"]', (
        'console.log("post stage"); mc.test("HTTP response", () => mc.response.status === 200); '
        'mc.test("Example failure", () => false);'
    ))
    editor_key(app, '.request-tools [role="tab"][aria-selected="true"]', "ArrowRight")
    assert app.js("return document.activeElement.textContent.trim()") == "Console Logs"
    app.button("Send")
    wait_until(lambda: "post stage" in (app.js("return document.querySelector('.request-tools [role=tabpanel]:not([hidden])')?.textContent") or ""),
               "console output from the post-response hook")
    logs = app.js("return [...document.querySelectorAll('.request-tools pre')].map(item => item.textContent)")
    assert len(logs) == 2 and "pre stage" in logs[0] and "3" in logs[0] and "post stage" in logs[1]
    editor_key(app, '.request-tools [role="tab"][aria-selected="true"]', "End")
    assert app.js("return document.activeElement.textContent.trim()") == "Tests"
    assert app.js("return [...document.querySelectorAll('.http-tests strong')].map(item => item.textContent)") == ["PASS", "FAIL"]
    app.click('[aria-label="Hide request tools"]')
    assert not app.find('.request-tools')
    app.button("1/2 tests passed", "//div[@class='http-response-meta']")
    assert app.js("return document.activeElement.textContent.trim()") == "Tests"


class EchoHandler(BaseHTTPRequestHandler):
    def do_POST(self):
        self.echo()

    def do_GET(self):
        self.echo()

    def echo(self):
        body = self.rfile.read(int(self.headers.get("Content-Length", "0")))
        if self.path.partition("?")[0] == "/digest":
            self.digest(body)
            return
        if self.path.startswith("/oauth/"):
            self.oauth(body)
            return
        if self.path == "/response-tools":
            data = json.dumps({"message": "a+b A+B axb", "sentCookie": self.headers.get("Cookie"),
                               "items": [{"name": "<b>plain text</b>", "count": 2}, {"name": "Second"}]}).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Set-Cookie", "demo=one==; Path=/; HttpOnly")
            self.send_header("Set-Cookie", "demo=two; Path=/settings; Expires=Wed, 21 Oct 2037 07:28:00 GMT")
            self.end_headers()
            self.wfile.write(data)
            return
        if self.path.startswith("/signing/"):
            mode = urlsplit(self.path).path.rsplit("/", 1)[-1]
            if mode == "hawk":
                allowed = self.verify_hawk(body)
            elif mode == "edgegrid":
                allowed = self.verify_edgegrid(body)
            elif mode == "asap":
                allowed = self.verify_asap()
            else:
                allowed = self.verify_sigv4(body)
            data = json.dumps({"verified": mode if allowed else None}).encode()
            self.send_response(200 if allowed else 401)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(data)
            return
        data = json.dumps({
            "method": self.command, "path": self.path, "body": body.decode(errors="replace"),
            "hex": body.hex(), "contentType": self.headers.get("Content-Type"),
            "marker": self.headers.get("X-Demo"),
            "tags": self.headers.get_all("X-Tag") or [],
        }).encode()
        if self.path == "/auth":
            data = json.dumps({"authorization": self.headers.get("Authorization")}).encode()
        elif self.path.partition("?")[0] == "/api-key":
            data = json.dumps({"path": self.path, "key": self.headers.get("X-API-Key")}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def verify_edgegrid(self, body):
        auth = self.headers.get("Authorization", "")
        prefix, separator, signature = auth.partition("signature=")
        if not separator or not prefix.startswith("EG1-HMAC-SHA256 "):
            return False
        fields = dict(field.split("=", 1) for field in prefix.split(" ", 1)[1].rstrip(";").split(";"))
        if (fields.get("client_token"), fields.get("access_token")) != ("demo-client", "demo-access"):
            return False
        time.strptime(fields["timestamp"], "%Y%m%dT%H:%M:%S+0000")
        digest = base64.b64encode(hashlib.sha256(body[:131072]).digest()).decode()
        canonical = "\t".join([self.command, "http", self.headers["Host"], self.path, "", digest, prefix])
        key = base64.b64encode(hmac.digest(b"demo-edge-secret", fields["timestamp"].encode(), "sha256"))
        expected = base64.b64encode(hmac.digest(key, canonical.encode(), "sha256")).decode()
        return hmac.compare_digest(signature, expected)

    def verify_asap(self):
        auth = self.headers.get("Authorization", "")
        if not auth.startswith("Bearer "):
            return False
        header, payload, signature = auth.removeprefix("Bearer ").split(".")

        def decode(segment):
            return base64.urlsafe_b64decode(segment + "=" * (-len(segment) % 4))

        if json.loads(decode(header)) != {"alg": "RS256", "typ": "JWT", "kid": "test-key"}:
            return False
        claims = json.loads(decode(payload))
        if (claims["iss"], claims["aud"], claims["sub"]) != ("test-issuer", "test-api", "test-issuer"):
            return False
        if abs(claims["iat"] - time.time()) > 30 or claims["exp"] - claims["iat"] != 3600 or not claims["jti"]:
            return False
        with TemporaryDirectory() as directory:
            signature_path = Path(directory, "signature")
            signature_path.write_bytes(decode(signature))
            result = subprocess.run(
                ["openssl", "dgst", "-sha256", "-verify", self.asap_public_key, "-signature", signature_path],
                input=f"{header}.{payload}".encode(), capture_output=True,
            )
        return result.returncode == 0

    def verify_hawk(self, body):
        auth = self.headers.get("Authorization", "")
        if not auth.startswith("Hawk "):
            return False
        fields = parse_keqv_list(parse_http_list(auth.removeprefix("Hawk ")))
        media_type = self.headers["Content-Type"].partition(";")[0].lower()
        payload = b"hawk.1.payload\n" + media_type.encode() + b"\n" + body + b"\n"
        payload_hash = base64.b64encode(hashlib.sha256(payload).digest()).decode()
        host, _, port = self.headers["Host"].partition(":")
        normalized = "\n".join(("hawk.1.header", fields["ts"], fields["nonce"], self.command,
                                self.path, host, port, payload_hash, "", ""))
        mac = base64.b64encode(hmac.digest(b"fixture-hawk-key", normalized.encode(), "sha256")).decode()
        return fields.get("id") == "fixture-hawk" and fields.get("hash") == payload_hash and fields.get("mac") == mac

    def verify_sigv4(self, body):
        auth = self.headers.get("Authorization", "")
        if not auth.startswith("AWS4-HMAC-SHA256 "):
            return False
        fields = parse_keqv_list(parse_http_list(auth.removeprefix("AWS4-HMAC-SHA256 ")))
        timestamp = self.headers["X-Amz-Date"]
        date = timestamp[:8]
        scope = f"{date}/us-east-1/s3/aws4_request"
        names = fields["SignedHeaders"]
        headers = "".join(f"{name}:{self.headers[name].strip()}\n" for name in names.split(";"))
        path = urlsplit(self.path)
        payload_hash = hashlib.sha256(body).hexdigest()
        canonical = "\n".join((self.command, path.path, path.query, headers, names, payload_hash))
        string_to_sign = "\n".join(("AWS4-HMAC-SHA256", timestamp, scope,
                                    hashlib.sha256(canonical.encode()).hexdigest()))
        key = b"AWS4fixture-aws-secret"
        for label in (date, "us-east-1", "s3", "aws4_request"):
            key = hmac.digest(key, label.encode(), "sha256")
        signature = hmac.digest(key, string_to_sign.encode(), "sha256").hex()
        return (
            fields.get("Credential") == f"FIXTUREACCESS/{scope}"
            and self.headers.get("X-Amz-Content-Sha256") == payload_hash
            and self.headers.get("X-Amz-Security-Token") == "fixture-aws-token"
            and "x-amz-security-token" in names.split(";")
            and fields.get("Signature") == signature
        )

    def digest(self, body):
        realm, nonce = "local, fixture", "offline-nonce"
        username, password = "fixture-user", "fixture-password"
        scheme, _, fields = (self.headers.get("Authorization") or "").partition(" ")
        values = parse_keqv_list(parse_http_list(fields)) if scheme == "Digest" else {}

        def hash_text(value):
            return hashlib.sha256(value.encode()).hexdigest()

        identity = hash_text(f"{username}:{realm}:{password}")
        target = hash_text(f"{self.command}:{self.path}")
        cnonce = values.get("cnonce")
        expected = hash_text(f"{identity}:{nonce}:00000001:{cnonce}:auth:{target}")
        authenticated = (
            cnonce and values.get("username") == username and values.get("realm") == realm
            and values.get("nonce") == nonce and values.get("uri") == self.path
            and values.get("opaque") == "fixture, opaque" and values.get("qop") == "auth"
            and values.get("nc") == "00000001" and values.get("response") == expected
        )
        self.send_response(200 if authenticated else 401)
        self.send_header("Content-Type", "application/json")
        if not authenticated:
            self.send_header("WWW-Authenticate", 'Basic realm="fallback"')
            self.send_header("WWW-Authenticate",
                             f'Digest realm="{realm}", nonce="{nonce}", algorithm=SHA-256, qop="auth", opaque="fixture, opaque"')
        self.end_headers()
        self.wfile.write(json.dumps({"authenticated": bool(authenticated), "body": body.decode()}).encode())

    def oauth(self, body):
        url = urlsplit(self.path)
        auth = self.headers.get("Authorization", "")
        result = {"authenticated": False}
        if url.path == "/oauth/token":
            credentials = b"fixture-client:fixture-client-secret"
            expected = "Basic " + base64.b64encode(credentials).decode()
            allowed = auth == expected and dict(parse_qsl(body.decode())) == {
                "grant_type": "client_credentials", "scope": "demo:read",
            }
            if allowed:
                result = {"access_token": "loopback-token", "token_type": "Bearer"}
        elif url.path == "/oauth/client":
            allowed = auth == "Bearer loopback-token"
            result = {"authenticated": allowed, "flow": "oauth2"}
        else:
            fields = {name: unquote(value) for name, value in
                      parse_keqv_list(parse_http_list(auth.removeprefix("OAuth "))).items()}
            provided = fields.pop("oauth_signature", "")
            def encode(value):
                return quote(value, safe="~")

            params = sorted((encode(name), encode(value)) for name, value in
                            [*fields.items(), *parse_qsl(url.query)])
            canonical = "&".join(f"{name}={value}" for name, value in params)
            target = f"http://{self.headers['Host']}{url.path}"
            message = "&".join((self.command, encode(target), encode(canonical)))
            signature = base64.b64encode(
                hmac.digest(b"fixture-key-secret&fixture-token-secret", message.encode(), "sha1")
            ).decode()
            allowed = (
                auth.startswith("OAuth ") and fields.get("oauth_consumer_key") == "fixture-key"
                and fields.get("oauth_token") == "fixture-token"
                and fields.get("oauth_signature_method") == "HMAC-SHA1"
                and hmac.compare_digest(provided, signature)
            )
            result = {"authenticated": allowed, "flow": "oauth1"}
        self.send_response(200 if allowed else 401)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps(result).encode())


@contextmanager
def echo_server(tls=None):
    with ThreadingHTTPServer(("127.0.0.1", 0), EchoHandler) as server:
        if tls is not None:
            server.socket = tls.wrap_socket(server.socket, server_side=True)
        worker = threading.Thread(target=server.serve_forever, daemon=True)
        worker.start()
        try:
            yield f"https://localhost:{server.server_port}" if tls else f"http://127.0.0.1:{server.server_port}"
        finally:
            server.shutdown()
            worker.join(timeout=3)


def verify_http(app):
    with echo_server() as origin:
        app.heading("HTTP client")
        app.type('[aria-label="Request URL"]', origin + "/{{route}}")
        app.script_stage("Pre-request")
        app.type('[aria-label="Pre-request JavaScript"]', (
            'mc.setvariable("route", "hello"); mc.setHeader("X-Demo", "loopback"); '
            'mc.request.method = "POST"; mc.request.bodyMode = "text"; mc.request.body = "payload"; '
            'mc.request.headers.push({name: "X-Tag", value: "first"}, {name: "X-Tag", value: ""});'
        ))
        app.script_stage("Post-response")
        app.type('[aria-label="Post-response JavaScript"]', (
            'mc.test("Echo received", () => mc.response.status === 200 && '
            'mc.response.json().method === "POST" && mc.response.json().body === "payload"); '
            'mc.setvariable("from_echo", mc.response.json().marker);'
        ))
        app.button("Code")
        app.button("Generate cURL")
        def preview_ready():
            error = app.js("return document.querySelector('.http-editor [role=alert]')?.textContent")
            assert not error, error
            return app.find('[aria-label="cURL command"]')

        wait_until(preview_ready, "generated cURL preview")
        command = app.js('return document.querySelector("textarea[readonly]").value')
        assert "--request 'POST'" in command and "--header 'x-demo: loopback'" in command
        app.button("Copy cURL")
        wait_until(lambda: app.js(
            "return document.querySelector('.http-editor [role=status]')?.textContent"
        ) == "Copied cURL command.", "copy confirmation")
        echoed = subprocess.check_output(["/bin/sh", "-c", command], timeout=5)
        expected = {
            "method": "POST", "path": "/hello", "body": "payload", "marker": "loopback",
            "hex": b"payload".hex(), "contentType": "text/plain; charset=utf-8", "tags": ["first", ""],
        }
        assert json.loads(echoed) == expected
        verify_native_snippets(app, expected)
        app.request_tool("Variables")
        assert "No session variables yet." in app.js("return document.querySelector('.request-tools').textContent")
        app.button("Send")
        wait_until(lambda: app.find('[aria-label="Response body"]'), "loopback response")
        assert '"/hello"' in app.js('return document.querySelector("[aria-label=\'Response body\']").textContent')
        app.request_tool("Tests")
        wait_until(lambda: app.js("return document.querySelector('.http-tests strong')?.textContent") == "PASS",
                   "post-response test passing")
        app.request_tool("Variables")
        assert "{{from_echo}}" in app.js("return document.querySelector('.http-variables').textContent")
        app.script_stage("Pre-request")
        app.type('[aria-label="Pre-request JavaScript"]', 'mc.assert(mc.getvariable("from_echo") === "loopback");', clear=True)
        app.script_stage("Post-response")
        app.type('[aria-label="Post-response JavaScript"]', 'mc.test("Chained request", () => mc.response.json().path === "/loopback");', clear=True)
        assert app.js('return document.querySelector(\'textarea[aria-label="Post-response JavaScript"]\').value') == (
            'mc.test("Chained request", () => mc.response.json().path === "/loopback");'
        ), "post-response editor did not replace its previous value"
        app.type('[aria-label="Request URL"]', origin + "/{{from_echo}}", clear=True)
        app.request_tool("Tests")
        app.button("Send")
        try:
            wait_until(lambda: app.js("return document.querySelector('.http-tests li')?.textContent") == "PASSChained request",
                       "second request using a variable from the first response")
        except AssertionError:
            raise AssertionError(app.js("""return {
                panel: document.querySelector('[aria-label="Request tools tabs"] [aria-selected=true]')?.textContent,
                reports: Array.from(document.querySelectorAll('.http-tests li'), row => row.textContent),
                failure: document.querySelector('.request-error [role=alert] strong')?.textContent,
            }""")) from None


def save_quick_start(app, origin):
    app.button("New request")
    app.type('[aria-label="Request URL"]', origin.removeprefix("http://") + "/quick/:name")
    app.button("Path")
    app.button("Add row")
    app.type('[aria-label="Path parameters name 1"]', "name")
    app.type('[aria-label="Path parameters value 1"]', "Ada/Bea")
    app.button("Settings", "//div[@aria-label='Request sections']")
    app.js("""
        const version = document.querySelector('.http-editor select');
        version.value = 'http1';
        version.dispatchEvent(new Event('change', { bubbles: true }));
    """)
    app.button("Send")
    wait_until(lambda: app.find('[aria-label="Response body"]'), "first quick start response")
    assert "/quick/Ada%2FBea" in app.js("""return document.querySelector('[aria-label="Response body"]').textContent""")
    app.button("Save request")
    app.type('dialog input[name="request-name"]', "Local greeting")
    app.type('dialog input[name="collection-name"]', "Getting started")
    app.button("Save request", "//dialog")
    wait_until(lambda: app.js("return document.querySelector('.http-saved-label')?.textContent") == "Local greeting · Saved locally")
    app.script_stage("Post-response")
    app.type('[aria-label="Post-response JavaScript"]',
             'mc.assert(mc.response.json().path === "/quick/Ada%2FBea", "Expected an encoded path");')
    app.button("Insert status 200 test")
    app.button("Send")
    verify_status_test(app, "inserted status test passing")
    app.js("document.querySelector('.main-scroll').scrollTop = 0")
    app.button("Save request")
    app.button("Save request", "//dialog")
    wait_until(lambda: app.js("return document.querySelector('.http-saved-label')?.textContent") == "Local greeting · Saved locally")


def reopen_quick_start(app, origin):
    app.click('[aria-label="Open command palette"]')
    app.type('[aria-label="Search commands"]', "local greet")
    wait_until(lambda: app.js("return document.querySelector('[role=option][aria-selected=true]')?.textContent?.includes('Local greeting')"),
               "saved request in local search")
    app.type('[aria-label="Search commands"]', "\ue007")
    app.heading("HTTP client")
    assert app.js("""return document.querySelector('[aria-label="Request URL"]').value""") == origin.removeprefix("http://") + "/quick/:name"
    app.button("Path")
    assert app.js("""return document.querySelector('[aria-label="Path parameters value 1"]').value""") == "Ada/Bea"
    app.button("Settings", "//div[@aria-label='Request sections']")
    assert app.js("return document.querySelector('.http-editor select').value") == "http1"
    app.button("Code")
    app.button("Generate cURL")
    preview = '[aria-label="cURL command"]'
    wait_until(lambda: app.find(preview), "cURL with saved request settings")
    assert "--http1.1" in app.js("return document.querySelector(" + json.dumps(preview) + ").value")
    app.script_stage("Post-response")
    assert 'mc.test("Status is 200"' in app.js("""return document.querySelector('[aria-label="Post-response JavaScript"]').value""")
    app.button("Send")
    verify_status_test(app, "saved status test passing after relaunch")


def verify_status_test(app, description):
    wait_until(lambda: "1/1 tests passed" in (
        app.js("return document.querySelector('.http-response-meta')?.textContent") or ""
    ), description)
    app.button("1/1 tests passed", "//div[@class='http-response-meta']")
    wait_until(lambda: app.js("return document.querySelector('.http-tests li')?.textContent") == "PASSStatus is 200",
               "passing assertion in the Tests sidebar")


def verify_local_api(app):
    app.heading("Settings")
    assert app.find("#local-api-title"), "The settings page does not contain the Local API card"
    wait_until(lambda: app.js("return document.querySelector('.setting-api-status')?.textContent") not in (None, "Checking status…"),
               "Local API status")
    assert app.js("return document.querySelector('.setting-api-status').textContent") == "Stopped", app.js(
        "return document.querySelector('#local-api-title').parentElement.innerText"
    )
    app.button("Start local API")
    app.button("Show API key")
    base_url = app.js("return document.querySelector('.setting-api-fields input').value")
    key = app.js("""return document.querySelector('input[aria-label="API key"]').value""")
    assert base_url.startswith("http://127.0.0.1:") and len(key) == 64

    def get(path):
        with HTTP.open(Request(base_url + path, headers={"X-API-Key": key}), timeout=5) as response:
            return json.load(response)

    try:
        HTTP.open(base_url + "/workspaces", timeout=5)
        raise AssertionError("Local API allowed an unauthenticated request")
    except HTTPError as error:
        assert error.code == 401
        error.close()
    workspaces = get("/workspaces")["items"]
    personal = next(workspace["id"] for workspace in workspaces if workspace["name"] == "Personal")
    collections = get(f"/workspaces/{personal}/collections")["items"]
    example = next(collection["id"] for collection in collections if collection["name"] == "Getting started")
    items = get(f"/workspaces/{personal}/collections/{example}/requests")["items"]
    assert len(items) == 1 and items[0]["name"] == "Local greeting" and items[0]["method"] == "GET"
    assert set(items[0]) == {"id", "name", "method"}
    catalog = get(
        f"/api-catalog/discovery-services?workspaceId={personal}&search=GETTING%20STARTED&limit=1"
    )
    assert catalog["meta"] == {"total": 1, "nextCursor": None}, catalog
    service, = catalog["data"]
    assert service["id"] == f"collection:{example}" and service["name"] == "Getting started"
    assert service["endpointsCount"] == len(items) and service["discoverySource"] == "local_collection"
    metadata = get("/analytics-metadata?resources=workspace&metrics=api_calls&include=parameters%2Cresponse")
    resource, = metadata["data"]["resources"]
    metric, = resource["metrics"]
    assert resource["resource"] == "workspace" and metric["metric"] == "api_calls"
    assert metric["parameters"]["view"]["allowed_values"] == ["summary", "trend"]
    analytics = get(f"/analytics?resource=workspace&metrics=api_calls&workspaceId={personal}")["data"]["summary"]
    assert analytics["schema"] == metric["response"]["summary"]["schema"]
    assert analytics["rows"][0][0:2] == [4, 0], analytics

    app.button("Stop local API")
    wait_until(lambda: app.js("return document.querySelector('.setting-api-status')?.textContent") == "Stopped")
    try:
        get("/workspaces")
        raise AssertionError("Local API still accepts connections after Stop")
    except HTTPError:
        raise
    except URLError:
        pass


def start_analytics(app):
    app.button("Analytics")
    app.heading("Analytics")
    app.button("Start recording")
    wait_until(lambda: app.find("//button[normalize-space(.)='Stop recording']", "xpath"), "recording enabled")
    app.button("HTTP client")
    app.heading("HTTP client")


def verify_analytics(app):
    app.js("""document.querySelector('.main-scroll').scrollTop = 0""")
    app.button("Analytics")
    app.heading("Analytics")
    wait_until(lambda: app.js("""return document.querySelector('[data-metric="calls"]')?.textContent""") == "5",
               "five recorded calls after relaunch")
    app.button("Stop recording")
    wait_until(lambda: app.find("//button[normalize-space(.)='Start recording']", "xpath"), "recording stopped")
    app.js("""document.querySelector('.analytics-clear').scrollIntoView({block: 'center'})""")
    app.button("Clear analytics…")
    app.button("Clear all analytics")
    wait_until(lambda: app.js("""return document.querySelector('[data-metric="calls"]')?.textContent""") == "0",
               "workspace analytics cleared")


def verify_test_file(app, origin):
    app.button("HTTP client")
    app.heading("HTTP client")
    app.button("New request")
    app.type('[aria-label="Request URL"]', origin + "/fixture")
    app.js("""
        const method = document.querySelector('[aria-label="HTTP method"]');
        method.value = 'POST';
        method.dispatchEvent(new Event('change', { bubbles: true }));
    """)
    app.button("Headers")
    app.button("Add row")
    app.type('[aria-label="Headers name 1"]', "X-Demo")
    app.type('[aria-label="Headers value 1"]', "disabled")
    app.click('[aria-label="Include header 1: X-Demo"]')
    app.button("Body")
    app.js("""
        const format = document.querySelector('.http-editor select');
        format.value = 'binary';
        format.dispatchEvent(new Event('change', { bubbles: true }));
    """)
    with TemporaryDirectory() as directory:
        fixture = Path(directory) / "test data.bin"
        payload = bytes([0, 255, 13, 10, 128])
        fixture.write_bytes(payload)
        app.type('input[type="file"]', str(fixture))
        wait_until(lambda: fixture.name in (app.js("return document.querySelector('.http-file-name')?.textContent") or ""),
                   "selected test file")
        app.button("Send")
        wait_until(lambda: app.find('[aria-label="Response body"]'), "test file response")
        observed = json.loads(app.js("""return document.querySelector('[aria-label="Response body"]').textContent"""))
        assert observed["method"] == "POST" and observed["hex"] == payload.hex(), observed
        assert observed["marker"] is None and observed["contentType"] == "application/octet-stream", observed
        app.button("Code")
        app.button("Generate cURL")
        selector = '[aria-label="cURL command"]'
        wait_until(lambda: app.find(selector), "binary cURL command")
        command = app.js("return document.querySelector(" + json.dumps(selector) + ").value")
        replay = subprocess.run(["bash", "-c", command], check=True, capture_output=True,
                                env={**os.environ, "MARDCHAPAR_TEST_FILE": str(fixture)})
        assert json.loads(replay.stdout) == observed
        verify_native_snippets(app, observed, fixture)


def verify_native_snippets(app, expected, fixture=None):
    for language, option, command in [("Python", "python", [sys.executable, "-"]), ("Node.js", "node", ["node", "-"])]:
        app.js(f"""
            const select = document.querySelector('.http-editor select');
            select.value = {json.dumps(option)};
            select.dispatchEvent(new Event('change', {{ bubbles: true }}));
        """)
        assert not app.find(".http-editor textarea[readonly]"), "Previous snippet is still visible"
        app.button(f"Generate {language}")
        selector = f'[aria-label="{language} snippet"]'
        wait_until(lambda: app.find(selector), f"generated {language} snippet")
        snippet = app.js("return document.querySelector(" + json.dumps(selector) + ").value")
        env = os.environ.copy()
        if fixture is not None:
            env["MARDCHAPAR_TEST_FILE"] = str(fixture)
        replay = subprocess.run(command, input=snippet.encode(), capture_output=True, env=env, timeout=5)
        assert replay.returncode == 0, replay.stderr.decode(errors="replace")
        assert json.loads(replay.stdout) == expected, replay.stdout


def verify_tls_authorization(app):
    with TemporaryDirectory() as directory:
        def openssl(*args):
            subprocess.run(["openssl", *args], cwd=directory, check=True, capture_output=True)

        openssl("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=mardChapar Test CA",
                "-addext", "basicConstraints=critical,CA:TRUE", "-keyout", "ca.key", "-out", "ca.pem")
        openssl("req", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=localhost", "-keyout", "server.key", "-out", "server.csr")
        (Path(directory) / "server.ext").write_text("subjectAltName=DNS:localhost\nextendedKeyUsage=serverAuth\n")
        openssl("x509", "-req", "-in", "server.csr", "-CA", "ca.pem", "-CAkey", "ca.key", "-CAcreateserial",
                "-days", "1", "-extfile", "server.ext", "-out", "server.pem")
        tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        tls.load_cert_chain(Path(directory) / "server.pem", Path(directory) / "server.key")
        with echo_server(tls) as origin:
            app.button("New request")
            url = '[aria-label="Request URL"]'
            app.type(url, origin + "/auth")
            app.request_tool("Variables")
            app.type('.request-tools input[maxlength="128"]', "smoke-token")
            app.type('.request-tools input[type="password"]', "local-fixture-token")
            app.button("Set variable")
            app.button("Authorization")
            app.js("""
                const auth = document.querySelector('.http-editor select');
                auth.value = 'bearer';
                auth.dispatchEvent(new Event('change', { bubbles: true }));
            """)
            app.type(".http-editor input", "smoke-token")

            def verify_rejected(description):
                app.button("Send")
                wait_until(lambda: "TLS certificate" in (app.js("return document.querySelector('.request-error [role=alert]')?.textContent") or ""), description)
                assert not app.find('[aria-label="Response body"]')

            verify_rejected("private CA rejected before selection")
            app.button("Settings", "//div[@aria-label='Request sections']")
            app.type('[aria-label="CA certificate file"]', str(Path(directory) / "ca.pem"))
            wait_until(lambda: app.find(".http-file-name"), "selected CA certificate")
            app.button("Send")
            wait_until(lambda: app.find('[aria-label="Response body"]'), "HTTPS with custom CA")
            observed = json.loads(app.js("""return document.querySelector('[aria-label="Response body"]').textContent"""))
            assert observed == {"authorization": "Bearer local-fixture-token"}
            app.type(url, origin.replace("localhost", "127.0.0.1") + "/auth", clear=True)
            verify_rejected("mismatched HTTPS hostname rejected")
            app.button("Remove CA file")
            app.type(url, origin + "/auth", clear=True)
            verify_rejected("private CA rejected after removal")


def verify_api_key(app, origin):
    app.button("New request")
    app.type('[aria-label="Request URL"]', origin + "/api-key")
    app.request_tool("Variables")
    app.type('.request-tools input[maxlength="128"]', "service-key")
    app.type('.request-tools input[type="password"]', "fixture+key")
    app.button("Set variable")
    app.button("Authorization")
    app.js("""
        const auth = document.querySelector('.http-editor select');
        auth.value = 'apiKey';
        auth.dispatchEvent(new Event('change', { bubbles: true }));
    """)
    app.type('.http-editor input[placeholder="X-API-Key"]', "X-API-Key")
    app.type(".http-editor label:last-child input", "service-key")

    def check_response(expected):
        app.button("Send")
        def matches_response():
            body = app.js("""return document.querySelector('[aria-label="Response body"]')?.textContent""")
            return body and json.loads(body) == expected

        wait_until(matches_response, "API key placed as configured")

    check_response({"path": "/api-key", "key": "fixture+key"})
    app.js("""
        const location = document.querySelectorAll('.http-editor select')[1];
        location.value = 'query';
        location.dispatchEvent(new Event('change', { bubbles: true }));
    """)
    app.type('.http-editor input[placeholder="api_key"]', "api_key", clear=True)
    check_response({"path": "/api-key?api_key=fixture%2Bkey", "key": None})


def verify_digest(app, origin):
    app.button("New request")
    app.type('[aria-label="Request URL"]', origin + "/digest?term=a%2Bb")
    app.js("""
        const method = document.querySelector('[aria-label="HTTP method"]');
        method.value = 'POST';
        method.dispatchEvent(new Event('change', { bubbles: true }));
    """)
    app.request_tool("Variables")
    credentials = {"digest-user": "fixture-user", "digest-secret": "fixture-password"}
    for name, value in credentials.items():
        app.type('.request-tools input[maxlength="128"]', name)
        app.type('.request-tools input[type="password"]', value)
        app.button("Set variable")
    app.button("Authorization")
    app.js("""
        const auth = document.querySelector('.http-editor select');
        auth.value = 'digest';
        auth.dispatchEvent(new Event('change', { bubbles: true }));
    """)
    app.type(".http-editor label:nth-of-type(2) input", "digest-user")
    app.type(".http-editor label:nth-of-type(3) input", "digest-secret")
    app.button("Body")
    app.js("""
        const format = document.querySelector('.http-editor select');
        format.value = 'text';
        format.dispatchEvent(new Event('change', { bubbles: true }));
    """)
    app.type('[aria-label="Request body"]', "digest payload")
    app.button("Send")
    wait_until(lambda: app.find('[aria-label="Response body"]'), "Digest response")
    expected = {"authenticated": True, "body": "digest payload"}
    assert json.loads(app.js("""return document.querySelector('[aria-label="Response body"]').textContent""")) == expected

    app.button("Code")
    app.button("Generate cURL")
    wait_until(lambda: app.find('[aria-label="cURL command"]'), "Digest cURL preview")
    command = app.js("""return document.querySelector('[aria-label="cURL command"]').value""")
    assert all(value not in command for value in credentials.values())
    env = {**os.environ, "MARDCHAPAR_DIGEST_USERNAME": credentials["digest-user"],
           "MARDCHAPAR_DIGEST_PASSWORD": credentials["digest-secret"]}
    replay = subprocess.run(["/bin/sh", "-c", command], check=True, capture_output=True, timeout=5, env=env)
    assert json.loads(replay.stdout) == expected


def verify_oauth(app, origin):
    app.button("New request")
    url = '[aria-label="Request URL"]'
    app.type(url, origin + "/oauth/signed?name=a%2Bb")

    def variables(values):
        app.request_tool("Variables")
        for name, value in values.items():
            app.type('.request-tools input[maxlength="128"]', name)
            app.type('.request-tools input[type="password"]', value)
            app.button("Set variable")

    def authorization(kind, *names):
        app.button("Authorization")
        app.js(f"""
            const auth = document.querySelector('.http-editor select');
            auth.value = {json.dumps(kind)};
            auth.dispatchEvent(new Event('change', {{ bubbles: true }}));
        """)
        start = 2 if kind == "oauth1" else 3
        for index, name in enumerate(names, start):
            app.type(f".http-editor label:nth-of-type({index}) input", name)

    def send(flow):
        app.button("Send")
        def response_matches():
            value = app.js("""return document.querySelector('[aria-label="Response body"]')?.textContent""")
            return value and json.loads(value) == {"authenticated": True, "flow": flow}

        wait_until(response_matches, f"authenticated {flow} request")

    variables({"consumer-key": "fixture-key", "consumer-secret": "fixture-key-secret",
               "access-token": "fixture-token", "token-secret": "fixture-token-secret"})
    authorization("oauth1", "consumer-key", "consumer-secret", "access-token", "token-secret")
    send("oauth1")

    app.type(url, origin + "/oauth/client", clear=True)
    variables({"client-id": "fixture-client", "client-secret": "fixture-client-secret"})
    authorization("oauth2", "client-id", "client-secret")
    app.type('.http-editor input[placeholder="https://auth.example.com/token"]', origin + "/oauth/token")
    app.type('.http-editor input[placeholder="read write"]', "demo:read")
    send("oauth2")


def verify_signing(app, origin):
    app.button("New request")
    url = '[aria-label="Request URL"]'
    app.type(url, origin + "/signing/hawk?name=a%2Bb")
    app.js("""
        const method = document.querySelector('[aria-label="HTTP method"]');
        method.value = 'POST';
        method.dispatchEvent(new Event('change', { bubbles: true }));
    """)
    app.button("Body")
    app.js("""
        const format = document.querySelector('.http-editor select');
        format.value = 'text';
        format.dispatchEvent(new Event('change', { bubbles: true }));
    """)
    app.type('[aria-label="Request body"]', "signed payload")
    app.request_tool("Variables")
    for variable, value in {"hawk-id": "fixture-hawk", "hawk-key": "fixture-hawk-key",
                            "access": "FIXTUREACCESS", "secret": "fixture-aws-secret",
                            "temporary-token": "fixture-aws-token"}.items():
        app.type('.request-tools input[maxlength="128"]', variable)
        app.type('.request-tools input[type="password"]', value)
        app.button("Set variable")
    app.button("Authorization")
    for mode, names in [("hawk", ("hawk-id", "hawk-key")),
                        ("awsSigV4", ("access", "secret", "temporary-token"))]:
        app.js(f"""
            const auth = document.querySelector('.http-editor select');
            auth.value = {json.dumps(mode)};
            auth.dispatchEvent(new Event('change', {{ bubbles: true }}));
        """)
        for index, name in enumerate(names, 2):
            app.type(f".http-editor label:nth-of-type({index}) input", name)
        if mode == "hawk":
            app.click('.http-editor input[type="checkbox"]')
        else:
            app.type(url, origin + "/signing/s3//key%20space?name=a%2Bb", clear=True)
            app.type('.http-editor input[placeholder="s3"]', "s3")
        app.button("Send")
        expected = "hawk" if mode == "hawk" else "key%20space"

        def matches_response():
            data = app.js("""return document.querySelector('[aria-label="Response body"]')?.textContent""")
            return data and json.loads(data) == {"verified": expected}

        wait_until(matches_response, f"verified {mode} signature")

    with TemporaryDirectory() as directory:
        private_key = Path(directory, "private.pem")
        public_key = Path(directory, "public.pem")
        subprocess.run(["openssl", "genpkey", "-algorithm", "RSA", "-pkeyopt", "rsa_keygen_bits:2048",
                        "-out", private_key], check=True, capture_output=True)
        subprocess.run(["openssl", "pkey", "-in", private_key, "-pubout", "-out", public_key],
                       check=True, capture_output=True)
        der = subprocess.check_output(["openssl", "pkcs8", "-topk8", "-nocrypt", "-in", private_key,
                                       "-outform", "DER"])
        EchoHandler.asap_public_key = public_key
        app.request_tool("Variables")
        for name, value in {"edge-access": "demo-access", "edge-client": "demo-client",
                            "edge-secret": "demo-edge-secret", "asap-key": base64.b64encode(der).decode()}.items():
            app.type('.request-tools input[maxlength="128"]', name)
            app.js(f"""
                const input = document.querySelector('.request-tools input[type="password"]');
                Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, {json.dumps(value)});
                input.dispatchEvent(new Event('input', {{ bubbles: true }}));
            """)
            app.button("Set variable")
        app.button("Authorization")
        for mode, expected, fields in [
            ("edgeGrid", "edgegrid", ("edge-access", "edge-client", "edge-secret")),
            ("atlassianAsap", "asap", ("asap-key", "test-issuer", "test-api", "test-key")),
        ]:
            app.js(f"""
                const auth = document.querySelector('.http-editor select');
                auth.value = {json.dumps(mode)};
                auth.dispatchEvent(new Event('change', {{ bubbles: true }}));
            """)
            for index, value in enumerate(fields, 2):
                app.type(f".http-editor label:nth-of-type({index}) input", value)
            app.type(url, origin + f"/signing/{expected}?name=a%2Bb", clear=True)
            app.button("Send")
            wait_until(matches_response, f"verified {mode} signature")


def verify_response_tools(app, origin):
    app.button("New request")
    app.type('[aria-label="Request URL"]', origin + "/response-tools")
    app.button("Send")
    wait_until(lambda: app.find('[aria-label="Response body"]'), "searchable response")
    app.type('[aria-label="Search response body"]', "a+b")
    active = "return document.querySelector('[aria-label=\"Response body\"] mark')?.textContent"
    assert app.js(active) == "a+b"
    assert app.js("return document.querySelector('.http-response-search [role=status]').textContent") == "1 of 2 matches"
    app.button("Next")
    assert app.js(active) == "A+B"
    app.button("Previous")
    assert app.js(active) == "a+b"
    app.type('[aria-label="Search response body"]', "not found", clear=True)
    assert app.js("return document.querySelector('.http-response-search [role=status]').textContent") == "No matches"
    app.button("Cookies")
    rows = app.js("""
        return Array.from(document.querySelectorAll('[aria-label="Response cookies"] > div'),
                          row => [row.querySelector('dt').textContent, row.querySelector('dd').firstChild.textContent,
                                  row.querySelector('small').textContent]);
    """)
    assert rows == [["demo", "one==", "Path=/; HttpOnly"],
                    ["demo", "two", "Path=/settings; Expires=Wed, 21 Oct 2037 07:28:00 GMT"]]
    app.button("Send")
    wait_until(lambda: app.find('[aria-label="Response cookies"]'), "cookies in second response")
    app.button("Body", "//div[@aria-label='Response sections']")
    assert json.loads(app.js("""return document.querySelector('[aria-label="Response body"]').textContent"""))["sentCookie"] is None
    app.button("Visualize")
    table = '[aria-label="Response data table"]'
    wait_until(lambda: app.find(table), "response JSON table")
    assert app.js('return document.querySelector(".http-table td").textContent') == "<b>plain text</b>"
    assert not app.find(".http-table b")
    assert app.js('return [...document.querySelectorAll(".http-table th")].map(el => el.textContent)') == ["name", "count"]

    app.button("Settings", "//div[@aria-label='Request sections']")
    app.click('//label[normalize-space(.)="Use session cookies"]/input', "xpath")
    app.button("Body", "//div[@aria-label='Response sections']")
    body = '[aria-label="Response body"]'

    def send_for_cookie(expected):
        app.button("Send")
        wait_until(lambda: app.find(body), "cookie fixture response")
        assert json.loads(app.js(f"return document.querySelector({json.dumps(body)}).textContent"))["sentCookie"] == expected

    send_for_cookie(None)
    send_for_cookie("demo=one==")
    app.button("Clear workspace cookies")
    wait_until(lambda: app.js('return [...document.querySelectorAll("[role=status]")].some(el => el.textContent === "Workspace cookies cleared.")'))
    send_for_cookie(None)

    app.js("""document.querySelector('[aria-label="Response sections"]').scrollIntoView({block: "center"})""")
    app.button("Diagnostics")
    diagnostics = '[aria-label="Request diagnostics"]'
    wait_until(lambda: app.find(diagnostics), "request timings")
    timings = app.js(f"return [...document.querySelector({json.dumps(diagnostics)}).querySelectorAll('dd')].map(el => el.textContent)")
    assert timings[:2] == ["HTTP 200 OK", "HTTP/1.0"]
    assert 0 <= int(timings[2].removesuffix(" ms")) <= int(timings[3].removesuffix(" ms"))

    app.type('[aria-label="Request URL"]', "ftp://127.0.0.1", clear=True)
    app.button("Send")
    wait_until(lambda: app.js(f"return document.querySelector({json.dumps(diagnostics)})?.textContent.includes('Request setup')"),
               "setup failure diagnostics without an HTTP response")


def verify_environments(app, origin):
    app.js("document.querySelector('.main-scroll').scrollTop = 0")
    app.button("New request")
    app.type('[aria-label="Request URL"]', origin + "/{{env_target}}")
    app.button("Environments", "//*[@aria-label='HTTP request']")

    def scroll_to(selector):
        app.js(f"document.querySelector({json.dumps(selector)}).scrollIntoView({{block: 'center'}})")

    def add_variable(value, scope=".request-panel"):
        app.type(f'{scope} .http-editor input[maxlength="128"]', "env_target")
        app.type(f'{scope} .http-editor input[type="password"]', value)
        app.js(f"document.querySelector('{scope} .http-editor input[type=password]').form.requestSubmit()")

    for name, value in [("Local", "local"), ("Staging", "staging")]:
        app.type('.http-editor input[maxlength="80"]', name)
        app.button("Create environment")
        add_variable(value)

    def expect_path(path):
        app.js("document.querySelector('.main-scroll').scrollTop = 0")
        app.button("Send")
        wait_until(lambda: app.js("""return JSON.parse(document.querySelector('[aria-label="Response body"]')?.textContent || "{}").path""") == path,
                   f"response for {path}")

    expect_path("/staging")
    app.js("""
        const select = document.querySelector('.http-editor select');
        select.value = 'Local';
        select.dispatchEvent(new Event('change', { bubbles: true }));
    """)
    expect_path("/local")
    app.request_tool("Variables")
    add_variable("override", ".request-tools")
    expect_path("/override")
    scroll_to('.request-tools [aria-label="Remove variable env_target"]')
    app.click('.request-tools [aria-label="Remove variable env_target"]')
    expect_path("/local")
    app.script_stage("Pre-request")
    app.type('[aria-label="Pre-request JavaScript"]',
             'mc.assert(mc.getvariable("env_target") === "local"); mc.setvariable("env_target", "preview");')
    app.button("Code")
    app.button("Generate cURL")
    preview = '[aria-label="cURL command"]'
    wait_until(lambda: app.find(preview), "environment-aware preview")
    assert "/preview" in app.js(f"return document.querySelector({json.dumps(preview)}).value")
    app.request_tool("Variables")
    assert not app.find('[aria-label="Remove variable env_target"]'), "Preview wrote a session variable"
    app.click('[aria-label="Request variables"] summary')
    assert "Active environment" in app.js("""return document.querySelector('[aria-label="Request variables"] ul').innerText""")
    app.script_stage("Pre-request")
    app.type('[aria-label="Pre-request JavaScript"]', "mc.assert(true);", clear=True)
    app.button("Environments", "//*[@aria-label='HTTP request']")
    app.type('.request-panel .http-editor input[maxlength="128"]', "private_value")
    app.type('.request-panel .http-editor input[type="password"]', "omit-this-value")
    app.js("document.querySelector('.request-panel .http-editor input[type=password]').form.requestSubmit()")
    app.button("Share environment")
    assert not app.js("return [...document.querySelectorAll('dialog input')].some(input => input.checked)")
    app.click("dialog input[type=checkbox]")
    app.button("Prepare JSON", "//dialog")
    payload = app.js("return document.querySelector('dialog textarea').value")
    assert json.loads(payload)["variables"] == {"env_target": "local"}
    app.button("Close", "//dialog")
    app.button("Import environment")
    app.type("dialog textarea", payload)
    app.button("Review JSON", "//dialog")
    app.type("dialog input", "Imported local", clear=True)
    app.button("Add environment", "//dialog")
    assert app.js("return document.querySelector('.http-editor select').value") == "Local"
    app.js("""
        const select = document.querySelector('.http-editor select');
        select.value = 'Imported local';
        select.dispatchEvent(new Event('change', { bubbles: true }));
    """)
    app.type('[aria-label="Request URL"]', origin + "/imported/{{env_target}}", clear=True)
    expect_path("/imported/local")
    app.button("Rename environment")
    app.type("dialog input", "Renamed local", clear=True)
    app.button("Save name", "//dialog")
    assert app.js("return document.querySelector('.http-editor select').value") == "Renamed local"

    toggle = '[aria-label="Use variable env_target"]'
    scroll_to(toggle)
    app.click(toggle)
    app.button("Send")
    wait_until(lambda: "Unresolved variable" in
               (app.js("return document.querySelector('.request-error [role=alert]')?.textContent") or ""),
               "disabled environment variable is not resolved")

    app.button("Duplicate environment")
    app.type("dialog input", "Copied local")
    app.button("Create copy", "//dialog")
    assert app.js("return document.querySelector('.http-editor select').value") == "Renamed local"
    app.js("""
        const select = document.querySelector('.http-editor select');
        select.value = 'Copied local';
        select.dispatchEvent(new Event('change', { bubbles: true }));
    """)
    assert app.js(f"return document.querySelector({json.dumps(toggle)}).checked") is False

    scroll_to(toggle)
    app.click(toggle)
    app.type('[aria-label="Request URL"]', origin + "/copied/{{env_target}}", clear=True)
    expect_path("/copied/local")
    app.js("""
        const select = document.querySelector('.http-editor select');
        select.value = 'Renamed local';
        select.dispatchEvent(new Event('change', { bubbles: true }));
    """)
    assert app.js(f"return document.querySelector({json.dumps(toggle)}).checked") is False

    app.script_stage("Pre-request")
    editor = 'textarea[aria-label="Pre-request JavaScript"]'
    app.type(editor, '{{env_target', clear=True)
    assert not app.find('.code-completion-name'), "Disabled variable appeared in completions"
    app.button("Environments", "//*[@aria-label='HTTP request']")
    scroll_to(toggle)
    app.click(toggle)
    app.script_stage("Pre-request")
    app.type(editor, '{{env_target', clear=True)
    wait_until(lambda: app.js("return document.querySelector('.code-completion-kind')?.textContent") == "Active environment",
               "completion from the enabled environment")
    app.type(editor, 'mc.assert(true);', clear=True)
    app.button("Environments", "//*[@aria-label='HTTP request']")
    scroll_to(toggle)
    app.click(toggle)


def verify_variable_capture(app, origin):
    app.js("document.querySelector('.main-scroll').scrollTop = 0")
    app.button("New request")
    url = '[aria-label="Request URL"]'
    body = '[aria-label="Response body"]'
    app.type(url, origin + "/capture-source")
    app.button("Send")
    wait_until(lambda: app.find(body), "response to capture")
    app.js("""
        const preview = document.querySelector('[aria-label="Response body"]');
        const walker = document.createTreeWalker(preview, NodeFilter.SHOW_TEXT);
        let text = walker.nextNode();
        while (text && !text.textContent.includes('capture-source')) text = walker.nextNode();
        const start = text.textContent.indexOf('capture-source');
        const range = document.createRange();
        range.setStart(text, start);
        range.setEnd(text, start + 'capture-source'.length);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        preview.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
        document.querySelector('[aria-label="HTTP response"] button.self-start').scrollIntoView({block: 'center'});
    """)
    app.button("Save selection as variable")
    app.type('dialog input[name="captured-variable-name"]', "captured_path")
    app.button("Set variable", "//dialog")
    app.type(url, origin + "/reused/{{captured_path}}", clear=True)
    app.button("Send")
    wait_until(lambda: app.js(f"return JSON.parse(document.querySelector({json.dumps(body)})?.textContent || '{{}}').path")
               == "/reused/capture-source", "captured value reused in a request")


def verify_saved_example(app):
    app.button("Examples")
    wait_until(lambda: app.js("""return Array.from(document.querySelectorAll('button')).some(button =>
        button.textContent.trim() === 'Save response as example' && !button.disabled)"""), "response examples loaded")
    app.button("Save response as example")
    app.type('dialog input[name="example-name"]', "Sample greeting")
    app.type('dialog textarea[name="example-body"]', '{"greeting":"reviewed"}', clear=True)
    app.button("Save example", "//dialog")
    wait_until(lambda: app.find(".http-example summary"), "saved example")
    app.button("Body", "//div[@aria-label='Response sections']")
    app.button("Examples")
    app.click(".http-example summary")
    assert app.js('return document.querySelector(".http-example pre").textContent') == '{"greeting":"reviewed"}'
    assert "HTTP 200" in app.js('return document.querySelector(".http-example summary").textContent')
    app.js("""document.querySelector('[aria-label="Delete example Sample greeting"]').scrollIntoView({block:'center'})""")
    app.click('[aria-label="Delete example Sample greeting"]')
    app.button("Delete example", "//dialog")
    wait_until(lambda: not app.find(".http-example"), "deleted example")


def verify_collection_management(app):
    wait_until(lambda: app.js("return document.querySelector('.http-card')?.textContent") ==
               "No collections yet. Create a collection or save a request to get started.",
               "an isolated workspace with no collections")
    app.button("New collection")
    app.type('dialog input[name="collection-name"]', "Scratch")
    app.button("Create collection", "//dialog")
    app.click('[aria-label="Rename collection Scratch"]')
    app.type('dialog input[name="collection-name"]', "Examples", clear=True)
    app.button("Save name", "//dialog")
    wait_until(lambda: app.find('[aria-label="Rename collection Examples"]'), "renamed collection")
    assert "No saved requests yet." in app.js("return document.querySelector('.http-card').textContent")
    app.click('[aria-label="Overview for Examples"]')
    app.type("dialog textarea", "Example endpoints for onboarding")
    app.button("Save description", "//dialog")
    wait_until(lambda: app.js("return document.querySelector('dialog [role=status]')?.textContent") == "Description saved.",
               "stored collection description")
    app.button("Prepare collection JSON", "//dialog")
    output = "dialog textarea[readonly]"
    wait_until(lambda: app.find(output), "collection JSON preview")
    document = app.js(f"return document.querySelector({json.dumps(output)}).value")
    assert json.loads(document)["description"] == "Example endpoints for onboarding"
    app.button("Close", "//dialog")
    app.button("Import collection")
    app.type("dialog textarea", document)
    app.button("Review JSON", "//dialog")
    app.type("dialog input", "Imported examples", clear=True)
    app.button("Import collection", "//dialog")
    app.click('[aria-label="Overview for Imported examples"]')
    wait_until(lambda: app.js("return document.querySelector('dialog textarea')?.value") == "Example endpoints for onboarding",
               "copied description on the imported collection")
    app.button("Close", "//dialog")


def verify_instrument_workbench(app, origin):
    app.js("document.querySelector('.main-scroll').scrollTop = 0")
    app.click('[aria-label="Toggle sidebar"]')
    assert app.js("return document.querySelector('.desktop').dataset.sidebar") == "compact"
    app.click('[aria-label="Toggle sidebar"]')
    app.js("""
        window.dispatchEvent(new KeyboardEvent('keydown', {key: 'k', ctrlKey: true}));
    """)
    app.type('[aria-label="Search commands"]', "Go to History")
    app.js("""
        document.querySelector('[aria-label="Search commands"]').dispatchEvent(
            new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}));
    """)
    app.heading("History")
    assert app.js("return document.querySelector('tbody').textContent.includes('200')")
    app.button("HTTP client")
    prior_tabs = app.js("return document.querySelectorAll('.request-tab-item').length")
    app.click('[aria-label="Add request tab"]')
    url = '[aria-label="Request URL"]'
    app.type(url, origin + "/instrument")
    app.click('[aria-label="Duplicate request tab"]')
    assert app.js(f"return document.querySelector({json.dumps(url)}).value") == origin + "/instrument"
    assert app.js("return document.querySelectorAll('.request-tab-item').length") == prior_tabs + 2
    app.type(url, origin + "/instrument-copy", clear=True)
    app.js("window.dispatchEvent(new KeyboardEvent('keydown', {key: 'Tab', ctrlKey: true, shiftKey: true}));")
    assert app.js(f"return document.querySelector({json.dumps(url)}).value") == origin + "/instrument"
    app.button("Send")
    wait_until(lambda: app.find('.token-key'), "highlighted response")
    app.button("Preview")
    assert app.find('[aria-label="JSON preview"] summary')
    app.button("Pretty")
    app.click('[aria-label="Wrap response lines"]')
    assert app.js("""return document.querySelector('[aria-label="Response body"]').dataset.wrap""") == "on"
    app.click('[aria-label="Wrap response lines"]')
    app.js("document.querySelector('.main-scroll').scrollTop = 0")
    app.click('[aria-label="Side-by-side response"]')
    divider = '[aria-label="Resize request and response"]'
    wait_until(lambda: app.find(divider), "workbench panel divider")
    app.js(f"""
        document.querySelector({json.dumps(divider)}).dispatchEvent(new KeyboardEvent('keydown', {{
            key: 'ArrowRight', bubbles: true
        }}));
    """)
    assert app.js(f"return document.querySelector({json.dumps(divider)}).getAttribute('aria-valuenow')") == "54"
    assert app.js("""
        const response = document.querySelector('[aria-label="HTTP response"]').getBoundingClientRect();
        const request = document.querySelector('[aria-label="HTTP request"]').getBoundingClientRect();
        return response.left >= request.right;
    """)
    app.click('[aria-label="Side-by-side response"]')


def verify_collection_moves(app):
    app.js("document.querySelector('.main-scroll').scrollTop = 0")
    app.button("Save request")
    app.type('dialog input[name="request-name"]', "Move fixture")
    app.js("""
        const select = document.querySelector('dialog select');
        select.value = 'new';
        select.dispatchEvent(new Event('change', {bubbles: true}));
    """)
    app.type('dialog input[name="collection-name"]', "Move source")
    app.button("Save request", "//dialog")
    app.button("Collections")
    app.button("New collection")
    app.type('dialog input[name="collection-name"]', "Move target")
    app.button("Create collection", "//dialog")
    wait_until(lambda: app.find('[aria-label="Overview for Move target"]'), "move target")
    app.type('[aria-label="Filter collections and requests"]', "Move")
    app.js("""
        const source = document.querySelector('[aria-label="Open Move fixture"]');
        const target = document.querySelector('[aria-label="Overview for Move target"]').closest('section');
        const dataTransfer = new DataTransfer();
        source.dispatchEvent(new DragEvent('dragstart', {bubbles: true, dataTransfer}));
        target.dispatchEvent(new DragEvent('drop', {bubbles: true, cancelable: true, dataTransfer}));
    """)
    def location():
        return app.js("""
            return document.querySelector('[aria-label="Open Move fixture"]')
                ?.closest('section').querySelector('h2').textContent;
        """)
    wait_until(lambda: location() == "Move target", "saved request moved after drop")
    app.click('[aria-label="Move Move fixture"]')
    app.js("""
        const select = document.querySelector('dialog select');
        select.value = [...select.options].find(option => option.text === 'Move source').value;
        select.dispatchEvent(new Event('change', {bubbles: true}));
    """)
    app.button("Move request", "//dialog")
    wait_until(lambda: location() == "Move source", "saved request moved through the dialog")
    app.click('[aria-label="New folder in Move source"]')
    app.type('dialog input[name="folder-name"]', "Routes")
    app.button("Create folder", "//dialog")
    wait_until(lambda: app.find(".collection-folder summary"), "new collection folder")
    app.type('[aria-label="Filter collections and requests"]', "Routes", clear=True)
    app.button("New subfolder")
    app.type('dialog input[name="folder-name"]', "Read")
    app.button("Create folder", "//dialog")
    wait_until(lambda: app.find(".collection-folder .collection-folder summary"), "nested folder created")
    app.js("""const filter = document.querySelector('[aria-label="Filter collections and requests"]');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(filter, 'Move');
        filter.dispatchEvent(new Event('input', {bubbles:true}));""")
    app.click('[aria-label="Move Move fixture"]')
    app.js("""const folder = [...document.querySelectorAll('dialog select')].at(-1);
        folder.value = 'Routes/Read'; folder.dispatchEvent(new Event('change', {bubbles:true}));""")
    app.button("Move request", "//dialog")
    app.js("""const filter = document.querySelector('[aria-label="Filter collections and requests"]');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(filter, 'Routes/Read');
        filter.dispatchEvent(new Event('input', {bubbles:true}));""")
    wait_until(lambda: app.js("""return document.querySelector('[aria-label="Open Move fixture"]')?.closest('details')?.querySelector('summary')?.textContent === 'Read'"""),
               "moved request inside nested folder")
    app.click('[aria-label="Overview for Move source"]')
    app.button("Prepare collection JSON", "//dialog")
    wait_until(lambda: app.js("""return [...document.querySelectorAll('dialog textarea')].some(element =>
        element.value.includes('mardchapar-collection-v2') && element.value.includes('"Routes","Read"'))"""),
        "nested folder paths in the export")
    app.button("Close", "//dialog")


def set_concurrency(app, limit):
    app.button("Settings")
    selector = 'input[aria-describedby="http-concurrency-help"]'
    app.type(selector, str(limit), clear=True)
    app.button("Save limit")
    wait_until(lambda: app.js(f"return document.querySelector('{selector}')?.value") == str(limit)
               and app.js("return [...document.querySelectorAll('button')].find(button => button.textContent === 'Save limit')?.disabled"),
               "saved HTTP concurrency limit")


def verify_request_execution(app):
    entered = threading.Event()
    release = threading.Event()

    class ExecutionFixture(BaseHTTPRequestHandler):
        def do_GET(self):
            if self.path == "/held":
                entered.set()
                release.wait(timeout=120)
            self.send_response(204)
            self.end_headers()

        def log_message(self, *_):
            pass

    with ThreadingHTTPServer(("127.0.0.1", 0), ExecutionFixture) as server:
        worker = threading.Thread(target=server.serve_forever, daemon=True)
        worker.start()
        origin = f"http://127.0.0.1:{server.server_port}"
        url = '[aria-label="Request URL"]'
        tabs = ".request-tablist .request-tab-item"
        try:
            app.button("Overview")
            app.new_workspace("Request execution")
            app.heading("Request execution")
            set_concurrency(app, 1)
            start_analytics(app)
            app.type(url, origin + "/held", clear=True)
            app.button("Settings", "//div[@aria-label='Request sections']")
            app.type(".http-timeout input", "120000", clear=True)
            app.button("Send")
            assert entered.wait(5), "held request did not reach loopback server"
            wait_until(lambda: "Sending" in (app.js("return document.querySelector('.http-execution-status')?.textContent") or ""))
            app.click('[aria-label="Add request tab"]')
            app.type(url, origin + "/fast")
            app.button("Send")
            wait_until(lambda: "Waiting in queue" in (app.js("return document.querySelector('.http-execution-status')?.textContent") or ""))
            assert app.find(tabs + ':first-child [aria-label="Request active"]')
            app.click('[aria-label="Open command palette"]')
            app.type('[aria-label="Search commands"]', "\ue00c")
            wait_until(lambda: not app.find("dialog[open]"), "Escape dismissed the palette")
            assert "Waiting in queue" in app.js("return document.querySelector('.http-execution-status').textContent")
            app.button("Cancel")
            wait_until(lambda: "Request cancelled" in app.js("return document.body.innerText"))
            assert app.js(f"return document.querySelector('{url}').value") == origin + "/fast"
            app.button("Send again")
            wait_until(lambda: "Waiting in queue" in app.js("return document.body.innerText"))
            set_concurrency(app, 2)
            app.button("HTTP client")
            wait_until(lambda: app.js("return document.querySelector('.http-response-meta strong')?.textContent") == "204 No Content",
                       "next request finished after increasing the limit")
            app.click(tabs + ":first-child > button:first-child")
            app.click(tabs + ":first-child > button:last-child")
            assert "Request is still running" in app.js("return document.querySelector('dialog').innerText")
            assert "haven’t been saved" in app.js("return document.querySelector('dialog').innerText")
            app.button("Keep tab open", "//dialog")
            app.js("document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))")
            wait_until(lambda: "Request cancelled" in app.js("return document.body.innerText"))
            assert app.js(f"return document.querySelector('{url}').value") == origin + "/held"
            entered.clear()
            app.button("Send again")
            assert entered.wait(5), "repeated held request did not reach loopback server"
            app.click(tabs + ":first-child > button:last-child")
            app.button("Cancel request and close", "//dialog")
            wait_until(lambda: app.js(f"return document.querySelectorAll('{tabs}').length") == 1, "running tab closed")
            assert app.js("return document.querySelector('.http-response-meta strong')?.textContent") == "204 No Content"
            app.button("History")
            assert "Cancelled" in app.js("return document.body.innerText")
            assert origin not in app.js("return document.querySelector('main').innerText")
            app.button("Analytics")
            wait_until(lambda: app.js("return document.querySelector('[data-metric=calls]')?.textContent") == "1",
                       "only completed request counted in analytics")
        finally:
            release.set()
            server.shutdown()
            worker.join(timeout=3)


def run():
    assert {name for _, name in socket.if_nameindex()} == {"lo"}, "Network is not isolated"
    path = Path(os.environ["XDG_DATA_HOME"]) / "app.mardchapar.desktop" / "mardchapar.sqlite3"
    assert not path.exists()
    with echo_server() as origin, subprocess.Popen(
        ["tauri-driver"], env={**os.environ, "TAURI_WEBVIEW_AUTOMATION": "true"}
    ) as driver:
        try:
            wait_until(driver_ready)
            if os.environ.get("MARDCHAPAR_ACCEPTANCE_VARIABLES_ONLY") == "1":
                verify_saved_variables(origin, path)
                print("PASS: per-variable reveal, offline persistence, resolution, and removal across restarts.")
                return
            if os.environ.get("MARDCHAPAR_ACCEPTANCE_EXECUTION_ONLY") == "1":
                with Desktop() as app:
                    app.heading("HTTP client")
                    verify_request_execution(app)
                print("PASS: isolated request cancellation and queueing.")
                return
            if os.environ.get("MARDCHAPAR_ACCEPTANCE_PHASE3_ONLY") == "1":
                with Desktop() as app:
                    app.heading("HTTP client")
                    verify_phase3_editor(app, origin)
                print("PASS: isolated request editing, variable warnings, response panels, and timing.")
                return
            if os.environ.get("MARDCHAPAR_ACCEPTANCE_SCRIPT_TOOLS_ONLY") == "1":
                with Desktop() as app:
                    app.heading("HTTP client")
                    verify_script_workspace(app, origin)
                print("PASS: taller script workspace, diagnostics, formatting, comments, and script tools.")
                return
            with Desktop() as app:
                app.heading("HTTP client")
                assert app.js("return location.protocol") == "tauri:", "Frontend is using a dev server"
                assert path.is_file()
                start_analytics(app)
                verify_http(app)
                save_quick_start(app, origin)
                app.button("Overview")
                app.heading("Personal")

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

                app.click('[aria-label="Open command palette"]')
                app.type('[aria-label="Search commands"]', "Search offline guide")
                app.js("""document.querySelector('[aria-label="Search commands"]')
                    .dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));""")
                app.heading("Offline guide")
                app.type('input[type="search"]', "SQLite database")
                wait_until(
                    lambda: app.js("return document.querySelectorAll('details').length") == 1,
                    "one guide result",
                )
                assert app.js("return document.querySelector('summary strong').textContent") == "Find your local data"
                app.click("details summary")
                assert app.js("return document.querySelector('details').open")
                app.type('input[type="search"]', "Quick start", clear=True)
                wait_until(
                    lambda: app.js("return document.querySelector('summary strong')?.textContent")
                    == "Quick start: Send, save, and test a request",
                    "bundled quick start guide",
                )
                app.type('input[type="search"]', "analytics-metadata", clear=True)
                wait_until(
                    lambda: app.js("return document.querySelector('summary strong')?.textContent")
                    == "Measure local request activity",
                    "bundled analytics metadata guide",
                )

                app.button("Settings")
                set_concurrency(app, 3)
                wait_until(lambda: app.js("return Array.from(document.querySelectorAll('.theme-option')).every(button => !button.disabled)"),
                           "appearance controls available after saving network settings")
                for palette in ("midnight", "contrast", "system"):
                    selector = f'.theme-option:has([data-palette="{palette}"])'
                    app.js(f"document.querySelector({json.dumps(selector)}).scrollIntoView({{block: 'center'}})")
                    app.click(selector)
                    wait_until(lambda: app.js(f"return document.querySelector({json.dumps(selector)}).getAttribute('aria-pressed')") == "true",
                               f"selected {palette} palette")
                app.js("document.querySelector('.appearance-controls').scrollIntoView({block: 'center'})")
                app.click('//select[option[@value="compact"]]/option[@value="compact"]', "xpath")
                app.click('//select[option[@value="16"]]/option[@value="16"]', "xpath")
                editor_key(app, ".sidebar-resizer", "ArrowRight")
                app.js("document.querySelector('.theme-option:has([data-palette=light])').scrollIntoView({block:'center'})")
                app.button("White Crimson")
                wait_until(lambda: app.js("return getComputedStyle(document.documentElement).colorScheme") == "light")
                app.click('[aria-label="Light theme"]')
                wait_until(lambda: app.js("return getComputedStyle(document.documentElement).colorScheme") == "dark")
                assert app.find('.theme-option[aria-pressed="true"][type="button"] [data-palette="dark"]')
                app.click('[aria-label="Light theme"]')
                wait_until(lambda: app.js("return getComputedStyle(document.documentElement).colorScheme") == "light")
                app.js('document.querySelector("#local-api-title")?.scrollIntoView({block: "center"})')
                verify_local_api(app)
                app.button("Settings")
                app.click('input[type="checkbox"]', "css selector")
                app.button("HTTP client")
                app.button("New request")
                assert app.js("return document.activeElement?.getAttribute('aria-label')") == "Request URL"
                app.type('[aria-label="Request URL"]', origin + "/restored-draft")
                app.button("New request")
                app.type('[aria-label="Request URL"]', origin + "/restored-other")
                editor_key(app, '.request-tab-item[data-active="true"] > button', "ArrowLeft", ", shiftKey:true, altKey:true")
                assert app.js("return document.querySelector('.request-tab-item:first-child').dataset.active") == "true"
                wait_until(lambda: app.js("return Object.keys(localStorage).some(key => key.startsWith('mardchapar.request-session.v1.') && localStorage.getItem(key).includes('restored-other'))"),
                           "draft snapshot persisted")

            with Desktop() as app:
                app.heading("HTTP client")
                wait_until(lambda: app.js("return document.querySelector('[aria-label=\"Request URL\"]')?.value?.endsWith('/restored-other')"),
                           "active unsaved draft restored")
                assert app.js("return document.querySelector('.request-tablist').textContent.includes('/restored-draft')")
                assert app.js("return document.querySelector('.request-tab-item:first-child').dataset.active") == "true"
                assert app.js("return document.documentElement.dataset.density") == "compact"
                assert app.js("return document.documentElement.style.getPropertyValue('--editor-font-size')") == "16px"
                assert app.js("return document.querySelector('.sidebar-resizer').getAttribute('aria-valuenow')") == "200"
                app.button("Overview")
                app.heading("Offline API v2")
                assert app.js("return document.documentElement.dataset.theme") == "light"
                assert app.js("return document.querySelectorAll('select option').length") == 2
                assert app.js("return getComputedStyle(document.querySelector('.desktop')).display") == "grid"
                app.button("Settings")
                assert app.js("return document.querySelector('input[aria-describedby=http-concurrency-help]').value") == "3"
                app.button("Collections")
                verify_collection_management(app)
                app.button("Overview")
                app.click("//li/button[.//strong[text()='Personal']]", "xpath")
                app.heading("Personal")
                reopen_quick_start(app, origin)
                verify_saved_example(app)
                verify_analytics(app)
                verify_test_file(app, origin)
                verify_tls_authorization(app)
                verify_api_key(app, origin)
                verify_digest(app, origin)
                verify_oauth(app, origin)
                verify_signing(app, origin)
                verify_response_tools(app, origin)
                verify_environments(app, origin)
                verify_variable_capture(app, origin)
                verify_instrument_workbench(app, origin)
                verify_intellisense(app)
                verify_collection_moves(app)
                verify_request_execution(app)
                verify_phase3_editor(app, origin)
                verify_script_workspace(app, origin)

            verify_saved_variables(origin, path)
            with sqlite3.connect(path) as db:
                assert db.execute("PRAGMA integrity_check").fetchone() == ("ok",)
        finally:
            driver.terminate()
            driver.wait(timeout=10)
    print("PASS: HTTP settings, independent cancellation and queueing, JavaScript, request editor, response search, cookies and timing, header toggles and binary test files over loopback; collection management, isolation and reopen; authenticated Local API, service catalog and analytics; desktop relaunch, workspaces, guide, preferences, themes and tab order.")


if __name__ == "__main__":
    run()

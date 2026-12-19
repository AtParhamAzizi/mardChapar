# mardChapar

**Your APIs. Your Workspace. No Internet Required.**

mardChapar is an offline-first API development platform built incrementally. The desktop opens to the **HTTP client**, where you can send standard or custom HTTP methods, edit query parameters, headers and bodies, inspect responses, and run JavaScript checks.

Switch between **Black Crimson** and **White Crimson** from the toolbar. **Settings → Appearance** also offers **System**, **Midnight**, and **High Contrast**, with accent, density, editor font size, and motion preferences. The app stores appearance, sidebar width, split, response visibility, and wrapping preferences on this device.

Press **Ctrl/Cmd+K** or **Ctrl/Cmd+Shift+F** to open search and commands. The palette lists recent commands first when the search field is empty. Use **Ctrl/Cmd+Shift+T** to add a request tab, **Ctrl/Cmd+Shift+D** to duplicate it, **Ctrl/Cmd+Enter** to send, and **Ctrl/Cmd+S** to save. Use **Ctrl+Tab** or **Ctrl+Shift+Tab** to switch tabs and **Ctrl/Cmd+W** to close the current tab. Drag tabs to reorder them or focus one and press **Alt+Shift+Left/Right**. **Ctrl/Cmd+B** toggles the sidebar.

Search by request name, method, collection, folder, environment, variable name, or recent request label. Creating or opening a request preserves the other tabs. Saved tabs reopen automatically; **Settings → Work session** can also restore unsaved drafts, including any text entered into URLs, headers, bodies, or scripts. Workspace variables are stored separately from tabs. Attached files, cookies, responses, and history are not restored.

The response viewer offers **Pretty**, **Raw**, and a collapsible **Preview** with JSON path and value copying. It also previews complete small PNGs. HTML and XML are displayed as source. Complete text bodies can be downloaded. Use the split button on a wide window to place the request and response side by side, then drag the divider or focus it and use the arrow keys. Use **Hide response** to reclaim space. In **Collections**, add nested folders, create requests directly in a folder, or move saved requests by dragging them or using **Move**. **History** keeps up to 100 attempts per workspace while the app is open; it omits URLs and payloads.

## Quick start: Send, save, and test

This walkthrough adapts the [Postman quick start](https://learning.postman.com/docs/getting-started/quick-start/) to a local server. Run this from the project directory and leave it running:

```sh
python3 -m http.server 8765 --bind 127.0.0.1 --directory examples
```

1. In **HTTP client**, choose **New request**. Send a **GET** request to `http://127.0.0.1:8765/quick-start.json`. Look for **200 OK** and a JSON message in the response.
2. Click **Save request**. Enter **Local greeting**, select **New collection**, and name it **Getting started**. Click **Save request** in the dialog.
3. In **Post-response**, click **Insert status 200 test**. Click **Send**, then look for **PASS** under **Tests** in the right sidebar. Save again to keep the script.
4. Open **Collections → Getting started → Local greeting** to reopen the saved request. This works after restarting the app, too.

Use **Collections → New collection** to create a group before adding requests. Use the pencil next to a collection name to rename it; its saved requests stay in the same group.

Open a collection’s **Overview** to see its request count and save a description. Use **Prepare collection JSON** to copy a snapshot of the description, request templates, and their scripts. Paste it into **Collections → Import collection** to review the request names and create a separate local copy. Review saved content before sharing and imported scripts before sending. Snapshots exclude session values, files, cookies, and response examples. Flat collections use [version 1](docs/collection-v1.schema.json); collections with folders use [version 2](docs/collection-v2.schema.json).

## HTTP and JavaScript

Set the method and URL, configure the request, then click **Send**. For example, use `http://localhost:8080/{{route}}` with this **Pre-request** script:

```js
mc.setvariable("route", "health");
mc.setHeader("Accept", "application/json");
```

Pre-request scripts can edit `mc.request` before the app resolves `{{name}}` in the URL, query, headers and body. In **Post-response**, use `mc.response.status`, `mc.response.header("Content-Type")`, or `mc.response.json()` for a complete JSON response.

In Scripts, type `mc.` or press **Ctrl+Space** (**Cmd+Space** also works where the OS leaves it available) for JavaScript completions. Use the arrow keys to select an item, **Enter** or **Tab** to insert it, and **Escape** to dismiss. Hover over a symbol to see its type and available documentation. Type `{{` in a script or text body to insert a request template reference from the session, the active environment, or the dynamic defaults. These references are expanded in request fields; use `mc.getvariable(name)` to read a variable directly in JavaScript.

The body and script editors support **Ctrl/Cmd+F** to find text and **Ctrl/Cmd+H** to replace a match. JSON and JavaScript offer syntax highlighting, matching brackets, and automatic indentation. The taller script editor shows JavaScript syntax errors with links to their locations. Use **Format JavaScript** or **Alt+Shift+F** to format, and **Ctrl/Cmd+/** to toggle line comments. In a JSON body, malformed JSON is flagged inline; use **Format JSON** or **Alt+Shift+F** to format strict JSON. To append rows to a request table, paste tab-separated name and value pairs into a row field.

```js
mc.test("Status is OK", () => mc.response.status === 200);
mc.setvariable("last_status", mc.response.status);
```

Use the right sidebar to switch between **Variables**, **Console Logs**, and **Tests**. Console messages and test results are grouped by script stage for the selected request. Read a variable with `mc.getvariable("last_status")`, reuse it as `{{last_status}}`, or remove it with `mc.unsetvariable("last_status")`. Workspace variables, including script-created and captured values, stay on this device until removed. Environments, live responses, history, and test results clear on exit. Saved tabs reopen; unsaved drafts reopen only if you enable **Restore unsaved request drafts** in Settings. Saved requests keep their configuration and JavaScript source. Scripts are synchronous and can prepare the outgoing request or inspect its response. TLS certificates are verified; redirects are shown as responses.

### Switch environments

Open **Environments** in the request editor and create a group such as **Local** or **Staging**. Add the same variable name, such as `base_url`, to each group with a different value. Use `{{base_url}}/health` in a request and select an active environment to change targets without editing the request.

Use **Rename environment** to change the active environment’s name, or **Duplicate environment** to make a separate copy of its values and on/off settings. Clear a variable’s checkbox to keep its value without using it in requests, scripts, or code previews. Recheck it to use the saved value again.

Values in **Variables** override matching names in the active environment. Send, code previews, and `mc.getvariable()` follow that order. Scripts write to the workspace scope; removing an override exposes the environment value again. Environments and their values stay in the workspace session and clear when the app closes.

In **Variables**, click the eye next to a name to show or hide that value. The value starts hidden each time you open the tab. Masking is display-only: workspace variables are saved without encryption in the local database.

Under **Variables → Variables used in this request**, review where each reference appears and whether it comes from the session, the active environment, or a dynamic default. The list flags missing and empty values without showing their contents, and reflects the draft before pre-request scripts run.

Below the URL, expand the variable preview to identify missing references and jump to the relevant variable editor. Hovering over a template reference in the code editor shows its scope and type. These views hide values. In **Environments**, compare two variable sets without revealing their contents, or filter the variables and use **Enable shown** or **Disable shown** to change their availability.

To share an environment offline, select it in **Environments → Share environment**, check the values you want to include, and prepare the JSON. The JSON contains only the selected environment values in plain text; leave credentials unchecked. The recipient can paste it into **Import environment** and review the names before adding it as a new session environment.

In the response **Body**, select text and choose **Save selection as variable** to reuse that text as a session variable. Select just the value you need, excluding surrounding quotes or punctuation.

Use `{{$guid}}` for a UUID, `{{$timestamp}}` for Unix seconds, or `{{$isoTimestamp}}` for a UTC timestamp. These defaults resolve when sending or generating code. Repeated references use the same value within a single preparation, and explicitly defined variables take precedence.

### Inspect responses

In **Body**, use **Find in body** to search the displayed response preview. Search is case-insensitive and treats punctuation literally. Use **Previous** and **Next**, or **Shift+Enter** and **Enter**, to move between matches. For truncated responses, search covers the visible preview.

Open **Timing** to see queue time when reported, time until response headers, and time spent reading the body or its bounded preview. The app does not report separate DNS or TLS timings.

Open **Cookies** to see each `Set-Cookie` header as a name, value, and attributes. Cookies with the same name appear separately. To capture and reuse cookies, enable **Settings → Use session cookies**. Cookies stay in memory and are scoped to the workspace and exact origin (scheme, host, and port). A manual `Cookie` header takes precedence. Use **Clear workspace cookies** to reset the jar.

Open **Diagnostics** after a send to see the HTTP version, time to response headers, and time through the body preview. When a request fails, the tab identifies the failed stage and suggests what to check.

Open **Visualize** to view a complete JSON object or array as a table. When an object contains several top-level arrays, select the one to display. The table shows up to 100 rows and 20 columns; use **Body** to see the original response preview.

To keep a response for reference, save the request to a collection and send it without draft edits. In **Examples**, select **Save response as example**, name it, and review or redact the text before saving. Examples store the status and up to 64 KiB of body text locally. They stay with the saved request and can be opened or deleted without sending it again.

### URL and path parameters

Enter a host and path such as `localhost:8080/customers/:id`. mardChapar uses HTTP when you omit the scheme; enter `https://` explicitly for TLS.

Open **Path**, add a row named `id`, and enter a value such as `north/42`. mardChapar sends that value as one segment, `north%2F42`. A placeholder fills a whole segment, and its name can contain ASCII letters, digits, underscores, or hyphens. Use `%3A` for a literal leading colon. Path values accept `{{variable}}` and are saved with the request. A pre-request script can edit the rows through `mc.request.path`.

Put query parameters directly in the URL or add rows in **Query**. Table rows are appended to the URL's existing query parameters.

### Headers and local test files

In **Headers**, start typing a name to see suggestions, or enter a custom header. Clear a row’s checkbox to omit it from Send and generated cURL. Saved requests remember which rows are enabled. A body format sets the default `Content-Type`; an enabled `Content-Type` row overrides it. The transport handles request framing.

To send a test fixture, select **Body → Binary file → Choose test file**. Files up to 1 MiB are sent as raw bytes to your request URL. The default `Content-Type` is `application/octet-stream`; set it to `text/csv` or `application/json` if your endpoint expects that format. Saved requests keep the body format, so choose the file again when you reopen one.

### Request settings

Open **Settings** inside the request editor to set its timeout or choose an HTTP version. **Auto** negotiates the protocol with the server. Choose **HTTP/1.1** if an endpoint or intermediary has trouble with HTTP/2. The response shows the version it used, and generated cURL includes `--http1.1` when selected. Saved requests keep both settings.

While a request runs or waits in the queue, choose **Cancel** or press **Escape** in the selected request tab. Other tabs continue independently. Closing a running tab asks for confirmation; the same dialog identifies unsaved changes. Cancellation preserves your draft and the previous response, if available. The server may already have processed the request.

Under the app’s **Settings → HTTP / Network**, set the maximum concurrent requests between 1 and 100 (default 10). Requests above the limit wait in arrival order, with a maximum of 32 waiting. Increasing the limit admits waiting requests; lowering it lets active requests finish. Queue time and script execution are outside the network timeout. The network timeout covers the exchange and response preview, including authentication exchanges made during Send.

When a send fails, use the action under the error to jump to the relevant part of the request. **Technical details** shows a stable error code and stage without copying the URL, credentials, or request body. An HTTP error status is still a response you can inspect. Retrying is always a user action.

For an HTTPS service signed by a private CA, use **Settings → Choose CA file**. Choose a PEM file containing up to 16 certificates and no private keys (256 KiB maximum). mardChapar adds those certificates to its trust for this request and still verifies the server hostname. Choose the file again after reopening the request. Configure trust separately when running exported code.

### Request authorization

Under **Variables**, set a name and value for each credential. In **Authorization**, select **Basic Auth** or **Bearer Token** and enter the variable names without `{{ }}`. Saved requests keep the names; workspace variable values stay in the local database until removed. If you already have an `Authorization` header, disable that row or choose **No Auth** to keep using it. Generated code can include resolved credentials.

For **API Key**, enter the name your provider expects (such as `X-API-Key`) and choose the required location: **Header** or **Query parameter**. Enter the session variable name in **Key value variable**. Remove any matching query parameter from the URL or Query tab, or disable a matching Headers row before sending.

**Digest Auth** uses username and password variables and retries once after a supported `401` Digest challenge. It supports MD5, SHA-256, and SHA-512-256 with `qop=auth` or legacy challenges without `qop`; servers that require only `auth-int` are unsupported. Digest snippets use cURL and read `MARDCHAPAR_DIGEST_USERNAME` and `MARDCHAPAR_DIGEST_PASSWORD` from the shell.

**OAuth 1.0** signs requests with HMAC-SHA1 using four session variables: consumer key, consumer secret, access token, and token secret. **OAuth 2.0 (Client Credentials)** exchanges an ID and secret for a Bearer token on each Send. Enter the access token URL, add scopes if required, and choose Basic Auth or form body for the client credentials. These flows require HTTPS or loopback HTTP. Tokens from the exchange are not saved. Code snippets are unavailable for both OAuth modes.

**Hawk Authentication** uses ID and key variables, SHA-256, and an optional payload hash. **AWS Signature (SigV4)** uses access and secret key variables, a region, a service name, and a session token variable for temporary credentials. Both sign the request on Send and require HTTPS or loopback HTTP. Code snippets are unavailable for these modes.

**Akamai EdgeGrid** signs requests with your Akamai access token, client token, and client secret from session variables. It signs up to 128 KiB of a POST body and does not sign custom headers.

**ASAP (Atlassian)** generates an RS256 Bearer token valid for one hour. Enter the issuer, audience, key ID, and optional subject. Set the private key in a session variable as single-line Base64 DER (unencrypted RSA PKCS#8). Both modes require HTTPS or loopback HTTP and are available through Send.

**NTLM** is unsupported. An endpoint that responds with `WWW-Authenticate: NTLM` requires a connection-bound handshake. Selecting HTTP/1.1 alone does not enable it.

### Generate request code

In the HTTP client, open **Code**, choose **cURL**, **Python**, or **Node.js**, and click **Generate**. The preview uses the prepared method, URL, headers, and body. It runs the pre-request script with a copy of session variables without contacting the server or changing the draft. Review resolved values for credentials before sharing.

- Run cURL in a POSIX shell such as Bash. cURL previews do not support NUL characters in text bodies.
- Run the Python snippet with `python3 request.py` or the Node.js snippet with `node request.cjs`. Both use their standard libraries over HTTP/1.1 and write the response body to standard output.

For a binary body, set `MARDCHAPAR_TEST_FILE` to the fixture path before running the snippet, for example `export MARDCHAPAR_TEST_FILE='./examples/quick-start.json'`. Post-response scripts and fixture bytes are not included in the generated code.

## Local automation

Go to **Settings → Local API** to start an optional API for listing workspaces, collections, saved requests, and analytics. Use the displayed loopback URL and send the session key as `X-API-Key`. See the [Local API reference](docs/local-api.md) for routes, pagination, and a curl example.

Use `GET /api-catalog/discovery-services` to search saved collections by name and list their request counts.

For request metrics, choose a workspace and open **Analytics → Start recording**. This records daily counts, HTTP statuses, and timing totals locally. Stop recording or clear the workspace's totals from the same panel. Nothing is uploaded.

## Build and run

Install a current stable Rust toolchain, Node.js 22+, and the [Tauri 2 system prerequisites](https://v2.tauri.app/start/prerequisites/) for your OS. On Debian family systems, development typically requires `build-essential`, `pkg-config`, `libwebkit2gtk-4.1-dev` and `libayatana-appindicator3-dev`. Fetching build dependencies requires access to package registries or a populated local cache.

```sh
npm ci
npm run desktop -- dev
```

To build a standalone executable with embedded UI assets:

```sh
npm run desktop -- build --no-bundle --debug
./src-tauri/target/debug/mardchapar
```

The standalone app starts without a development server or internet access. In a running app, open **Settings → Storage** to find the local SQLite database.

On Linux, if GTK finds incomplete GNOME font settings that can crash Wayland startup, mardChapar selects X11 for that launch when an X11 or XWayland display is available. An explicit `GDK_BACKEND` setting takes precedence. To use X11 with an older build, run `GDK_BACKEND=x11 ./src-tauri/target/debug/mardchapar`.

The native Linux executable also filters Snap paths inherited from terminals such as VS Code's. It uses host GTK and GIO modules so a Snap runtime cannot conflict with the host C library.

## Verification

Run `npm ci`, `npm test`, `npm run typecheck`, and `npm run build` at the workspace root (Node.js 22 in CI). Run `cargo fmt --manifest-path src-tauri/Cargo.toml --all --check`, `cargo clippy --manifest-path src-tauri/Cargo.toml --locked --all-targets -- -D warnings`, and `cargo test --manifest-path src-tauri/Cargo.toml --locked` with stable Rust. Build the frontend before running the desktop compile check with `cargo check --manifest-path src-tauri/Cargo.toml --locked --features custom-protocol`.

Use `Ctrl/⌘ K` for search and commands, `Ctrl/⌘ Enter` to send, `Escape` to cancel the selected request, and `Ctrl/⌘ S` to save. The full list is under **Settings → Keyboard shortcuts**.

See [Architecture](ARCHITECTURE.md), [Security](SECURITY.md), [Feature matrix](FEATURE_MATRIX.md), [Roadmap](ROADMAP.md), [Contributing](CONTRIBUTING.md), and [Releasing](docs/releasing.md). The [offline guide](frontend/src/features/guide/articles.ts) is also packaged in the app. See the feature matrix for planned capabilities, including collection runners and additional protocols.

```sh
npm test
cargo test --locked --manifest-path src-tauri/Cargo.toml
npm run desktop -- build --no-bundle --debug
bash scripts/offline-linux.sh
```

The Linux smoke test needs a built standalone binary, Bubblewrap with user namespaces enabled, Xvfb, xauth, D-Bus, `tauri-driver`, `WebKitWebDriver` compatible with the local WebKitGTK, cURL, Node.js, OpenSSL, and Python 3 with its SQLite module. It starts with fresh application data and a network namespace containing only loopback. Pass a binary path to test a different build, or set `MARDCHAPAR_TEST_PYTHON` to select a Python installation. Set `MARDCHAPAR_ACCEPTANCE_EXECUTION_ONLY=1` to run only the cancellation and concurrency checks under the same isolation.

export const articles = [
  {
    title: "Document and share a collection",
    summary: "Add collection notes and exchange a snapshot offline.",
    steps: [
      "Open Collections and select Overview on a collection. Check its request count and save a description for the next person.",
      "Choose Prepare collection JSON to review and copy the snapshot. It includes the saved request templates and their scripts.",
      "Paste the snapshot into Import collection, review the request names, and save it under an unused collection name. Review imported scripts before sending.",
    ],
    example: "Describe how to use your team's example endpoints, then give a teammate a copy of the collection.",
  },
  {
    title: "Inspect request variables and share an environment",
    summary: "Find missing variables and exchange selected environment values offline.",
    steps: [
      "Open Variables and look under Variables used in this request. Each entry lists its request fields and where its current value comes from. Missing and empty values are marked.",
      "To share values, select the environment in Environments, choose Share environment, and check only the variables you want to include. Prepare the JSON and copy it. The selected values are in plain text.",
      "Paste the JSON into Import environment, review the variable names, and add it as a new session environment. Select it when you are ready to use it.",
    ],
    example: "Share base_url and leave api_token unchecked. The recipient can set their own token in Variables.",
  },
  {
    title: "Capture response text and use dynamic variables",
    summary: "Save part of a response, or generate a request ID and timestamp.",
    steps: [
      "In the response Body, select the exact text you want to reuse and choose Save selection as variable.",
      "Name it and use the placeholder in a later request. Captured values stay in this workspace session.",
      "Use {{$guid}}, {{$timestamp}}, or {{$isoTimestamp}} in a request to generate a UUID or timestamp when sending or previewing code.",
    ],
    example: "Set X-Request-ID to {{$guid}} and refer to the same ID in the request body.",
  },
  {
    title: "Switch targets with session environments",
    summary: "Use one request with different variable values for local and staging.",
    steps: [
      "Open Environments and create a group called Local. Add a variable called base_url with your local server address.",
      "Create another group called Staging with a different base_url. Use {{base_url}}/health in a request and switch Active environment to change targets.",
      "If a variable has the same name in Variables, it takes precedence. Remove that session variable to use the active environment value again.",
      "Rename the active environment or duplicate it to copy its variables and on/off settings. Clear a variable checkbox to pause use of that value, then recheck it to restore use.",
    ],
    example: "Environment values are masked in the editor and clear when the app closes.",
  },
  {
    title: "Visualize a JSON response and save an example",
    summary: "Read JSON as a table and keep a reviewed response with a saved request.",
    steps: [
      "Open Visualize after sending a request that returns complete JSON. If it contains multiple top-level arrays, select which one to display.",
      "To capture an example, save the request to a collection and send it without draft edits.",
      "Open Examples and choose Save response as example. Name it and review the body for sensitive data. Reopen the saved request to inspect its examples without sending it again.",
    ],
    example: "An items array of records becomes one row per item, with the record keys as columns.",
  },
  {
    title: "Search a response and inspect its cookies",
    summary: "Find text in the response preview and see what cookies the server sent.",
    steps: [
      "Send a request and open Body in the Response panel. Enter the text to find in Find in body.",
      "Use Previous and Next to move between matches. Search covers the displayed preview, even if the response was truncated.",
      "Open Cookies to see each Set-Cookie header with its value and attributes. Use request Settings if you want to capture and reuse cookies.",
    ],
    example: "Search for a+b to match A+B without matching axb.",
  },
  {
    title: "Reuse session cookies and diagnose a request",
    summary: "Keep cookies for later requests and see where a send failed.",
    steps: [
      "Open request Settings and enable Use session cookies before sending the request that sets them.",
      "Send another request to the same origin. Cookies are kept in memory for this workspace. Use Clear workspace cookies to discard them.",
      "Open Diagnostics after a send. Check the HTTP version and timings, or use the reported failure stage to decide what to check next.",
    ],
    example: "For a 401 response, check authorization and look for a session cookie in the Cookies tab.",
  },
  {
    title: "Cancel a request or change the queue limit",
    summary: "Manage simultaneous sends and identify timeouts separately from cancellation.",
    steps: [
      "While the selected tab is sending or queued, choose Cancel or press Escape. Other tabs keep running.",
      "To change the device-wide limit, open app Settings → HTTP / Network. Requests wait in order, and waiting does not count toward the request timeout.",
      "If a send fails, expand Technical details for the error code and stage. Use the nearby action to edit the request. Retrying could repeat effects on the server.",
    ],
    example: "Set the limit to 1 and send in two tabs. Cancel the waiting tab; the first send continues.",
  },
  {
    title: "Discover services in the local API catalog",
    summary: "Search saved collections by name and see how many request templates each contains.",
    steps: [
      "Save requests to a named collection for the service you want to list.",
      "In Settings → Local API, click Start local API and Show API key.",
      "Send GET /api-catalog/discovery-services to the displayed base URL with the X-API-Key header. Use search to find a collection and workspaceId to limit the results to one workspace.",
      "To read another page, pass meta.nextCursor as cursor with the same filters. A null nextCursor means you have reached the end.",
    ],
    example: "Try /api-catalog/discovery-services?search=billing&limit=10. The catalog reads saved collections without contacting their servers.",
  },
  {
    title: "Measure local request activity",
    summary: "See request counts, response status, success rate, and duration in a workspace.",
    steps: [
      "Choose a workspace, open Analytics, and click Start recording.",
      "Send HTTP requests, then return to Analytics. Pick a time range to review calls and status codes.",
      "In Settings → Local API, start the server. Send GET /analytics-metadata?include=parameters,response to the displayed base URL with the current X-API-Key to discover reports and their schemas.",
      "To read the report through the Local API, send GET /analytics?resource=workspace&metrics=api_calls with the current X-API-Key.",
      "Use Stop recording to pause collection or Clear analytics to remove the workspace’s totals.",
    ],
    example: "Analytics are stored on your device. URLs, request bodies, and credentials are excluded.",
  },
  {
    title: "List workspace data through the Local API",
    summary: "Read workspace, collection, and saved request names from a local script.",
    steps: [
      "In Settings → Local API, click Start local API and Show API key.",
      "Send GET to the displayed Base URL plus /workspaces. Set the X-API-Key header to the displayed key.",
      "To list collections, send GET /workspaces/{workspaceId}/collections. To list requests in one collection, append /{collectionId}/requests to that path.",
      "To read another page, add ?after= followed by the nextAfter value. When nextAfter is null, you have reached the end.",
    ],
    example: "The API only listens on this device. Click Stop local API to close it and invalidate the key.",
  },
  {
    title: "Quick start: Send, save, and test a request",
    summary: "Send a local GET request, create a collection, and save a JavaScript test.",
    steps: [
      "From the project directory, run: python3 -m http.server 8765 --bind 127.0.0.1 --directory examples",
      "In HTTP client, choose New request. Select GET, enter http://127.0.0.1:8765/quick-start.json, and click Send. The response should show 200 OK and a JSON message.",
      "Click Save request. Name the request Local greeting, choose New collection, and name it Getting started. Click Save request in the dialog.",
      "Open Post-response, choose Insert status 200 test, then click Send. Check for PASS under Tests in the right sidebar. Click Save request again to keep the script.",
      "Reopen the request from Collections → Getting started. Send it again to rerun the saved test.",
    ],
    example: "Leave the example server running while you send requests. The collection and test stay on this device.",
  },
  {
    title: "Use path and query parameters",
    summary: "Fill a URL path from named values and add query parameters.",
    steps: [
      "Enter localhost:8080/customers/:id. Include https:// explicitly when the endpoint uses TLS.",
      "Open Path, choose Add row, and enter id as its name and north/42 as its value.",
      "Add query parameters in Query or type them after ? in the URL. Send the request or preview it in Code.",
    ],
    example: "The path value north/42 is sent as north%2F42. Saved requests keep the placeholder and its value.",
  },
  {
    title: "Authorize a request",
    summary: "Send a Basic or Bearer authorization header using session variables.",
    steps: [
      "Open Variables and set the name and value of each credential.",
      "In Authorization, select Basic Auth or Bearer Token and enter the variable names without braces.",
      "Disable any manually added Authorization header row, then send. Saved requests keep the variable names; set the values again after relaunch.",
    ],
    example: "Set a variable named dev-token, choose Bearer Token, and enter dev-token as the token variable.",
  },
  {
    title: "Use an API key with a public API",
    summary: "Set up a key from your API provider and send it in the required location.",
    steps: [
      "Check the API documentation for the required auth type, key name, and location. Get your own key from the provider.",
      "In Variables, set a name such as service-key and enter the key as its value.",
      "In Authorization, select API Key. Enter the key name and the variable name, then choose Header or Query parameter to match the documentation.",
      "Send the request to the provider’s HTTPS URL. For a 401 or 403 response, check the key, its access permissions, and the API’s response.",
    ],
    example: "If the API expects an X-API-Key header, select Header, enter X-API-Key as the key name, and use service-key as the key value variable.",
  },
  {
    title: "Answer a Digest Auth challenge",
    summary: "Use session credentials to authenticate to a server that requires HTTP Digest.",
    steps: [
      "Set username and password values under Variables. In Authorization, select Digest Auth and enter the variable names.",
      "Disable any manual Authorization header and send the request. The client retries once when the server sends a supported Digest challenge. The response panel shows the final response.",
      "The client supports MD5, SHA-256, and SHA-512-256 with qop=auth, and legacy challenges without qop. A server that requires auth-int alone will return 401.",
      "For code generation, select cURL and set MARDCHAPAR_DIGEST_USERNAME and MARDCHAPAR_DIGEST_PASSWORD in the shell that runs the command.",
    ],
    example: "If the server still responds with 401, check the WWW-Authenticate response header and confirm your credentials.",
  },
  {
    title: "Sign a request with OAuth 1.0",
    summary: "Use existing consumer and token credentials to sign each request with HMAC-SHA1.",
    steps: [
      "Enter the consumer key, consumer secret, access token, and token secret as separate session variables.",
      "In Authorization, choose OAuth 1.0 and enter the four variable names. Disable any manual Authorization header.",
      "Send the request. The client signs the final method, URL, query, and URL-encoded form fields and adds an Authorization header.",
    ],
    example: "For a 401, check the credential values, signature method required by the provider, and your system clock.",
  },
  {
    title: "Get an OAuth 2.0 token with client credentials",
    summary: "Obtain a Bearer token for a service account on each send.",
    steps: [
      "Set the client ID and client secret as separate session variables.",
      "In Authorization, choose OAuth 2.0 (Client Credentials), enter the provider’s access token URL and variable names, and add scopes if required.",
      "Use Basic Auth header unless the provider expects credentials in the token request’s form body.",
      "Send the API request. The app fetches a fresh token, uses it once, and shows the API response. The credentials and token are kept out of the saved request.",
    ],
    example: "Use HTTPS for the token and API URLs. HTTP is accepted for local loopback servers used in testing.",
  },
  {
    title: "Sign a request with Hawk",
    summary: "Use a Hawk ID and shared key to sign the request with SHA-256.",
    steps: [
      "Set the Hawk ID and key as separate session variables. Choose Hawk Authentication in Authorization and enter the variable names.",
      "Enable Include payload hash if the server requires it. Enter the request body and its content type as usual.",
      "Send the request. The app creates a new timestamp and nonce for each send.",
    ],
    example: "If the server rejects the timestamp, check that your system clock is synchronized.",
  },
  {
    title: "Sign an AWS request with SigV4",
    summary: "Authorize requests to an AWS service using an access key and signing region.",
    steps: [
      "Set the AWS access key and secret access key in Variables. Add the session token if you use temporary credentials.",
      "Choose AWS Signature (SigV4) in Authorization. Enter the variable names, signing region, and AWS service name.",
      "Send the request. The app signs the headers and request payload without exposing the secret key or changing the URL.",
    ],
    example: "For an S3 endpoint in us-west-2, set the region to us-west-2 and the service to s3.",
  },
  {
    title: "Sign a request with Akamai EdgeGrid",
    summary: "Send an authenticated request to an Akamai API.",
    steps: [
      "Set the Akamai access token, client token, and client secret as separate session variables.",
      "In Authorization, choose Akamai EdgeGrid and enter the three variable names.",
      "Use the API hostname associated with your credentials and click Send. Each send gets a fresh timestamp and nonce.",
    ],
    example: "The signer covers up to 128 KiB of a POST body. Custom headers are not signed.",
  },
  {
    title: "Sign an Atlassian ASAP token",
    summary: "Use a registered RSA key to authenticate to an ASAP service.",
    steps: [
      "Set the unencrypted RSA PKCS#8 private key as single-line Base64 DER in a session variable.",
      "Choose ASAP (Atlassian) in Authorization. Enter the private key variable name and the issuer, audience, and key ID registered for the service.",
      "Set the subject if required; otherwise it defaults to the issuer. Send the request to generate a fresh RS256 Bearer token valid for one hour.",
    ],
    example: "Use the key ID associated with the issuer’s public key so the recipient can verify the token.",
  },
  {
    title: "Recognize an NTLM authentication challenge",
    summary: "Identify a service that requires Windows NTLM authentication.",
    steps: [
      "If the server responds with 401, open the response headers and look for WWW-Authenticate: NTLM.",
      "NTLM requires its own connection-bound handshake. Selecting HTTP/1.1 does not add NTLM support.",
      "Use a client that supports NTLM, or ask the service administrator which other authorization types the endpoint accepts.",
    ],
    example: "A server can offer NTLM alongside another authentication type in separate response headers.",
  },
  {
    title: "Trust a private CA for an HTTPS request",
    summary: "Verify an HTTPS server using a PEM CA file.",
    steps: [
      "Enter the HTTPS URL and open Settings inside the request editor.",
      "Click Choose CA file and select a PEM file containing CA certificates.",
      "Send the request. The server still has to present a certificate for the URL’s hostname. Select the CA file again after reopening the request.",
    ],
    example: "For generated code, configure CA trust in the runtime where you run the snippet.",
  },
  {
    title: "Configure request settings",
    summary: "Set a request timeout and choose whether to use HTTP/1.1.",
    steps: [
      "In HTTP client, open Settings among the request tabs.",
      "Adjust Timeout (ms), or choose HTTP/1.1 to troubleshoot HTTP/2 compatibility. Leave Auto selected for normal version negotiation.",
      "Click Send and check the version next to the response status. Save the request to reuse its settings.",
    ],
    example: "Generate cURL from the Code tab to see the HTTP/1.1 option carried into the command.",
  },
  {
    title: "Organize requests in collections",
    summary: "Create a named group before saving requests to it.",
    steps: [
      "Open Collections in your workspace and choose New collection.",
      "Enter a name and click Create collection. Choose that group when you save a request.",
      "Click the pencil next to a collection name to rename it. Its saved requests stay in the collection.",
    ],
    example: "Create separate collections for Billing and Account API requests in the same workspace.",
  },
  {
    title: "Configure request headers",
    summary: "Choose common header names and turn individual rows on or off.",
    steps: [
      "Open Headers and choose Add row. Start typing a name to see suggestions, or enter your own header.",
      "Clear a row’s checkbox to keep the value for later without sending it. The checkbox state is saved with the request.",
      "Add an enabled Content-Type row if your API expects a different media type from the default for your body format.",
    ],
    example: "Add Accept: application/json to ask the API to return JSON.",
  },
  {
    title: "Send a local test data file",
    summary: "Attach a local fixture as raw binary request data.",
    steps: [
      "Under Body, choose Binary file and select Choose test file. Pick a file up to 1 MiB.",
      "If the API requires a specific media type, set Content-Type in Headers. The default is application/octet-stream.",
      "Click Send to submit the file to your request URL. Choose the file again when you reopen a saved request.",
    ],
    example: "To run a binary cURL preview, set MARDCHAPAR_TEST_FILE to the local file path in your shell before pasting the command.",
  },
  {
    title: "Generate code from an HTTP request",
    summary: "Copy the current request as cURL, Python, or Node.js.",
    steps: [
      "Fill in the URL, method, headers, and body in HTTP client.",
      "Open Code, select a format, and click Generate. The preview runs the pre-request script and resolves variables without sending anything.",
      "Copy the code and run it in your shell or language runtime. For a binary body, set MARDCHAPAR_TEST_FILE to the fixture path first.",
    ],
    example: "Save the Node.js snippet as request.cjs and run node request.cjs. Review resolved credentials before sharing.",
  },
  {
    title: "Send and test an HTTP request",
    summary: "Use the HTTP client and JavaScript hooks with a reachable API.",
    steps: [
      "Open HTTP client, enter the method and URL, and configure query parameters, headers, or a body.",
      'In Pre-request, try mc.setvariable("route", "health") with a URL ending in /{{route}}.',
      'In Post-response, try mc.test("Status is OK", () => mc.response.status === 200).',
      "Click Send. In the right sidebar, open Tests to see assertions or Console Logs to see what the scripts printed.",
    ],
    example: "Use a server on localhost to send requests without internet access.",
  },
  {
    title: "Create and switch workspaces",
    summary: "Keep API projects organized on one device.",
    steps: [
      "Choose New workspace from the overview or the sidebar.",
      "Enter a unique name. Your new workspace becomes active immediately.",
      "Use the toolbar selector or the workspace list to switch. The application remembers your last selection.",
    ],
    example: "Example: Create “Billing API” and “Local sandbox” to give each project a named workspace.",
  },
  {
    title: "Find your local data",
    summary: "See where workspaces and preferences are kept.",
    steps: [
      "Open Settings and find the path under Storage.",
      "mardChapar uses a SQLite database in your OS application data directory. Leave it in place while the app is open.",
    ],
    example: "Your workspace list and theme are available when you relaunch mardChapar.",
  },
  {
    title: "Navigate with the keyboard",
    summary: "Jump to guide search or create a workspace.",
    steps: [
      "Use Ctrl+K (Cmd+K on Mac) to open the offline guide search.",
      "Use Ctrl+Shift+N (Cmd+Shift+N on Mac) to create a workspace.",
      "Use Tab and Shift+Tab to move among controls. Press Escape to close a workspace dialog.",
    ],
    example: "Try searching for “SQLite” in this guide.",
  },
] as const;

export function searchArticles(query: string) {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return articles.filter(({ title, summary, steps, example }) => {
    const content = [title, summary, ...steps, example].join(" ").toLowerCase();
    return terms.every((term) => content.includes(term));
  });
}

use std::fmt::Write;

use reqwest::Method;
use serde::{Deserialize, Serialize};

use super::{
    authorization::SendAuthorization,
    curl,
    transport::{PreparedBody, PreparedRequest},
};

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SnippetFormat {
    Curl,
    Python,
    Node,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snippet {
    pub text: String,
    pub needs_test_file: bool,
}

pub(super) fn render(
    request: &PreparedRequest<'_>,
    format: SnippetFormat,
) -> Result<Snippet, String> {
    let text = match format {
        SnippetFormat::Curl => curl::render(request)?,
        SnippetFormat::Python | SnippetFormat::Node => {
            if matches!(request.authorization, SendAuthorization::Digest(_)) {
                return Err("Choose cURL to generate a snippet for Digest authorization.".into());
            }
            if request.method == Method::CONNECT {
                return Err("Python and Node.js previews do not support CONNECT tunnels.".into());
            }
            if request.method == Method::HEAD && !matches!(request.body, PreparedBody::None) {
                return Err("Code previews do not support HEAD requests with a body.".into());
            }
            if matches!(format, SnippetFormat::Node)
                && request
                    .method
                    .as_str()
                    .bytes()
                    .any(|byte| byte.is_ascii_lowercase())
            {
                return Err("The Node.js HTTP client uppercases method names. Choose Python or cURL to preserve this method.".into());
            }
            render_native(request, format)?
        }
    };
    Ok(Snippet {
        text,
        needs_test_file: matches!(request.body, PreparedBody::File),
    })
}

fn render_native(request: &PreparedRequest<'_>, format: SnippetFormat) -> Result<String, String> {
    let target = if let Some(query) = request.url.query() {
        format!("{}?{query}", request.url.path())
    } else {
        request.url.path().to_owned()
    };
    let url = literal(request.url.as_str())?;
    let target = literal(&target)?;
    let method = literal(request.method.as_str())?;
    let mut headers = String::from("[\n");
    for (name, value) in &request.headers {
        let value = std::str::from_utf8(value.as_bytes())
            .map_err(|_| "Code previews require text header values.")?;
        writeln!(headers, "    {},", literal(&[name.as_str(), value])?)
            .map_err(|_| "Could not format the request headers.")?;
    }
    headers.push(']');

    let timeout = request.timeout_ms;
    let binary = matches!(request.body, PreparedBody::File);
    let mut text = String::new();
    if matches!(format, SnippetFormat::Python) {
        let body = match &request.body {
            PreparedBody::None => "None".into(),
            PreparedBody::Text(body) => format!("{}.encode(\"utf-8\")", literal(body)?),
            PreparedBody::File => "Path(os.environ[\"MARDCHAPAR_TEST_FILE\"]).read_bytes()".into(),
        };
        text.push_str(
            "import http.client\nimport shutil\nimport sys\nfrom urllib.parse import urlsplit\n",
        );
        if binary {
            text.push_str("import os\nfrom pathlib import Path\n");
        }
        write!(text, r#"
url = urlsplit({url})
headers = {headers}
body = {body}
connection_type = http.client.HTTPSConnection if url.scheme == "https" else http.client.HTTPConnection
connection = connection_type(url.netloc, timeout={timeout} / 1000)

try:
    connection.putrequest({method}, {target},
                          skip_host=any(name == "host" for name, _ in headers),
                          skip_accept_encoding=True)
    for name, value in headers:
        connection.putheader(name, value.encode("utf-8"))
    if body is not None:
        connection.putheader("Content-Length", str(len(body)))
    connection.endheaders(body)
    with connection.getresponse() as response:
        shutil.copyfileobj(response, sys.stdout.buffer)
finally:
    connection.close()
"#).map_err(|_| "Could not format the Python snippet.")?;
    } else {
        let body = match &request.body {
            PreparedBody::None => "undefined".into(),
            PreparedBody::Text(body) => format!("Buffer.from({}, \"utf8\")", literal(body)?),
            PreparedBody::File => "readFileSync(process.env.MARDCHAPAR_TEST_FILE)".into(),
        };
        text.push_str(
            "const http = require(\"node:http\");\nconst https = require(\"node:https\");\n",
        );
        if binary {
            text.push_str("const { readFileSync } = require(\"node:fs\");\n");
        }
        write!(text, r#"
const url = new URL({url});
const headers = {headers};
const body = {body};
if (!headers.some(([name]) => name === "host")) headers.push(["host", url.host]);
if (body !== undefined) headers.push(["content-length", String(body.length)]);

const client = url.protocol === "https:" ? https : http;
const request = client.request(url, {{
    method: {method},
    path: {target},
    headers: headers.flatMap(([name, value]) => [name, Buffer.from(value, "utf8").toString("latin1")]),
    setHost: false,
    signal: AbortSignal.timeout({timeout}),
}}, (response) => response.pipe(process.stdout));
request.end(body);
"#).map_err(|_| "Could not format the Node.js snippet.")?;
    }
    Ok(text)
}

fn literal(value: &(impl Serialize + ?Sized)) -> Result<String, String> {
    serde_json::to_string(value).map_err(|_| "Could not format a request value.".into())
}

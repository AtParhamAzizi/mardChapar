use std::{
    io::{BufRead, BufReader, Read, Write},
    net::TcpListener,
    sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    },
    thread,
    time::Duration,
};

use base64::{Engine, engine::general_purpose::STANDARD};
use mardchapar::http::{
    ApiKeyLocation, Authorization, BodyMode, ClientAuthentication, Field, HttpEngine, HttpInput,
    RequestHeader, SnippetFormat,
};
use serde_json::{Value, json};

fn input(method: &str, address: &str) -> Result<HttpInput, serde_json::Error> {
    serde_json::from_value(json!({
        "request": {
            "method": method, "url": address, "query": [], "headers": [],
            "bodyMode": "none", "body": "", "timeoutMs": 2000
        },
        "before": "", "after": "", "variables": {},
    }))
}

fn serve(
    requests: usize,
    respond: impl Fn(&str, &[String], &str) -> (u16, Vec<u8>) + Send + 'static,
) -> std::io::Result<String> {
    serve_bytes(requests, move |line, headers, body| {
        respond(line, headers, &String::from_utf8_lossy(body))
    })
}

fn serve_bytes(
    requests: usize,
    respond: impl Fn(&str, &[String], &[u8]) -> (u16, Vec<u8>) + Send + 'static,
) -> std::io::Result<String> {
    serve_with_headers(requests, move |line, headers, body| {
        let (status, response) = respond(line, headers, body);
        (status, response, "")
    })
}

fn serve_with_headers(
    requests: usize,
    respond: impl Fn(&str, &[String], &[u8]) -> (u16, Vec<u8>, &'static str) + Send + 'static,
) -> std::io::Result<String> {
    let listener = TcpListener::bind("127.0.0.1:0")?;
    let address = format!("http://{}", listener.local_addr()?);
    listener.set_nonblocking(true)?;
    thread::spawn(move || {
        for _ in 0..requests {
            let deadline = std::time::Instant::now() + Duration::from_secs(4);
            let mut socket = loop {
                match listener.accept() {
                    Ok((socket, _)) => break socket,
                    Err(error)
                        if error.kind() == std::io::ErrorKind::WouldBlock
                            && std::time::Instant::now() < deadline =>
                    {
                        thread::sleep(Duration::from_millis(5))
                    }
                    Err(_) => return Ok::<_, std::io::Error>(()),
                }
            };
            socket.set_read_timeout(Some(Duration::from_secs(2)))?;
            let mut reader = BufReader::new(&mut socket);
            let mut line = String::new();
            reader.read_line(&mut line)?;
            let headers = reader
                .by_ref()
                .lines()
                .map_while(Result::ok)
                .take_while(|line| !line.is_empty())
                .collect::<Vec<_>>();
            let length = headers
                .iter()
                .find_map(|line| {
                    line.to_ascii_lowercase()
                        .strip_prefix("content-length:")?
                        .trim()
                        .parse::<usize>()
                        .ok()
                })
                .unwrap_or(0);
            let mut body = vec![0; length];
            reader.read_exact(&mut body)?;
            let (status, response, extra) = respond(line.trim_end(), &headers, &body);
            write!(
                socket,
                "HTTP/1.1 {status} fixture\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\nX-Fixture: loopback\r\n{extra}\r\n",
                response.len(),
            )?;
            if !line.starts_with("HEAD ") {
                socket.write_all(&response)?;
            }
        }
        Ok(())
    });
    Ok(address)
}

#[tokio::test]
async fn authorization_resolves_session_values() -> Result<(), Box<dyn std::error::Error>> {
    let address = serve(2, |_, headers, _| {
        let authorization = headers
            .iter()
            .filter_map(|row| row.strip_prefix("authorization: "))
            .collect::<Vec<_>>();
        (
            200,
            serde_json::to_vec(&authorization).expect("fixture JSON"),
        )
    })?;
    let engine = HttpEngine::default();
    for (authorization, expected) in [
        (
            json!({"kind": "basic", "usernameVariable": "user", "passwordVariable": "password"}),
            "Basic YWRhOnBhc3M6d29yZA==",
        ),
        (
            json!({"kind": "bearer", "tokenVariable": "token"}),
            "Bearer sample-token",
        ),
    ] {
        let mut draft = input("GET", &address)?;
        draft.request.authorization = serde_json::from_value(authorization)?;
        draft.request.headers.push(RequestHeader {
            name: "Authorization".into(),
            value: "Manual sample".into(),
            disabled: true,
        });
        draft.before = r#"mc.setvariable('user', 'ada'); mc.setvariable('password', 'pass:word'); mc.setvariable('token', 'sample-token');"#.into();
        let result = engine.run(draft).await;
        assert_eq!(result.error, None);
        let observed: Value = serde_json::from_str(&result.response.expect("HTTP response").body)?;
        assert_eq!(observed, json!([expected]));
    }
    let mut conflict = input("GET", &address)?;
    conflict.request.authorization =
        serde_json::from_value(json!({"kind": "bearer", "tokenVariable": "token"}))?;
    conflict.request.headers.push(RequestHeader {
        name: "AUTHORIZATION".into(),
        value: "Manual sample".into(),
        disabled: false,
    });
    let result = engine.run(conflict).await;
    assert!(result.attempt.is_none());
    assert!(
        result
            .error
            .is_some_and(|error| error.contains("Disable the Authorization"))
    );
    Ok(())
}

#[tokio::test]
async fn oauth2_exchanges_client_credentials_before_sending_the_api_request()
-> Result<(), Box<dyn std::error::Error>> {
    let address = serve(4, |line, headers, body| {
        let authorization = headers
            .iter()
            .find_map(|row| row.strip_prefix("authorization: "));
        if line.starts_with("POST /token/") {
            let fields = form_urlencoded::parse(body.as_bytes())
                .collect::<std::collections::BTreeMap<_, _>>();
            assert_eq!(
                fields.get("grant_type").map(|value| value.as_ref()),
                Some("client_credentials")
            );
            assert_eq!(
                fields.get("scope").map(|value| value.as_ref()),
                Some("read write")
            );
            if line.starts_with("POST /token/basic ") {
                let expected = format!("Basic {}", STANDARD.encode("client%3A+id:secret%2B%25"));
                assert_eq!(authorization, Some(expected.as_str()));
                assert_eq!(fields.len(), 2);
                return (
                    200,
                    br#"{"access_token":"basic-token","token_type":"bearer"}"#.to_vec(),
                );
            }
            assert_eq!(authorization, None);
            assert_eq!(
                fields.get("client_id").map(|value| value.as_ref()),
                Some("client: id")
            );
            assert_eq!(
                fields.get("client_secret").map(|value| value.as_ref()),
                Some("secret+%")
            );
            return (
                200,
                br#"{"access_token":"body-token","token_type":"Bearer"}"#.to_vec(),
            );
        }
        assert!(line.starts_with("GET /api "));
        (
            200,
            serde_json::to_vec(&authorization).expect("fixture JSON"),
        )
    })?;
    let engine = HttpEngine::default();
    for (placement, authentication) in [
        ("basic", ClientAuthentication::Basic),
        ("body", ClientAuthentication::Body),
    ] {
        let mut draft = input("GET", &format!("{address}/api"))?;
        draft.request.authorization = Authorization::OAuth2 {
            token_url: format!("{address}/token/{placement}"),
            client_id_variable: "client-id".into(),
            client_secret_variable: "client-secret".into(),
            scope: "read write".into(),
            client_authentication: authentication,
        };
        draft
            .variables
            .insert("client-id".into(), json!("client: id"));
        draft
            .variables
            .insert("client-secret".into(), json!("secret+%"));
        let result = engine.run(draft).await;
        assert_eq!(result.error, None);
        let observed: Value = serde_json::from_str(&result.response.expect("API response").body)?;
        assert_eq!(observed, format!("Bearer {placement}-token"));
    }
    Ok(())
}

#[tokio::test]
async fn oauth2_token_redirect_never_reaches_the_resource_or_redirect_target()
-> Result<(), Box<dyn std::error::Error>> {
    let attempts = Arc::new(AtomicUsize::new(0));
    let seen = Arc::clone(&attempts);
    let address = serve_with_headers(2, move |line, _, _| {
        seen.fetch_add(1, Ordering::Relaxed);
        assert!(line.starts_with("POST /token "));
        (307, Vec::new(), "Location: /elsewhere\r\n")
    })?;
    let mut draft = input("GET", &format!("{address}/api"))?;
    draft.request.authorization = Authorization::OAuth2 {
        token_url: format!("{address}/token"),
        client_id_variable: "client-id".into(),
        client_secret_variable: "client-secret".into(),
        scope: "".into(),
        client_authentication: ClientAuthentication::Basic,
    };
    draft
        .variables
        .insert("client-id".into(), json!("fixture-client"));
    draft
        .variables
        .insert("client-secret".into(), json!("fixture-secret"));
    let engine = HttpEngine::default();
    let result = engine.run(draft).await;
    assert!(result.response.is_none());
    assert_eq!(
        result.error.as_deref(),
        Some("OAuth 2.0 token endpoint returned HTTP 307.")
    );
    assert_eq!(attempts.load(Ordering::Relaxed), 1);
    Ok(())
}

#[tokio::test]
async fn digest_auth_retries_a_supported_challenge_at_most_once()
-> Result<(), Box<dyn std::error::Error>> {
    let engine = HttpEngine::default();
    for (offers, expected_attempts) in [
        (
            concat!(
                "WWW-Authenticate: Basic realm=\"example\"\r\n",
                "WWW-Authenticate: Digest realm=\"example\", nonce=\"fixture\", qop=\"auth-int\"\r\n",
            ),
            1,
        ),
        (
            concat!(
                "WWW-Authenticate: Digest realm=\"example\", nonce=\"weak\", qop=\"auth\", algorithm=MD5\r\n",
                "WWW-Authenticate: Digest realm=\"example\", nonce=\"fixture\", qop=\"auth\", algorithm=SHA-256\r\n",
            ),
            2,
        ),
    ] {
        let attempts = Arc::new(AtomicUsize::new(0));
        let seen = Arc::clone(&attempts);
        let address = serve_with_headers(3, move |_, headers, _| {
            let count = seen.fetch_add(1, Ordering::Relaxed);
            let auth = headers
                .iter()
                .find_map(|row| row.strip_prefix("authorization: "));
            let response = json!({"first": count == 0, "auth": auth});
            (
                401,
                serde_json::to_vec(&response).expect("fixture JSON"),
                offers,
            )
        })?;
        let mut draft = input("GET", &address)?;
        draft.request.authorization = Authorization::Digest {
            username_variable: "user".into(),
            password_variable: "password".into(),
        };
        draft.variables.insert("user".into(), json!("alice"));
        draft
            .variables
            .insert("password".into(), json!("fixture-password"));
        let result = engine.run(draft).await;
        assert_eq!(result.error, None);
        let response = result.response.expect("HTTP response");
        assert_eq!(response.status, 401);
        assert_eq!(attempts.load(Ordering::Relaxed), expected_attempts);
        let observed: Value = serde_json::from_str(&response.body)?;
        if expected_attempts == 1 {
            assert_eq!(observed, json!({"first": true, "auth": null}));
        } else {
            let header = observed["auth"].as_str().expect("Digest header");
            assert!(header.starts_with("Digest "));
            assert!(header.contains("algorithm=SHA-256") && !header.contains("fixture-password"));
        }
    }
    Ok(())
}

#[tokio::test]
async fn api_keys_use_the_selected_location_in_sends_and_snippets()
-> Result<(), Box<dyn std::error::Error>> {
    let address = serve(2, |line, headers, _| {
        let keys = headers
            .iter()
            .filter_map(|row| row.strip_prefix("x-api-key: "))
            .collect::<Vec<_>>();
        (
            200,
            serde_json::to_vec(&json!([line, keys])).expect("fixture JSON"),
        )
    })?;
    let engine = HttpEngine::default();
    for (location, name, key, snippet, observed) in [
        (
            ApiKeyLocation::Header,
            "X-API-Key",
            "header-secret",
            "--header 'x-api-key: header-secret'",
            json!(["POST /items?limit=2 HTTP/1.1", ["header-secret"]]),
        ),
        (
            ApiKeyLocation::Query,
            "service_key",
            "a+b &é",
            "/items?limit=2&service_key=a%2Bb+%26%C3%A9",
            json!([
                "POST /items?limit=2&service_key=a%2Bb+%26%C3%A9 HTTP/1.1",
                []
            ]),
        ),
    ] {
        let make_draft = || -> Result<HttpInput, serde_json::Error> {
            let mut draft = input("POST", &format!("{address}/items?limit=2"))?;
            draft.request.authorization = Authorization::ApiKey {
                name: name.into(),
                value_variable: "key".into(),
                location,
            };
            draft.request.body_mode = BodyMode::Json;
            draft.request.body = "{}".into();
            draft.variables.insert("key".into(), json!(key));
            Ok(draft)
        };
        assert!(engine.curl_snippet(make_draft()?).await?.contains(snippet));
        let result = engine.run(make_draft()?).await;
        assert_eq!(result.error, None);
        assert_eq!(
            serde_json::from_str::<Value>(&result.response.expect("HTTP response").body)?,
            observed
        );
    }
    Ok(())
}

#[tokio::test]
async fn api_key_rejects_duplicate_parameters_before_sending()
-> Result<(), Box<dyn std::error::Error>> {
    let engine = HttpEngine::default();
    for (location, address, source, message) in [
        (
            ApiKeyLocation::Header,
            "http://localhost",
            "header",
            "matching header row",
        ),
        (
            ApiKeyLocation::Query,
            "http://localhost/?service%5Fkey=staged",
            "url",
            "matching query parameter",
        ),
        (
            ApiKeyLocation::Query,
            "http://localhost",
            "query",
            "matching query parameter",
        ),
    ] {
        let mut draft = input("GET", address)?;
        draft.request.authorization = Authorization::ApiKey {
            name: "service_key".into(),
            value_variable: "key".into(),
            location,
        };
        draft.variables.insert("key".into(), json!("fixture-key"));
        if source == "header" {
            draft.request.headers.push(RequestHeader {
                name: "Service_Key".into(),
                value: "staged".into(),
                disabled: false,
            });
        }
        if source == "query" {
            draft.request.query.push(Field {
                name: "service_key".into(),
                value: "staged".into(),
            });
        }
        let result = engine.run(draft).await;
        assert!(result.attempt.is_none());
        assert!(result.error.is_some_and(|error| error.contains(message)));
    }
    Ok(())
}

#[tokio::test]
async fn rejects_private_keys_and_ca_for_plain_http_before_sending()
-> Result<(), Box<dyn std::error::Error>> {
    let engine = HttpEngine::default();
    for (address, pem, expected) in [
        ("http://localhost", "", "requires an HTTPS"),
        (
            "https://localhost",
            "-----BEGIN PRIVATE KEY-----\nYWJj\n-----END PRIVATE KEY-----",
            "only CA certificates",
        ),
    ] {
        let mut draft = input("GET", address)?;
        draft.ca_pem = Some(pem.into());
        let result = engine.run(draft).await;
        assert!(result.attempt.is_none());
        assert!(result.error.is_some_and(|error| error.contains(expected)));
    }
    Ok(())
}

#[tokio::test]
async fn disabled_headers_are_omitted_from_send_and_curl() -> Result<(), Box<dyn std::error::Error>>
{
    let address = serve(1, |_, headers, _| {
        (200, serde_json::to_vec(headers).expect("fixture JSON"))
    })?;
    let draft = || -> Result<HttpInput, serde_json::Error> {
        let mut request = input("POST", &address)?;
        request.request.body_mode = BodyMode::Json;
        request.request.body = "{}".into();
        request.request.headers = serde_json::from_value(json!([
            { "name": "CONTENT-TYPE", "value": "{{missing}}", "disabled": true },
            { "name": "Content-Length", "value": "999", "disabled": true },
            { "name": "X-Staged", "value": "disabled", "disabled": true },
            { "name": "X-Staged", "value": "enabled" },
        ]))?;
        request.before = "mc.assert(mc.request.headers[0].disabled === true);".into();
        Ok(request)
    };
    let engine = HttpEngine::default();
    let preview = engine.curl_snippet(draft()?).await?;
    assert!(preview.contains("--header 'x-staged: enabled'"));
    assert!(preview.contains("--header 'content-type: application/json'"));
    assert!(!preview.contains("x-staged: disabled"));
    assert!(!preview.contains("content-length"));
    let result = engine.run(draft()?).await;
    assert_eq!(result.error, None);
    let observed: Vec<String> =
        serde_json::from_str(&result.response.expect("HTTP response").body)?;
    assert!(
        observed
            .iter()
            .any(|row| row == "content-type: application/json")
    );
    assert!(observed.iter().any(|row| row == "content-length: 2"));
    assert_eq!(
        observed
            .iter()
            .filter(|row| row.starts_with("x-staged:"))
            .map(String::as_str)
            .collect::<Vec<_>>(),
        ["x-staged: enabled"]
    );
    Ok(())
}

#[tokio::test]
async fn sends_test_files_as_raw_bytes_and_previews_curl_without_reading_them()
-> Result<(), Box<dyn std::error::Error>> {
    let address = serve_bytes(2, |_, headers, body| {
        let content_type = headers
            .iter()
            .find_map(|row| row.strip_prefix("content-type: "));
        (
            200,
            serde_json::to_vec(&json!({ "bytes": body, "contentType": content_type }))
                .expect("fixture JSON"),
        )
    })?;
    let bytes = [0, 255, b'\r', b'\n', 128];
    let mut draft = input("POST", &address)?;
    draft.request.body_mode = BodyMode::Binary;
    draft.request.body = "{{unused}}".into();
    let engine = HttpEngine::default();
    let preview = engine.curl_snippet(draft).await?;
    assert!(preview.contains("--header 'content-type: application/octet-stream'"));
    assert!(preview.contains("--data-binary '@-'"));
    assert!(preview.contains(" < \"${MARDCHAPAR_TEST_FILE:?"));
    for content_type in [None, Some("application/x-fixture")] {
        let mut draft = input("POST", &address)?;
        draft.request.body_mode = BodyMode::Binary;
        draft.file_data = Some(STANDARD.encode(bytes));
        if let Some(content_type) = content_type {
            draft.request.headers.push(RequestHeader {
                name: "Content-Type".into(),
                value: content_type.into(),
                disabled: false,
            });
        }
        let result = engine.run(draft).await;
        assert_eq!(result.error, None);
        let observed: Value = serde_json::from_str(&result.response.expect("HTTP response").body)?;
        assert_eq!(observed["bytes"], json!(bytes));
        assert_eq!(
            observed["contentType"],
            content_type.unwrap_or("application/octet-stream")
        );
    }
    Ok(())
}

#[tokio::test]
async fn snippet_reports_test_file_requirement_after_the_pre_request_script()
-> Result<(), Box<dyn std::error::Error>> {
    let engine = HttpEngine::default();
    for format in [SnippetFormat::Python, SnippetFormat::Node] {
        let mut draft = input("POST", "http://127.0.0.1:1")?;
        draft.before = "mc.request.bodyMode = 'binary';".into();
        let preview = engine.code_snippet(draft, format).await?;
        assert!(preview.needs_test_file);
        assert!(preview.text.contains("MARDCHAPAR_TEST_FILE"));
    }
    let mixed_case = input("Custom", "http://127.0.0.1:1")?;
    assert!(
        engine
            .code_snippet(mixed_case, SnippetFormat::Node)
            .await
            .is_err_and(|error| error.contains("uppercases"))
    );
    Ok(())
}

#[tokio::test]
async fn rejects_missing_invalid_and_large_test_files_before_sending()
-> Result<(), Box<dyn std::error::Error>> {
    let engine = HttpEngine::default();
    for (file, expected) in [
        (None, "Choose a test file"),
        (Some("not base64".into()), "Could not decode"),
        (
            Some(STANDARD.encode(vec![0; 1024 * 1024 + 1])),
            "1 MiB or smaller",
        ),
    ] {
        let mut draft = input("POST", "http://127.0.0.1:1")?;
        draft.request.body_mode = BodyMode::Binary;
        draft.file_data = file;
        let result = engine.run(draft).await;
        assert!(result.attempt.is_none());
        assert!(result.error.is_some_and(|error| error.contains(expected)));
    }
    Ok(())
}

#[tokio::test]
async fn forced_http1_is_kept_in_curl_and_exposes_the_response_version()
-> Result<(), Box<dyn std::error::Error>> {
    let address = serve(1, |line, _, _| {
        (
            200,
            serde_json::to_vec(&json!({"line": line})).expect("fixture JSON"),
        )
    })?;
    let engine = HttpEngine::default();
    let automatic = engine.curl_snippet(input("GET", &address)?).await?;
    assert!(!automatic.contains("--http1.1"));
    let draft = || -> Result<HttpInput, serde_json::Error> {
        let mut draft = input("GET", &address)?;
        draft.before = "mc.request.httpVersion = 'http1';".into();
        draft.after = "mc.assert(mc.response.httpVersion === 'HTTP/1.1');".into();
        Ok(draft)
    };
    let command = engine.curl_snippet(draft()?).await?;
    assert!(command.contains(" --http1.1 "));
    let result = engine.run(draft()?).await;
    assert_eq!(result.error, None);
    let response = result.response.expect("HTTP response");
    assert_eq!(response.http_version, "HTTP/1.1");
    let observed: Value = serde_json::from_str(&response.body)?;
    assert_eq!(observed["line"], "GET / HTTP/1.1");
    Ok(())
}

#[tokio::test]
async fn sends_standard_and_custom_methods_to_loopback() -> Result<(), Box<dyn std::error::Error>> {
    let methods = [
        "GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS", "CONNECT", "TRACE", "PROPFIND",
    ];
    let address = serve(methods.len(), |line, _, _| {
        let method = line.split(' ').next().unwrap_or_default();
        let status = if matches!(method, "HEAD" | "CONNECT") {
            405
        } else {
            200
        };
        (
            status,
            serde_json::to_vec(&json!({ "method": method })).expect("fixture JSON"),
        )
    })?;
    let engine = HttpEngine::default();
    for method in methods {
        let result = engine.run(input(method, &address)?).await;
        assert_eq!(result.error, None, "{method}");
        let response = result.response.expect("HTTP exchange completed");
        if method == "HEAD" {
            assert_eq!(response.status, 405);
            assert!(response.body.is_empty());
        } else {
            assert_eq!(
                serde_json::from_str::<Value>(&response.body)?["method"],
                method
            );
        }
    }
    Ok(())
}

#[tokio::test]
async fn scripts_edit_requests_and_reuse_values_from_a_response()
-> Result<(), Box<dyn std::error::Error>> {
    let address = serve(2, |line, headers, body| {
        let token = headers
            .iter()
            .find_map(|header| header.strip_prefix("x-test-token: ").map(str::to_owned))
            .unwrap_or_default();
        (
            201,
            serde_json::to_vec(&json!({ "line": line, "body": body, "token": token }))
                .expect("fixture JSON"),
        )
    })?;
    let engine = HttpEngine::default();
    let mut request = input("GET", &format!("{address}/{{{{route}}}}"))?;
    request.before = r#"
        mc.setvariable("route", "created");
        mc.setvariable("demo number", 42);
        mc.request.method = "POST";
        mc.request.bodyMode = "json";
        mc.request.body = '{"value":{{demo number}}}';
        mc.request.query.push({ name: "q", value: "A & B" });
        mc.setHeader("x-test-token", "sample");
        console.log("request prepared");
    "#
    .into();
    request.after = r#"
        mc.test("Created", () => mc.response.status === 201 && mc.response.header("X-Fixture") === "loopback");
        mc.test("Deliberate failure", () => mc.assert(false, "expected failure"));
        mc.setvariable("received", mc.response.json().token);
    "#.into();
    let result = engine.run(request).await;
    assert_eq!(result.error, None);
    let response: Value = serde_json::from_str(&result.response.expect("HTTP response").body)?;
    assert_eq!(response["body"], r#"{"value":42}"#);
    assert_eq!(response["line"], "POST /created?q=A+%26+B HTTP/1.1");
    assert_eq!(result.reports[0].logs, ["request prepared"]);
    assert!(result.reports[1].tests[0].passed);
    assert!(!result.reports[1].tests[1].passed);

    let mut next = input("GET", &format!("{address}/{{{{received}}}}"))?;
    next.variables = result.variables;
    next.before = r#"mc.assert(mc.getvariable("demo number") === 42);"#.into();
    let next = engine.run(next).await;
    assert_eq!(next.error, None);
    let response: Value = serde_json::from_str(&next.response.expect("HTTP response").body)?;
    assert_eq!(response["line"], "GET /sample HTTP/1.1");
    Ok(())
}

#[tokio::test]
async fn script_access_and_resource_limits_block_sends() -> Result<(), Box<dyn std::error::Error>> {
    let engine = HttpEngine::default();
    let mut sandbox = input("GET", "file:///unused")?;
    sandbox.before = "mc.test('No host APIs', () => typeof fetch === 'undefined' && typeof require === 'undefined' && typeof process === 'undefined');".into();
    let sandbox = engine.run(sandbox).await;
    assert!(sandbox.reports[0].tests[0].passed);
    for (script, expected) in [
        ("throw Error('script content')", "threw an exception"),
        ("while (true) {}", "execution limit"),
        ("new ArrayBuffer(64 * 1024 * 1024);", "script"),
        (r"mc.setHeader('invalid\nheader', 'value');", "invalid name"),
    ] {
        let mut request = input("GET", "http://127.0.0.1:1")?;
        request.before = script.into();
        let result = engine.run(request).await;
        assert!(result.response.is_none());
        assert!(
            result
                .error
                .as_deref()
                .is_some_and(|error| error.to_lowercase().contains(expected)),
            "{:?}",
            result.error,
        );
    }
    Ok(())
}

#[tokio::test]
async fn retains_a_response_when_the_post_script_fails() -> Result<(), Box<dyn std::error::Error>> {
    let address = serve(1, |_, _, _| (200, vec![b'x'; 600 * 1024]))?;
    let mut request = input("GET", &address)?;
    request.after = "mc.setvariable('transient', true); mc.response.json();".into();
    let result = HttpEngine::default().run(request).await;
    let response = result.response.expect("HTTP response");
    assert!(response.truncated);
    assert_eq!(response.preview_bytes, 512 * 1024);
    assert!(
        result
            .error
            .as_deref()
            .is_some_and(|error| error.starts_with("Post-response:"))
    );
    assert!(!result.variables.contains_key("transient"));
    Ok(())
}

#[tokio::test]
async fn curl_preview_uses_scripted_request_and_quotes_literal_arguments()
-> Result<(), Box<dyn std::error::Error>> {
    let mut request = input("GET", "http://127.0.0.1:1/{{route}}?first=one#ignored")?;
    request.request.timeout_ms = 1250;
    request.before = r#"
        mc.setvariable("route", "people");
        mc.request.method = "POST";
        mc.request.bodyMode = "text";
        mc.request.body = "@O'Reilly $SHELL\n";
        mc.request.query.push({name: "name", value: "Ada & Bea"});
        mc.request.headers.push({name: "X-Tag", value: "O'Reilly"});
        mc.request.headers.push({name: "X-Tag", value: ""});
    "#
    .into();
    request.after = "throw Error('should not run');".into();
    let command = HttpEngine::default().curl_snippet(request).await?;
    assert!(command.starts_with("printf '%s' '@O'\\''Reilly $SHELL\n' | curl --disable "));
    assert!(command.contains("--max-time 1.250"));
    assert!(command.contains("--request 'POST'"));
    assert!(command.contains("--header 'x-tag: O'\\''Reilly'"));
    assert!(command.contains("--header 'x-tag;'"));
    assert!(command.contains("--header 'content-type: text/plain; charset=utf-8'"));
    assert!(command.contains("--data-binary '@-'"));
    assert!(command.ends_with("--url 'http://127.0.0.1:1/people?first=one&name=Ada+%26+Bea'"));
    Ok(())
}

#[tokio::test]
async fn curl_preview_validates_input_and_uses_head_mode() -> Result<(), Box<dyn std::error::Error>>
{
    let engine = HttpEngine::default();
    let head = engine
        .curl_snippet(input("HEAD", "http://127.0.0.1:1")?)
        .await?;
    assert!(head.contains(" --head "));
    let missing = engine
        .curl_snippet(input("GET", "http://127.0.0.1:1/{{missing}}")?)
        .await;
    assert_eq!(
        missing,
        Err("Missing session variable. Check the request's variable references.".into())
    );

    let mut invalid_json = input("POST", "http://127.0.0.1:1")?;
    invalid_json.request.body_mode = mardchapar::http::BodyMode::Json;
    invalid_json.request.body = "{".into();
    let send = engine
        .run(input("GET", "http://127.0.0.1:1/{{missing}}")?)
        .await;
    assert_eq!(
        send.failure.map(|error| error.code),
        Some(mardchapar::error::ErrorCode::UnresolvedVariable)
    );
    assert!(
        engine
            .curl_snippet(invalid_json)
            .await
            .is_err_and(|error| error.contains("JSON body"))
    );
    Ok(())
}

#[tokio::test]
async fn path_parameters_encode_one_segment_for_send_and_curl()
-> Result<(), Box<dyn std::error::Error>> {
    let address = serve(1, |line, _, _| {
        (
            200,
            serde_json::to_vec(&json!({"line": line})).expect("fixture JSON"),
        )
    })?;
    let host = address
        .strip_prefix("http://")
        .ok_or("invalid fixture URL")?;
    let suffix = "/api%20v1/:id/%3Aseen/:id/?direct=%2F&label=blue+green";
    let expected = "/api%20v1/Ada%2F%20%26%3F%23%25%C3%A9/%3Aseen/Ada%2F%20%26%3F%23%25%C3%A9/?direct=%2F&label=blue+green&label=other";
    let draft = || -> Result<HttpInput, serde_json::Error> {
        let mut request = input("GET", &format!("{host}{suffix}#ignored"))?;
        request.request.path.push(Field {
            name: "id".into(),
            value: "{{part}}".into(),
        });
        request.request.query.push(Field {
            name: "label".into(),
            value: "other".into(),
        });
        request.before = r#"mc.setvariable("part", "Ada/ &?#%é");"#.into();
        Ok(request)
    };
    let engine = HttpEngine::default();
    let command = engine.curl_snippet(draft()?).await?;
    assert!(
        command.ends_with(&format!("--url '{address}{expected}'")),
        "{command}"
    );
    let response = engine.run(draft()?).await;
    assert_eq!(response.error, None);
    let wire: Value = serde_json::from_str(&response.response.expect("fixture response").body)?;
    assert_eq!(wire["line"], format!("GET {expected} HTTP/1.1"));
    Ok(())
}

#[tokio::test]
async fn rejects_invalid_path_bindings_without_a_send() -> Result<(), Box<dyn std::error::Error>> {
    let engine = HttpEngine::default();
    let field = |name: &str, value: &str| Field {
        name: name.into(),
        value: value.into(),
    };
    for (path, expected) in [
        (vec![], "Set a value for each path parameter"),
        (vec![field("id", "")], "A path parameter cannot be empty"),
        (vec![field("id", "..")], "A path parameter cannot be empty"),
        (
            vec![field("id", "one"), field("id", "two")],
            "listed more than once",
        ),
        (vec![field("bad/key", "one")], "Path parameter names use"),
        (vec![field("id", "{{part}}")], "Missing session variable"),
    ] {
        let mut request = input("GET", "http://127.0.0.1:1/api/:id")?;
        request.request.path = path;
        let response = engine.run(request).await;
        assert!(response.attempt.is_none());
        assert!(
            response.error.is_some_and(|error| error.contains(expected)),
            "{expected}"
        );
    }
    Ok(())
}

#[tokio::test]
async fn dynamic_variables_are_consistent_within_a_send_and_fresh_between_sends()
-> Result<(), Box<dyn std::error::Error>> {
    let address = serve(2, |_, headers, body| {
        let id = headers
            .iter()
            .find_map(|line| {
                let (name, value) = line.split_once(':')?;
                name.eq_ignore_ascii_case("x-request-id")
                    .then_some(value.trim())
            })
            .unwrap_or_default();
        let mut data: Value = serde_json::from_str(body).unwrap();
        data["header"] = json!(id);
        (200, serde_json::to_vec(&data).unwrap())
    })?;
    let engine = HttpEngine::default();
    let mut previous = None;
    for _ in 0..2 {
        let mut req = input("POST", &address)?;
        req.request.body_mode = BodyMode::Json;
        req.request.body =
            r#"{"id":"{{$guid}}","seconds":{{$timestamp}},"iso":"{{$isoTimestamp}}"}"#.into();
        req.request.headers.push(RequestHeader {
            name: "X-Request-ID".into(),
            value: "{{$guid}}".into(),
            disabled: false,
        });
        let output = engine.run(req).await;
        assert_eq!(output.error, None);
        assert!(output.variables.is_empty());
        let payload: Value = serde_json::from_str(&output.response.unwrap().body)?;
        let id = uuid::Uuid::parse_str(payload["id"].as_str().unwrap())?;
        assert_eq!(id.get_version_num(), 4);
        assert_eq!(payload["id"], payload["header"]);
        assert!(
            payload["seconds"]
                .as_i64()
                .unwrap()
                .abs_diff(time::OffsetDateTime::now_utc().unix_timestamp())
                < 5
        );
        assert!(payload["iso"].as_str().unwrap().ends_with('Z'));
        assert_ne!(Some(id), previous);
        previous = Some(id);
    }
    Ok(())
}

#[tokio::test]
async fn request_urls_accept_hosts_and_explicit_http_schemes()
-> Result<(), Box<dyn std::error::Error>> {
    let engine = HttpEngine::default();
    for (source, expected) in [
        ("localhost:9000/a", "http://localhost:9000/a"),
        (
            "example.invalid?next=https://elsewhere.invalid/",
            "http://example.invalid/?next=https://elsewhere.invalid/",
        ),
        ("[::1]:8080/a", "http://[::1]:8080/a"),
        ("HTTPS://example.invalid/a", "https://example.invalid/a"),
    ] {
        let command = engine.curl_snippet(input("GET", source)?).await?;
        assert!(
            command.ends_with(&format!("--url '{expected}'")),
            "{command}"
        );
    }
    for source in [
        "ftp://example.invalid/path",
        "mailto:user",
        "/relative",
        "localhost:bad",
    ] {
        assert!(
            engine.curl_snippet(input("GET", source)?).await.is_err(),
            "{source}"
        );
    }
    assert!(
        engine
            .curl_snippet(input("GET", "user:secret@localhost:9000/path")?)
            .await
            .is_err_and(|error| error.contains("credentials in the URL"))
    );
    Ok(())
}

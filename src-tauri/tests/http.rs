use std::{
    io::{BufRead, BufReader, Read, Write},
    net::TcpListener,
    thread,
    time::Duration,
};

use mardchapar::http::{HttpEngine, HttpInput};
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
            let (status, response) =
                respond(line.trim_end(), &headers, &String::from_utf8_lossy(&body));
            write!(
                socket,
                "HTTP/1.1 {status} fixture\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\nX-Fixture: loopback\r\n\r\n",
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
    for (script, expected) in [
        (
            "mc.assert(typeof fetch === 'undefined' && typeof require === 'undefined' && typeof process === 'undefined'); throw Error('safe globals');",
            "safe globals",
        ),
        ("while (true) {}", "execution limit"),
        ("new ArrayBuffer(64 * 1024 * 1024);", "memory"),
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
    assert_eq!(missing, Err("Missing session variable: missing".into()));

    let mut invalid_json = input("POST", "http://127.0.0.1:1")?;
    invalid_json.request.body_mode = mardchapar::http::BodyMode::Json;
    invalid_json.request.body = "{".into();
    let send = engine
        .run(input("GET", "http://127.0.0.1:1/{{missing}}")?)
        .await;
    assert_eq!(send.error, Some("Missing session variable: missing".into()));
    assert!(
        engine
            .curl_snippet(invalid_json)
            .await
            .is_err_and(|error| error.contains("JSON body"))
    );
    Ok(())
}

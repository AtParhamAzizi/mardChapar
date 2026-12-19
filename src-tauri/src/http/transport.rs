use std::time::{Duration, Instant};

use base64::{Engine, engine::general_purpose::STANDARD};
use reqwest::{
    Client, Method, Request, Response, StatusCode, Url, Version,
    header::{AUTHORIZATION, CONTENT_TYPE, HeaderMap, HeaderName, HeaderValue},
};

use super::{
    AttemptMetrics, BodyMode, Field, HttpVersion, RequestDraft, RequestHeader, ResponsePreview,
    Variables,
    authorization::{SendAuthorization, insert_sensitive_header},
    cookies::SessionCookies,
    urls,
};

const MAX_FIELDS: usize = 32 * 1024;
const MAX_BODY: usize = 1024 * 1024;
const MAX_PREVIEW: usize = 512 * 1024;
const MAX_BINARY_PREVIEW: usize = 4096;

pub(super) fn check_draft_size(draft: &RequestDraft) -> Result<(), String> {
    if draft.method.len() > 32 || draft.url.len() > urls::MAX_URL || draft.body.len() > MAX_BODY {
        return Err(
            "Request exceeds the limits for method (32 bytes), URL (16 KiB), or body (1 MiB)."
                .into(),
        );
    }
    for fields in [&draft.path, &draft.query] {
        check_field_sizes(
            fields
                .iter()
                .map(|field| field.name.len() + field.value.len()),
        )?;
    }
    check_field_sizes(
        draft
            .headers
            .iter()
            .map(|header| header.name.len() + header.value.len()),
    )
}

fn check_field_sizes(fields: impl ExactSizeIterator<Item = usize>) -> Result<(), String> {
    if fields.len() > 128 || fields.sum::<usize>() > MAX_FIELDS {
        return Err("Each field table supports up to 128 entries and 32 KiB.".into());
    }
    Ok(())
}

pub(super) fn resolve(
    template: &str,
    variables: &Variables,
    limit: usize,
) -> Result<String, String> {
    let mut output = String::new();
    let mut remaining = template;
    while let Some((prefix, tail)) = remaining.split_once("{{") {
        let Some((name, next)) = tail.split_once("}}") else {
            break;
        };
        output.push_str(prefix);
        let name = name.trim();
        if name.is_empty() || name.len() > 128 || name.chars().any(char::is_control) {
            return Err("Invalid variable name in a request template.".into());
        }
        let value = variables
            .get(name)
            .ok_or_else(|| format!("Missing session variable: {name}"))?;
        if let Some(text) = value.as_str() {
            output.push_str(text);
        } else {
            output.push_str(&value.to_string());
        }
        if output.len() > limit {
            return Err(
                "A request field exceeded its size limit after variable substitution.".into(),
            );
        }
        remaining = next;
    }
    if output.len() + remaining.len() > limit {
        return Err("A request field exceeded its size limit after variable substitution.".into());
    }
    output.push_str(remaining);
    Ok(output)
}

fn build_headers(fields: &[RequestHeader], variables: &Variables) -> Result<HeaderMap, String> {
    let mut headers = HeaderMap::new();
    let mut field_bytes = 0;
    for (index, field) in fields.iter().enumerate() {
        if field.disabled || (field.name.trim().is_empty() && field.value.is_empty()) {
            continue;
        }
        let resolved_name = resolve(&field.name, variables, MAX_FIELDS)?;
        let resolved_value = resolve(&field.value, variables, MAX_FIELDS)?;
        field_bytes += resolved_name.len() + resolved_value.len();
        if field_bytes > MAX_FIELDS {
            return Err("Resolved headers exceed 32 KiB.".into());
        }
        let name = HeaderName::from_bytes(resolved_name.trim().as_bytes())
            .map_err(|_| format!("Header {} has an invalid name.", index + 1))?;
        if matches!(name.as_str(), "content-length" | "transfer-encoding") {
            return Err(format!("The HTTP transport sets {name} automatically."));
        }
        let value = HeaderValue::from_str(&resolved_value)
            .map_err(|_| format!("Header {} has an invalid value.", index + 1))?;
        headers.append(name, value);
    }
    Ok(headers)
}

pub(super) struct PreparedRequest<'a> {
    pub method: Method,
    pub url: Url,
    pub headers: HeaderMap,
    pub authorization: SendAuthorization<'a>,
    pub body: PreparedBody,
    pub timeout_ms: u64,
    pub http_version: HttpVersion,
}

pub(super) enum PreparedBody {
    None,
    Text(String),
    File,
}

pub(super) fn prepare<'a>(
    draft: &'a RequestDraft,
    variables: &'a Variables,
) -> Result<PreparedRequest<'a>, String> {
    check_draft_size(draft)?;
    if !(100..=120_000).contains(&draft.timeout_ms) {
        return Err("Timeout must be between 100 and 120,000 milliseconds.".into());
    }
    let method = Method::from_bytes(draft.method.trim().as_bytes())
        .map_err(|_| "Enter a valid HTTP method.")?;
    let mut url = urls::prepare(draft, variables)?;

    let mut headers = build_headers(&draft.headers, variables)?;
    let authorization = draft
        .authorization
        .apply(&mut headers, &mut url, variables)?;
    if matches!(authorization, SendAuthorization::Digest(_)) && method == Method::CONNECT {
        return Err("Digest authorization does not support CONNECT requests.".into());
    }
    let body = match draft.body_mode {
        BodyMode::None => PreparedBody::None,
        BodyMode::Binary => PreparedBody::File,
        mode => {
            let text = resolve(&draft.body, variables, MAX_BODY)?;
            if matches!(mode, BodyMode::Json)
                && serde_json::from_str::<serde_json::Value>(&text).is_err()
            {
                return Err("The JSON body is invalid after variable substitution.".into());
            }
            PreparedBody::Text(text)
        }
    };
    if let Some(content_type) = content_type(draft.body_mode) {
        headers
            .entry(CONTENT_TYPE)
            .or_insert(HeaderValue::from_static(content_type));
    }
    Ok(PreparedRequest {
        method,
        url,
        headers,
        authorization,
        body,
        timeout_ms: draft.timeout_ms,
        http_version: draft.http_version,
    })
}

fn decode_file(file_data: Option<String>) -> Result<Vec<u8>, String> {
    let data = file_data.ok_or("Choose a test file in Body → Binary file before sending.")?;
    if data.len() > MAX_BODY.div_ceil(3) * 4 {
        return Err("Test files must be 1 MiB or smaller.".into());
    }
    let bytes = STANDARD
        .decode(data)
        .map_err(|_| "Could not decode the test file.")?;
    if bytes.len() > MAX_BODY {
        return Err("Test files must be 1 MiB or smaller.".into());
    }
    Ok(bytes)
}

pub(super) async fn send(
    client: &Client,
    prepared: PreparedRequest<'_>,
    file_data: Option<String>,
    cookie_session: Option<(&SessionCookies, i64)>,
    attempt: &mut Option<AttemptMetrics>,
) -> Result<ResponsePreview, String> {
    let request = client
        .request(prepared.method, prepared.url)
        .headers(prepared.headers);
    let request = match prepared.body {
        PreparedBody::None => request,
        PreparedBody::Text(text) => request.body(text),
        PreparedBody::File => request.body(decode_file(file_data)?),
    };
    let mut request = request.build().map_err(network_error)?;
    let cookies = cookie_session.zip(SessionCookies::origin(&request));
    if let Some(((session, workspace), url)) = &cookies {
        session.apply(*workspace, url, request.headers_mut());
    }
    let started = Instant::now();
    let result = tokio::time::timeout(Duration::from_millis(prepared.timeout_ms), async {
        let response = exchange(client, request, prepared.authorization).await?;
        if let Some(((session, workspace), url)) = cookies {
            session.capture(workspace, &url, response.headers());
        }
        read_preview(response, started).await
    })
    .await
    .unwrap_or_else(|_| Err("The HTTP request timed out.".into()));
    *attempt = Some(AttemptMetrics {
        status: result.as_ref().ok().map(|response| response.status),
        elapsed_ms: result
            .as_ref()
            .map_or_else(|_| elapsed_ms(started), |response| response.elapsed_ms),
    });
    result
}

async fn exchange(
    client: &Client,
    mut request: Request,
    authorization: SendAuthorization<'_>,
) -> Result<Response, String> {
    let digest = match authorization {
        SendAuthorization::Digest(digest) => digest,
        other => {
            let value = match other {
                SendAuthorization::OAuth1(credentials) => Some(credentials.sign(&request)?),
                SendAuthorization::OAuth2(credentials) => Some(credentials.bearer(client).await?),
                SendAuthorization::Hawk(credentials) => {
                    credentials.apply(&mut request)?;
                    None
                }
                SendAuthorization::Aws(credentials) => {
                    credentials.apply(&mut request, std::time::SystemTime::now())?;
                    None
                }
                SendAuthorization::EdgeGrid(credentials) => {
                    credentials.apply(&mut request)?;
                    None
                }
                SendAuthorization::AtlassianAsap(credentials) => {
                    Some(credentials.bearer(&request)?)
                }
                _ => None,
            };
            if let Some(value) = value {
                insert_sensitive_header(request.headers_mut(), AUTHORIZATION, &value)?;
            }
            return client.execute(request).await.map_err(network_error);
        }
    };
    let mut retry = request
        .try_clone()
        .ok_or("Digest authorization requires a request body that can be sent twice.")?;
    let response = client.execute(request).await.map_err(network_error)?;
    if response.status() != StatusCode::UNAUTHORIZED {
        return Ok(response);
    }
    let Some(value) = digest.respond(response.headers(), &retry) else {
        return Ok(response);
    };
    drop(response);
    retry.headers_mut().insert(AUTHORIZATION, value);
    client.execute(retry).await.map_err(network_error)
}

fn elapsed_ms(started: Instant) -> u64 {
    started.elapsed().as_millis().try_into().unwrap_or(u64::MAX)
}

fn content_type(mode: BodyMode) -> Option<&'static str> {
    Some(match mode {
        BodyMode::None => return None,
        BodyMode::Text => "text/plain; charset=utf-8",
        BodyMode::Json => "application/json",
        BodyMode::Xml => "application/xml",
        BodyMode::Html => "text/html; charset=utf-8",
        BodyMode::Javascript => "text/javascript; charset=utf-8",
        BodyMode::Form => "application/x-www-form-urlencoded",
        BodyMode::Binary => "application/octet-stream",
    })
}

fn network_error(error: reqwest::Error) -> String {
    if error.is_timeout() {
        "The HTTP request timed out.".into()
    } else if error.is_connect() {
        "Could not connect. Check the address, server, and TLS certificate.".into()
    } else {
        "Could not complete the HTTP exchange.".into()
    }
}

async fn read_preview(
    mut response: reqwest::Response,
    started: Instant,
) -> Result<ResponsePreview, String> {
    let headers_ms = elapsed_ms(started);
    let status = response.status();
    let http_version = match response.version() {
        Version::HTTP_09 => "HTTP/0.9",
        Version::HTTP_10 => "HTTP/1.0",
        Version::HTTP_11 => "HTTP/1.1",
        Version::HTTP_2 => "HTTP/2",
        Version::HTTP_3 => "HTTP/3",
        _ => "",
    };
    let headers = response
        .headers()
        .iter()
        .map(|(name, value)| Field {
            name: name.to_string(),
            value: String::from_utf8_lossy(value.as_bytes()).into_owned(),
        })
        .collect();
    let mut preview = Vec::new();
    let mut truncated = false;
    while let Some(chunk) = response.chunk().await.map_err(network_error)? {
        let available = MAX_PREVIEW - preview.len();
        preview.extend_from_slice(&chunk[..available.min(chunk.len())]);
        if chunk.len() > available {
            truncated = true;
            break;
        }
    }
    let binary = preview.contains(&0)
        || std::str::from_utf8(&preview)
            .is_err_and(|error| !truncated || error.error_len().is_some());
    let body = if binary {
        truncated |= preview.len() > MAX_BINARY_PREVIEW;
        preview.truncate(MAX_BINARY_PREVIEW);
        preview
            .chunks(16)
            .map(|line| {
                line.iter()
                    .map(|byte| format!("{byte:02x}"))
                    .collect::<Vec<_>>()
                    .join(" ")
            })
            .collect::<Vec<_>>()
            .join("\n")
    } else {
        String::from_utf8_lossy(&preview).into_owned()
    };
    Ok(ResponsePreview {
        status: status.as_u16(),
        reason: status.canonical_reason().unwrap_or(""),
        http_version,
        body,
        headers,
        truncated,
        binary,
        preview_bytes: preview.len(),
        elapsed_ms: elapsed_ms(started),
        headers_ms,
    })
}

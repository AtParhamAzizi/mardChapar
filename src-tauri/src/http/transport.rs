use std::time::{Duration, Instant};

use reqwest::{
    Client, Method, Url,
    header::{CONTENT_TYPE, HeaderMap, HeaderName, HeaderValue},
};

use super::{AttemptMetrics, BodyMode, Field, RequestDraft, ResponsePreview, Variables};

const MAX_URL: usize = 16 * 1024;
const MAX_FIELDS: usize = 32 * 1024;
const MAX_BODY: usize = 1024 * 1024;
const MAX_PREVIEW: usize = 512 * 1024;
const MAX_BINARY_PREVIEW: usize = 4096;

pub(super) fn check_draft_size(draft: &RequestDraft) -> Result<(), String> {
    if draft.method.len() > 32 || draft.url.len() > MAX_URL || draft.body.len() > MAX_BODY {
        return Err(
            "Request exceeds the limits for method (32 bytes), URL (16 KiB), or body (1 MiB)."
                .into(),
        );
    }
    for fields in [&draft.query, &draft.headers] {
        if fields.len() > 128
            || fields
                .iter()
                .map(|field| field.name.len() + field.value.len())
                .sum::<usize>()
                > MAX_FIELDS
        {
            return Err("Each field table supports up to 128 entries and 32 KiB.".into());
        }
    }
    Ok(())
}

fn resolve(template: &str, variables: &Variables, limit: usize) -> Result<String, String> {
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

fn build_headers(fields: &[Field], variables: &Variables) -> Result<HeaderMap, String> {
    let mut headers = HeaderMap::new();
    let mut field_bytes = 0;
    for (index, field) in fields.iter().enumerate() {
        if field.name.trim().is_empty() && field.value.is_empty() {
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

pub(super) struct PreparedRequest {
    pub method: Method,
    pub url: Url,
    pub headers: HeaderMap,
    pub body: Option<String>,
    pub timeout_ms: u64,
}

pub(super) fn prepare(
    draft: &RequestDraft,
    variables: &Variables,
) -> Result<PreparedRequest, String> {
    check_draft_size(draft)?;
    if !(100..=120_000).contains(&draft.timeout_ms) {
        return Err("Timeout must be between 100 and 120,000 milliseconds.".into());
    }
    let method = Method::from_bytes(draft.method.trim().as_bytes())
        .map_err(|_| "Enter a valid HTTP method.")?;
    let url = resolve(draft.url.trim(), variables, MAX_URL)?;
    let mut url = Url::parse(&url).map_err(|_| "Enter a complete HTTP or HTTPS URL.")?;
    if !matches!(url.scheme(), "http" | "https") || url.host().is_none() {
        return Err("Enter a complete HTTP or HTTPS URL.".into());
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err("Use an Authorization header instead of credentials in the URL.".into());
    }
    url.set_fragment(None);
    if !draft.query.is_empty() {
        let mut query_bytes = 0;
        for field in &draft.query {
            if field.name.is_empty() && field.value.is_empty() {
                continue;
            }
            let name = resolve(&field.name, variables, MAX_URL)?;
            let value = resolve(&field.value, variables, MAX_URL)?;
            query_bytes += name.len() + value.len();
            if query_bytes > MAX_URL {
                return Err("Resolved query parameters exceed 16 KiB.".into());
            }
            url.query_pairs_mut().append_pair(&name, &value);
        }
    }
    if url.as_str().len() > MAX_URL {
        return Err("The encoded URL exceeds 16 KiB.".into());
    }

    let mut headers = build_headers(&draft.headers, variables)?;
    let mut body = None;
    if let Some(content_type) = content_type(draft.body_mode) {
        let text = resolve(&draft.body, variables, MAX_BODY)?;
        if matches!(draft.body_mode, BodyMode::Json)
            && serde_json::from_str::<serde_json::Value>(&text).is_err()
        {
            return Err("The JSON body is invalid after variable substitution.".into());
        }
        headers
            .entry(CONTENT_TYPE)
            .or_insert(HeaderValue::from_static(content_type));
        body = Some(text);
    }
    Ok(PreparedRequest {
        method,
        url,
        headers,
        body,
        timeout_ms: draft.timeout_ms,
    })
}

pub(super) async fn send(
    client: &Client,
    prepared: PreparedRequest,
    attempt: &mut Option<AttemptMetrics>,
) -> Result<ResponsePreview, String> {
    let mut request = client
        .request(prepared.method, prepared.url)
        .headers(prepared.headers)
        .timeout(Duration::from_millis(prepared.timeout_ms));
    if let Some(text) = prepared.body {
        request = request.body(text);
    }
    let started = Instant::now();
    let result = match request.send().await {
        Ok(response) => read_preview(response, started).await,
        Err(error) => Err(network_error(error)),
    };
    *attempt = Some(AttemptMetrics {
        status: result.as_ref().ok().map(|response| response.status),
        elapsed_ms: result
            .as_ref()
            .map_or_else(|_| elapsed_ms(started), |response| response.elapsed_ms),
    });
    result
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
    let status = response.status();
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
        body,
        headers,
        truncated,
        binary,
        preview_bytes: preview.len(),
        elapsed_ms: elapsed_ms(started),
    })
}

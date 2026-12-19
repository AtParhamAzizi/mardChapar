use std::{
    error::Error,
    io::ErrorKind,
    time::{Duration, Instant},
};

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
use crate::error::{AppError, ErrorCode, Failure, Stage};

fn invalid(code: ErrorCode, message: &'static str) -> Failure {
    Failure::local(code, Stage::Validation, message)
}

fn authorization_error(legacy: String) -> Failure {
    Failure {
        legacy,
        error: AppError::new(
            ErrorCode::RequestValidationFailed,
            Stage::Validation,
            "Check the request authorization settings and their variable references.",
        ),
    }
}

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
) -> Result<String, Failure> {
    let mut output = String::new();
    let mut remaining = template;
    while let Some((prefix, tail)) = remaining.split_once("{{") {
        let Some((name, next)) = tail.split_once("}}") else {
            break;
        };
        output.push_str(prefix);
        let name = name.trim();
        if name.is_empty() || name.len() > 128 || name.chars().any(char::is_control) {
            return Err(Failure::local(
                ErrorCode::InvalidVariable,
                Stage::VariableResolution,
                "Invalid variable name in a request template.",
            ));
        }
        let value = variables.get(name).ok_or_else(|| {
            Failure::local(
                ErrorCode::UnresolvedVariable,
                Stage::VariableResolution,
                "Missing session variable. Check the request's variable references.",
            )
        })?;
        if let Some(text) = value.as_str() {
            output.push_str(text);
        } else {
            output.push_str(&value.to_string());
        }
        if output.len() > limit {
            return Err(Failure::local(
                ErrorCode::RequestTooLarge,
                Stage::VariableResolution,
                "A request field exceeded its size limit after variable substitution.",
            ));
        }
        remaining = next;
    }
    if output.len() + remaining.len() > limit {
        return Err(Failure::local(
            ErrorCode::RequestTooLarge,
            Stage::VariableResolution,
            "A request field exceeded its size limit after variable substitution.",
        ));
    }
    output.push_str(remaining);
    Ok(output)
}

fn build_headers(fields: &[RequestHeader], variables: &Variables) -> Result<HeaderMap, Failure> {
    let mut headers = HeaderMap::new();
    let mut field_bytes = 0;
    for field in fields {
        if field.disabled || (field.name.trim().is_empty() && field.value.is_empty()) {
            continue;
        }
        let resolved_name = resolve(&field.name, variables, MAX_FIELDS)?;
        let resolved_value = resolve(&field.value, variables, MAX_FIELDS)?;
        field_bytes += resolved_name.len() + resolved_value.len();
        if field_bytes > MAX_FIELDS {
            return Err(invalid(
                ErrorCode::RequestTooLarge,
                "Resolved headers exceed 32 KiB.",
            ));
        }
        let name = HeaderName::from_bytes(resolved_name.trim().as_bytes()).map_err(|_| {
            invalid(
                ErrorCode::InvalidHeader,
                "An enabled header has an invalid name.",
            )
        })?;
        if matches!(name.as_str(), "content-length" | "transfer-encoding") {
            return Err(invalid(
                ErrorCode::InvalidHeader,
                "The HTTP transport sets Content-Length and Transfer-Encoding automatically.",
            ));
        }
        let value = HeaderValue::from_str(&resolved_value).map_err(|_| {
            invalid(
                ErrorCode::InvalidHeader,
                "An enabled header has an invalid value.",
            )
        })?;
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
) -> Result<PreparedRequest<'a>, Failure> {
    check_draft_size(draft).map_err(|legacy| Failure {
        legacy,
        error: AppError::new(
            ErrorCode::RequestTooLarge,
            Stage::Validation,
            "The request exceeds a field or body size limit.",
        ),
    })?;
    if !(100..=120_000).contains(&draft.timeout_ms) {
        return Err(invalid(
            ErrorCode::RequestValidationFailed,
            "Timeout must be between 100 and 120,000 milliseconds.",
        ));
    }
    let method = Method::from_bytes(draft.method.trim().as_bytes())
        .map_err(|_| invalid(ErrorCode::InvalidMethod, "Enter a valid HTTP method."))?;
    let mut url = urls::prepare(draft, variables)?;

    let mut headers = build_headers(&draft.headers, variables)?;
    let authorization = draft
        .authorization
        .apply(&mut headers, &mut url, variables)
        .map_err(authorization_error)?;
    if matches!(authorization, SendAuthorization::Digest(_)) && method == Method::CONNECT {
        return Err(invalid(
            ErrorCode::RequestValidationFailed,
            "Digest authorization does not support CONNECT requests.",
        ));
    }
    let body = match draft.body_mode {
        BodyMode::None => PreparedBody::None,
        BodyMode::Binary => PreparedBody::File,
        mode => {
            let text = resolve(&draft.body, variables, MAX_BODY)?;
            if matches!(mode, BodyMode::Json)
                && serde_json::from_str::<serde_json::Value>(&text).is_err()
            {
                return Err(invalid(
                    ErrorCode::InvalidJson,
                    "The JSON body is invalid after variable substitution.",
                ));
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

fn decode_file(file_data: Option<String>) -> Result<Vec<u8>, Failure> {
    let data = file_data.ok_or_else(|| {
        invalid(
            ErrorCode::InvalidBody,
            "Choose a test file in Body → Binary file before sending.",
        )
    })?;
    if data.len() > MAX_BODY.div_ceil(3) * 4 {
        return Err(invalid(
            ErrorCode::RequestTooLarge,
            "Test files must be 1 MiB or smaller.",
        ));
    }
    let bytes = STANDARD
        .decode(data)
        .map_err(|_| invalid(ErrorCode::InvalidBody, "Could not decode the test file."))?;
    if bytes.len() > MAX_BODY {
        return Err(invalid(
            ErrorCode::RequestTooLarge,
            "Test files must be 1 MiB or smaller.",
        ));
    }
    Ok(bytes)
}

pub(super) async fn send(
    client: &Client,
    prepared: PreparedRequest<'_>,
    file_data: Option<String>,
    cookie_session: Option<(&SessionCookies, i64)>,
    attempt: &mut Option<AttemptMetrics>,
) -> Result<ResponsePreview, Failure> {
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
    .unwrap_or_else(|_| {
        Err(Failure::local(
            ErrorCode::RequestTimeout,
            Stage::Transport,
            "The HTTP request timed out.",
        ))
    });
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
) -> Result<Response, Failure> {
    let digest = match authorization {
        SendAuthorization::Digest(digest) => digest,
        other => {
            let value = match other {
                SendAuthorization::OAuth1(credentials) => {
                    Some(credentials.sign(&request).map_err(authorization_error)?)
                }
                SendAuthorization::OAuth2(credentials) => Some(
                    credentials
                        .bearer(client)
                        .await
                        .map_err(authorization_error)?,
                ),
                SendAuthorization::Hawk(credentials) => {
                    credentials
                        .apply(&mut request)
                        .map_err(authorization_error)?;
                    None
                }
                SendAuthorization::Aws(credentials) => {
                    credentials
                        .apply(&mut request, std::time::SystemTime::now())
                        .map_err(authorization_error)?;
                    None
                }
                SendAuthorization::EdgeGrid(credentials) => {
                    credentials
                        .apply(&mut request)
                        .map_err(authorization_error)?;
                    None
                }
                SendAuthorization::AtlassianAsap(credentials) => {
                    Some(credentials.bearer(&request).map_err(authorization_error)?)
                }
                _ => None,
            };
            if let Some(value) = value {
                insert_sensitive_header(request.headers_mut(), AUTHORIZATION, &value)
                    .map_err(authorization_error)?;
            }
            return client.execute(request).await.map_err(network_error);
        }
    };
    let mut retry = request.try_clone().ok_or_else(|| {
        invalid(
            ErrorCode::InvalidBody,
            "Digest authorization requires a request body that can be sent twice.",
        )
    })?;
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

fn network_error(error: reqwest::Error) -> Failure {
    use ErrorCode::*;
    if error.is_timeout() {
        return if error.is_connect() {
            Failure::local(
                ConnectionTimeout,
                Stage::Connection,
                "The connection timed out.",
            )
        } else {
            Failure::local(
                RequestTimeout,
                Stage::Transport,
                "The HTTP request timed out.",
            )
        };
    }
    let mut source = error.source();
    while let Some(cause) = source {
        if let Some(tls) = cause.downcast_ref::<rustls::Error>() {
            return if matches!(tls, rustls::Error::InvalidCertificate(_)) {
                Failure::local(
                    TlsCertificateError,
                    Stage::Tls,
                    "The server certificate could not be verified.",
                )
            } else {
                Failure::local(TlsHandshakeFailed, Stage::Tls, "The TLS handshake failed.")
            };
        }
        if let Some(io) = cause.downcast_ref::<std::io::Error>() {
            match io.kind() {
                ErrorKind::ConnectionRefused => {
                    return Failure::local(
                        ConnectionRefused,
                        Stage::Connection,
                        "The server refused the connection.",
                    );
                }
                ErrorKind::ConnectionReset => {
                    return Failure::local(
                        ConnectionReset,
                        Stage::Transport,
                        "The connection was reset.",
                    );
                }
                ErrorKind::NetworkUnreachable | ErrorKind::HostUnreachable => {
                    return Failure::local(
                        NetworkUnreachable,
                        Stage::Connection,
                        "The network or host is unreachable.",
                    );
                }
                _ => {}
            }
            if let Some(inner) = io.get_ref() {
                source = Some(inner);
                continue;
            }
        }
        source = cause.source();
    }
    Failure::local(
        UnknownError,
        Stage::Transport,
        "Could not complete the HTTP exchange. Check the address and server availability.",
    )
}

async fn read_preview(
    mut response: reqwest::Response,
    started: Instant,
) -> Result<ResponsePreview, Failure> {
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
    while let Some(chunk) = response.chunk().await.map_err(|error| {
        if error.is_timeout() {
            Failure::local(
                ErrorCode::RequestTimeout,
                Stage::ReadingResponse,
                "The HTTP request timed out while reading the response.",
            )
        } else {
            Failure::local(
                ErrorCode::ResponseReadFailed,
                Stage::ReadingResponse,
                "Could not finish reading the response.",
            )
        }
    })? {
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

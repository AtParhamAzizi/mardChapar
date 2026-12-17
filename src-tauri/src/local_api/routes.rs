use http_body_util::Full;
use hyper::{
    Method, Request, Response, StatusCode,
    body::{Bytes, Incoming},
    header::{
        ALLOW, CACHE_CONTROL, CONTENT_LENGTH, CONTENT_TYPE, HeaderMap, HeaderValue, ORIGIN,
        TRANSFER_ENCODING,
    },
};
use serde::Serialize;
use subtle::ConstantTimeEq;

use crate::storage::{Store, StoreError};

pub(super) type Reply = Response<Full<Bytes>>;

pub(super) async fn reply(
    request: Request<Incoming>,
    authority: &str,
    api_key: &str,
    store: &Store,
) -> Reply {
    let headers = request.headers();
    if single_header(headers, "host").map(HeaderValue::as_bytes) != Some(authority.as_bytes())
        || request.uri().authority().is_some()
        || request.uri().scheme().is_some()
        || headers.contains_key(ORIGIN)
    {
        return error(
            StatusCode::FORBIDDEN,
            "localClientRequired",
            "Use a local HTTP client and the displayed API URL.",
        );
    }
    if !single_header(headers, "x-api-key")
        .is_some_and(|value| bool::from(value.as_bytes().ct_eq(api_key.as_bytes())))
    {
        return error(
            StatusCode::UNAUTHORIZED,
            "invalidApiKey",
            "Provide the current key in X-API-Key.",
        );
    }
    if request.method() != Method::GET {
        let mut response = error(
            StatusCode::METHOD_NOT_ALLOWED,
            "methodNotAllowed",
            "Only GET is supported.",
        );
        response
            .headers_mut()
            .insert(ALLOW, HeaderValue::from_static("GET"));
        return response;
    }
    if headers.contains_key(TRANSFER_ENCODING)
        || headers
            .get_all(CONTENT_LENGTH)
            .iter()
            .any(|value| value != "0")
    {
        return error(
            StatusCode::BAD_REQUEST,
            "unexpectedBody",
            "GET requests must not include a body.",
        );
    }
    match request.uri().path() {
        "/v1/analytics" => return super::analytics::reply(request.uri().query(), store).await,
        "/v1/analytics-metadata" => return super::analytics::metadata_reply(request.uri().query()),
        "/v1/api-catalog/discovery-services" => {
            return super::catalog::reply(request.uri().query(), store).await;
        }
        _ => {}
    }
    let Some((after, limit)) = pagination(request.uri().query()) else {
        return error(
            StatusCode::BAD_REQUEST,
            "invalidPagination",
            "Use limit from 1 to 100 and a nonnegative after ID.",
        );
    };
    let path: Vec<_> = request.uri().path().split('/').collect();
    match path.as_slice() {
        ["", "v1", "workspaces"] => rows(store.workspace_page(after, limit).await),
        ["", "v1", "workspaces", workspace, "collections"] => match resource_id(workspace) {
            Some(id) => rows(store.collection_page(id, after, limit).await),
            None => invalid_id(),
        },
        [
            "",
            "v1",
            "workspaces",
            workspace,
            "collections",
            collection,
            "requests",
        ] => match (resource_id(workspace), resource_id(collection)) {
            (Some(workspace), Some(collection)) => rows(
                store
                    .request_page(workspace, collection, after, limit)
                    .await,
            ),
            _ => invalid_id(),
        },
        _ => error(StatusCode::NOT_FOUND, "notFound", "Unknown API endpoint."),
    }
}

fn single_header<'a>(headers: &'a HeaderMap, name: &'static str) -> Option<&'a HeaderValue> {
    let mut values = headers.get_all(name).iter();
    let value = values.next()?;
    values.next().is_none().then_some(value)
}

pub(super) fn integer(value: &str) -> Option<i64> {
    if value.is_empty() || !value.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    value.parse().ok()
}

pub(super) fn resource_id(value: &str) -> Option<i64> {
    integer(value).filter(|id| *id > 0)
}

fn pagination(query: Option<&str>) -> Option<(i64, u32)> {
    let (mut after, mut limit) = (None, None);
    for field in query
        .filter(|query| !query.is_empty())
        .into_iter()
        .flat_map(|query| query.split('&'))
    {
        let (name, value) = field.split_once('=')?;
        let value = integer(value)?;
        match name {
            "after" if after.is_none() => after = Some(value),
            "limit" if (1..=100).contains(&value) && limit.is_none() => limit = Some(value as u32),
            _ => return None,
        }
    }
    Some((after.unwrap_or(0), limit.unwrap_or(25)))
}

fn rows(result: Result<impl Serialize, StoreError>) -> Reply {
    match result {
        Ok(value) => json(StatusCode::OK, &value),
        Err(StoreError::MissingWorkspace | StoreError::MissingCollection) => error(
            StatusCode::NOT_FOUND,
            "notFound",
            "The requested workspace or collection was not found.",
        ),
        Err(_) => {
            tracing::error!("local API inventory query failed");
            error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "storageUnavailable",
                "Could not read local workspace storage.",
            )
        }
    }
}

fn invalid_id() -> Reply {
    error(
        StatusCode::BAD_REQUEST,
        "invalidId",
        "Use a positive integer resource ID.",
    )
}

pub(super) fn error(status: StatusCode, code: &'static str, message: &'static str) -> Reply {
    json(
        status,
        &serde_json::json!({ "error": { "code": code, "message": message } }),
    )
}

pub(super) fn json(status: StatusCode, value: &impl Serialize) -> Reply {
    let (status, body) = match serde_json::to_vec(value) {
        Ok(body) => (status, Bytes::from(body)),
        Err(_) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Bytes::from_static(
                br#"{"error":{"code":"serialization","message":"Could not encode the response."}}"#,
            ),
        ),
    };
    let mut response = Response::new(Full::new(body));
    *response.status_mut() = status;
    let headers = response.headers_mut();
    headers.insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));
    headers.insert(CACHE_CONTROL, HeaderValue::from_static("no-store"));
    headers.insert(
        "x-content-type-options",
        HeaderValue::from_static("nosniff"),
    );
    response
}

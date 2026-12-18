use reqwest::{Method, Url};

use super::{ApiKeyLocation, Authorization, RequestDraft, scripts, transport, urls};

pub(crate) fn validate_template(
    draft: &RequestDraft,
    before: &str,
    after: &str,
) -> Result<(), String> {
    transport::check_draft_size(draft)?;
    draft.authorization.validate()?;
    if before.len() > scripts::MAX_SCRIPT || after.len() > scripts::MAX_SCRIPT {
        return Err("Each script supports up to 64 KiB.".into());
    }
    if Method::from_bytes(draft.method.as_bytes()).is_err() || draft.url.trim().is_empty() {
        return Err("Enter an HTTP method and a request URL before saving.".into());
    }
    let url = draft.url.trim();
    if urls::contains_user_info(url) {
        return Err("Remove credentials from the URL before saving.".into());
    }
    let (key_header, key_query) = match &draft.authorization {
        Authorization::ApiKey {
            name,
            location: ApiKeyLocation::Header,
            ..
        } => (Some(name.as_str()), None),
        Authorization::ApiKey {
            name,
            location: ApiKeyLocation::Query,
            ..
        } => (None, Some(name.as_str())),
        _ => (None, None),
    };
    let has_literal_header = draft.headers.iter().any(|field| {
        let name = field.name.trim().to_ascii_lowercase();
        let value = field.value.trim();
        let credential = if matches!(name.as_str(), "authorization" | "proxy-authorization") {
            value
                .split_once(' ')
                .filter(|(scheme, _)| {
                    [
                        "basic",
                        "bearer",
                        "token",
                        "digest",
                        "oauth",
                        "negotiate",
                        "aws4-hmac-sha256",
                    ]
                    .iter()
                    .any(|allowed| scheme.eq_ignore_ascii_case(allowed))
                })
                .map_or(value, |(_, credential)| credential.trim_start())
        } else {
            value
        };
        (matches!(
            name.as_str(),
            "authorization"
                | "proxy-authorization"
                | "cookie"
                | "api-key"
                | "x-api-key"
                | "x-auth-token"
        ) || key_header.is_some_and(|key| key.eq_ignore_ascii_case(&name)))
            && !value.is_empty()
            && !(is_variable(value) || is_variable(credential))
    });
    let has_literal_query = draft
        .query
        .iter()
        .any(|field| has_query_secret(&field.name, &field.value, key_query))
        || url
            .split('#')
            .next()
            .and_then(|url| url.split_once('?'))
            .is_some_and(|(_, query)| {
                Url::parse(&format!("http://localhost/?{query}")).is_ok_and(|url| {
                    url.query_pairs()
                        .any(|(name, value)| has_query_secret(&name, &value, key_query))
                })
            });
    if has_literal_header || has_literal_query {
        return Err("Replace literal credentials in headers or query parameters with {{variables}} before saving.".into());
    }
    Ok(())
}

fn is_variable(value: &str) -> bool {
    value
        .strip_prefix("{{")
        .and_then(|value| value.strip_suffix("}}"))
        .is_some_and(|name| {
            let name = name.trim();
            !name.is_empty()
                && name.len() <= 128
                && !name.contains(['{', '}'])
                && !name.chars().any(char::is_control)
        })
}

fn has_query_secret(name: &str, value: &str, key_query: Option<&str>) -> bool {
    (key_query == Some(name)
        || matches!(
            name.trim().to_ascii_lowercase().as_str(),
            "access_token"
                | "refresh_token"
                | "token"
                | "api_key"
                | "apikey"
                | "api-key"
                | "password"
                | "client_secret"
        ))
        && !value.trim().is_empty()
        && !is_variable(value.trim())
}

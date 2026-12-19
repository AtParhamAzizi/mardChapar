use std::{borrow::Cow, collections::BTreeMap};

use reqwest::Url;

use super::{Field, RequestDraft, Variables, transport::resolve};
use crate::error::{ErrorCode, Failure, Stage};

pub(super) const MAX_URL: usize = 16 * 1024;
const INVALID_URL: &str = "Enter a host or an HTTP or HTTPS URL.";

fn invalid_url(message: &'static str) -> Failure {
    Failure::local(ErrorCode::InvalidUrl, Stage::Validation, message)
}

fn explicit_scheme(value: &str) -> Option<(&str, &str)> {
    value
        .split_once("://")
        .filter(|(scheme, _)| !scheme.is_empty() && !scheme.contains(['/', '\\', '?', '#', '@']))
}

fn authority(value: &str) -> &str {
    explicit_scheme(value)
        .map_or(value, |(_, rest)| rest)
        .trim_start_matches(['/', '\\'])
        .split(['/', '\\', '?', '#'])
        .next()
        .unwrap_or_default()
}

pub(super) fn contains_user_info(value: &str) -> bool {
    authority(value).contains('@')
        || parse(value).is_ok_and(|url| !url.username().is_empty() || url.password().is_some())
}

fn parse(value: &str) -> Result<Url, String> {
    let input = match explicit_scheme(value) {
        Some((scheme, _))
            if scheme.eq_ignore_ascii_case("http") || scheme.eq_ignore_ascii_case("https") =>
        {
            Cow::Borrowed(value)
        }
        Some(_) => return Err(INVALID_URL.into()),
        None if value.is_empty() || value.starts_with(['/', '\\', '?', '#']) => {
            return Err(INVALID_URL.into());
        }
        None => {
            let host = authority(value).rsplit('@').next().unwrap_or_default();
            if !host.starts_with('[')
                && host.split_once(':').is_some_and(|(_, port)| {
                    port.is_empty() || !port.bytes().all(|byte| byte.is_ascii_digit())
                })
            {
                return Err(INVALID_URL.into());
            }
            Cow::Owned(format!("http://{value}"))
        }
    };
    let url = Url::parse(&input).map_err(|_| INVALID_URL)?;
    if !matches!(url.scheme(), "http" | "https") || url.host().is_none() {
        return Err(INVALID_URL.into());
    }
    Ok(url)
}

pub(super) fn prepare(draft: &RequestDraft, variables: &Variables) -> Result<Url, Failure> {
    let resolved = resolve(draft.url.trim(), variables, MAX_URL)?;
    let mut url = parse(resolved.trim()).map_err(|_| invalid_url(INVALID_URL))?;
    if !url.username().is_empty() || url.password().is_some() {
        return Err(invalid_url(
            "Use an Authorization header instead of credentials in the URL.",
        ));
    }
    url.set_fragment(None);
    apply_path_parameters(&mut url, &draft.path, variables)?;
    let mut query_bytes = 0;
    for field in &draft.query {
        if field.name.is_empty() && field.value.is_empty() {
            continue;
        }
        let name = resolve(&field.name, variables, MAX_URL)?;
        let value = resolve(&field.value, variables, MAX_URL)?;
        query_bytes += name.len() + value.len();
        if query_bytes > MAX_URL {
            return Err(Failure::local(
                ErrorCode::RequestTooLarge,
                Stage::Validation,
                "Resolved query parameters exceed 16 KiB.",
            ));
        }
        url.query_pairs_mut().append_pair(&name, &value);
    }
    if url.as_str().len() > MAX_URL {
        return Err(Failure::local(
            ErrorCode::RequestTooLarge,
            Stage::Validation,
            "The encoded URL exceeds 16 KiB.",
        ));
    }
    Ok(url)
}

fn is_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 128
        && name
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-'))
}

fn apply_path_parameters(
    url: &mut Url,
    fields: &[Field],
    variables: &Variables,
) -> Result<(), Failure> {
    let mut values = BTreeMap::new();
    for field in fields {
        let name = field.name.trim();
        if name.is_empty() && field.value.is_empty() {
            continue;
        }
        if !is_name(name) {
            return Err(invalid_url(
                "Path parameter names use 1 to 128 letters, digits, underscores, or hyphens.",
            ));
        }
        if values.insert(name, field.value.as_str()).is_some() {
            return Err(invalid_url("A path parameter is listed more than once."));
        }
    }

    let mut path = String::new();
    let mut replaced = false;
    for (index, segment) in url.path().split('/').enumerate() {
        if index > 0 {
            path.push('/');
        }
        if let Some(name) = segment.strip_prefix(':').filter(|name| is_name(name)) {
            let value = values
                .get(name)
                .ok_or_else(|| invalid_url("Set a value for each path parameter."))?;
            let value = resolve(value, variables, MAX_URL)?;
            if matches!(value.as_str(), "" | "." | "..") {
                return Err(invalid_url("A path parameter cannot be empty, . or ..."));
            }
            encode_segment(&mut path, &value);
            replaced = true;
        } else {
            path.push_str(segment);
        }
        if path.len() > MAX_URL {
            return Err(Failure::local(
                ErrorCode::RequestTooLarge,
                Stage::Validation,
                "The encoded URL exceeds 16 KiB.",
            ));
        }
    }
    if replaced {
        url.set_path(&path);
    }
    Ok(())
}

fn encode_segment(output: &mut String, value: &str) {
    const HEX: &[u8; 16] = b"0123456789ABCDEF";
    for byte in value.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'.' | b'_' | b'~') {
            output.push(char::from(byte));
        } else {
            output.push('%');
            output.push(char::from(HEX[(byte >> 4) as usize]));
            output.push(char::from(HEX[(byte & 15) as usize]));
        }
    }
}

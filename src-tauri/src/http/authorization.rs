use base64::{Engine, engine::general_purpose::STANDARD};
use reqwest::{
    Url,
    header::{AUTHORIZATION, HeaderMap, HeaderName, HeaderValue},
};
use serde::{Deserialize, Serialize};

use super::{Variables, digest, urls::MAX_URL, valid_variable_name};

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ApiKeyLocation {
    Header,
    Query,
}

#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Authorization {
    #[default]
    None,
    Basic {
        username_variable: String,
        password_variable: String,
    },
    Digest {
        username_variable: String,
        password_variable: String,
    },
    Bearer {
        token_variable: String,
    },
    ApiKey {
        name: String,
        value_variable: String,
        location: ApiKeyLocation,
    },
}

impl Authorization {
    pub(super) fn validate(&self) -> Result<(), String> {
        let valid = |name: &str| {
            valid_variable_name(name) && name == name.trim() && !name.contains(['{', '}'])
        };
        let valid = match self {
            Self::None => true,
            Self::Basic {
                username_variable,
                password_variable,
            }
            | Self::Digest {
                username_variable,
                password_variable,
            } => valid(username_variable) && valid(password_variable),
            Self::Bearer { token_variable } => valid(token_variable),
            Self::ApiKey {
                name,
                value_variable,
                location,
            } => {
                if name.is_empty()
                    || name.len() > 128
                    || name != name.trim()
                    || name.contains(['{', '}'])
                    || name.chars().any(char::is_control)
                {
                    return Err("Enter the API key name from the API documentation.".into());
                }
                if matches!(location, ApiKeyLocation::Header) {
                    api_key_header(name)?;
                }
                valid(value_variable)
            }
        };
        if !valid {
            return Err("Enter the names of session variables in Authorization.".into());
        }
        Ok(())
    }

    pub(super) fn apply<'a>(
        &self,
        headers: &mut HeaderMap,
        url: &mut Url,
        variables: &'a Variables,
    ) -> Result<Option<digest::Credentials<'a>>, String> {
        self.validate()?;
        let value = match self {
            Self::None => return Ok(None),
            Self::ApiKey {
                name,
                value_variable,
                location,
            } => {
                apply_api_key(headers, url, variables, name, value_variable, *location)?;
                return Ok(None);
            }
            Self::Digest {
                username_variable,
                password_variable,
            } => {
                check_authorization_header(headers)?;
                let username = credential(variables, username_variable)?;
                let password = credential(variables, password_variable)?;
                if username.is_empty() || username.contains(':') {
                    return Err(
                        "A Digest auth username must be non-empty and cannot contain a colon."
                            .into(),
                    );
                }
                return Ok(Some(digest::Credentials { username, password }));
            }
            Self::Basic {
                username_variable,
                password_variable,
            } => {
                check_authorization_header(headers)?;
                let username = credential(variables, username_variable)?;
                let password = credential(variables, password_variable)?;
                if username.is_empty() || username.contains(':') {
                    return Err(
                        "A Basic auth username must be non-empty and cannot contain a colon."
                            .into(),
                    );
                }
                format!(
                    "Basic {}",
                    STANDARD.encode(format!("{username}:{password}"))
                )
            }
            Self::Bearer { token_variable } => {
                check_authorization_header(headers)?;
                let token = credential(variables, token_variable)?;
                if token.is_empty() || token.chars().any(char::is_whitespace) || !token.is_ascii() {
                    return Err("Use a non-empty Bearer token without whitespace.".into());
                }
                format!("Bearer {token}")
            }
        };
        insert_sensitive_header(headers, AUTHORIZATION, &value)?;
        Ok(None)
    }
}

fn check_authorization_header(headers: &HeaderMap) -> Result<(), String> {
    if headers.contains_key(AUTHORIZATION) {
        return Err("Disable the Authorization header row to use the Authorization tab.".into());
    }
    Ok(())
}

fn api_key_header(name: &str) -> Result<HeaderName, String> {
    let header = HeaderName::from_bytes(name.as_bytes())
        .map_err(|_| "The API key name must be a valid HTTP header name.")?;
    if matches!(
        header.as_str(),
        "content-length" | "transfer-encoding" | "host" | "content-type"
    ) {
        return Err("Choose a header name that is not used to route or format the request.".into());
    }
    Ok(header)
}

fn apply_api_key(
    headers: &mut HeaderMap,
    url: &mut Url,
    variables: &Variables,
    name: &str,
    value_variable: &str,
    location: ApiKeyLocation,
) -> Result<(), String> {
    let value = credential(variables, value_variable)?;
    if value.trim().is_empty() {
        return Err("Set a non-empty API key value in Variables.".into());
    }
    match location {
        ApiKeyLocation::Header => {
            let header = api_key_header(name)?;
            if headers.contains_key(&header) {
                return Err("Disable the matching header row to use API key authorization.".into());
            }
            if value != value.trim_matches(' ') {
                return Err("The API key header value cannot start or end with spaces.".into());
            }
            insert_sensitive_header(headers, header, value)
        }
        ApiKeyLocation::Query => {
            if url.query_pairs().any(|(key, _)| key == name) {
                return Err(
                    "Remove the matching query parameter to use API key authorization.".into(),
                );
            }
            url.query_pairs_mut().append_pair(name, value);
            if url.as_str().len() > MAX_URL {
                return Err("The encoded URL exceeds 16 KiB.".into());
            }
            Ok(())
        }
    }
}

fn insert_sensitive_header(
    headers: &mut HeaderMap,
    name: HeaderName,
    value: &str,
) -> Result<(), String> {
    let mut value =
        HeaderValue::from_str(value).map_err(|_| "The authorization header value is invalid.")?;
    value.set_sensitive(true);
    headers.insert(name, value);
    Ok(())
}

fn credential<'a>(variables: &'a Variables, name: &str) -> Result<&'a str, String> {
    let value = variables
        .get(name)
        .and_then(|value| value.as_str())
        .ok_or_else(|| format!("Set a text value for session variable: {name}"))?;
    if value.len() > 8192 || value.chars().any(char::is_control) {
        return Err(
            "Authorization values must be at most 8 KiB and contain no control characters.".into(),
        );
    }
    Ok(value)
}

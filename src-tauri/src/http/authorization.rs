use base64::{Engine, engine::general_purpose::STANDARD};
use reqwest::{
    Url,
    header::{AUTHORIZATION, HeaderMap, HeaderName, HeaderValue},
};
use serde::{Deserialize, Serialize};

use super::{Variables, digest, oauth, service_auth, signing, urls::MAX_URL, valid_variable_name};

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ApiKeyLocation {
    Header,
    Query,
}

#[derive(Clone, Copy, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ClientAuthentication {
    #[default]
    Basic,
    Body,
}

pub(super) enum SendAuthorization<'a> {
    None,
    Digest(digest::Credentials<'a>),
    OAuth1(oauth::SigningCredentials<'a>),
    OAuth2(oauth::ClientCredentials<'a>),
    Hawk(signing::Hawk<'a>),
    Aws(signing::Aws<'a>),
    EdgeGrid(service_auth::EdgeGrid<'a>),
    AtlassianAsap(service_auth::AtlassianAsap<'a>),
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
    Hawk {
        id_variable: String,
        key_variable: String,
        #[serde(default)]
        include_payload_hash: bool,
    },
    #[serde(rename = "awsSigV4")]
    AwsSigV4 {
        access_key_variable: String,
        secret_key_variable: String,
        #[serde(default)]
        session_token_variable: String,
        region: String,
        service: String,
    },
    ApiKey {
        name: String,
        value_variable: String,
        location: ApiKeyLocation,
    },
    EdgeGrid {
        access_token_variable: String,
        client_token_variable: String,
        client_secret_variable: String,
    },
    AtlassianAsap {
        issuer: String,
        audience: String,
        key_id: String,
        #[serde(default)]
        subject: String,
        private_key_variable: String,
    },
    #[serde(rename = "oauth1")]
    OAuth1 {
        consumer_key_variable: String,
        consumer_secret_variable: String,
        token_variable: String,
        token_secret_variable: String,
    },
    #[serde(rename = "oauth2")]
    OAuth2 {
        token_url: String,
        client_id_variable: String,
        client_secret_variable: String,
        #[serde(default)]
        scope: String,
        #[serde(default)]
        client_authentication: ClientAuthentication,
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
            Self::Hawk {
                id_variable,
                key_variable,
                ..
            } => valid(id_variable) && valid(key_variable),
            Self::EdgeGrid {
                access_token_variable,
                client_token_variable,
                client_secret_variable,
            } => [
                access_token_variable,
                client_token_variable,
                client_secret_variable,
            ]
            .into_iter()
            .all(|name| valid(name)),
            Self::AtlassianAsap {
                issuer,
                audience,
                key_id,
                subject,
                private_key_variable,
            } => {
                if [issuer, audience, key_id]
                    .into_iter()
                    .any(|value| value.is_empty())
                    || ![issuer, audience, key_id, subject]
                        .into_iter()
                        .all(|value| {
                            value.len() <= 512
                                && value == value.trim()
                                && !value.chars().any(char::is_control)
                        })
                {
                    return Err("Enter an ASAP issuer, audience, and key ID. Each field can contain up to 512 bytes.".into());
                }
                valid(private_key_variable)
            }
            Self::AwsSigV4 {
                access_key_variable,
                secret_key_variable,
                session_token_variable,
                region,
                service,
            } => {
                let valid_scope = |value: &str| {
                    !value.is_empty()
                        && value.len() <= 64
                        && value.bytes().all(|byte| {
                            byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-'
                        })
                };
                if !valid_scope(region) || !valid_scope(service) {
                    return Err("Enter an AWS region and service name using lowercase letters, digits, or hyphens.".into());
                }
                valid(access_key_variable)
                    && valid(secret_key_variable)
                    && (session_token_variable.is_empty() || valid(session_token_variable))
            }
            Self::OAuth1 {
                consumer_key_variable,
                consumer_secret_variable,
                token_variable,
                token_secret_variable,
            } => [
                consumer_key_variable,
                consumer_secret_variable,
                token_variable,
                token_secret_variable,
            ]
            .into_iter()
            .all(|name| valid(name)),
            Self::OAuth2 {
                token_url,
                client_id_variable,
                client_secret_variable,
                scope,
                ..
            } => {
                oauth::token_endpoint(token_url)?;
                let scope = scope.trim();
                if scope.len() > 1024
                    || !scope
                        .bytes()
                        .all(|byte| matches!(byte, b' ' | b'!' | b'#'..=b'[' | b']'..=b'~'))
                {
                    return Err(
                        "Enter OAuth 2.0 scopes as space-separated names, up to 1 KiB.".into(),
                    );
                }
                valid(client_id_variable) && valid(client_secret_variable)
            }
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
        &'a self,
        headers: &mut HeaderMap,
        url: &mut Url,
        variables: &'a Variables,
    ) -> Result<SendAuthorization<'a>, String> {
        self.validate()?;
        let value = match self {
            Self::None => return Ok(SendAuthorization::None),
            Self::ApiKey {
                name,
                value_variable,
                location,
            } => {
                apply_api_key(headers, url, variables, name, value_variable, *location)?;
                return Ok(SendAuthorization::None);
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
                return Ok(SendAuthorization::Digest(digest::Credentials {
                    username,
                    password,
                }));
            }
            Self::OAuth1 {
                consumer_key_variable,
                consumer_secret_variable,
                token_variable,
                token_secret_variable,
            } => {
                check_authorization_header(headers)?;
                check_oauth_url(url)?;
                return Ok(SendAuthorization::OAuth1(oauth::SigningCredentials {
                    consumer_key: nonempty_credential(variables, consumer_key_variable)?,
                    consumer_secret: nonempty_credential(variables, consumer_secret_variable)?,
                    token: nonempty_credential(variables, token_variable)?,
                    token_secret: nonempty_credential(variables, token_secret_variable)?,
                }));
            }
            Self::Hawk {
                id_variable,
                key_variable,
                include_payload_hash,
            } => {
                check_signing(headers, url)?;
                return Ok(SendAuthorization::Hawk(signing::Hawk {
                    id: nonempty_credential(variables, id_variable)?,
                    key: nonempty_credential(variables, key_variable)?,
                    include_payload_hash: *include_payload_hash,
                }));
            }
            Self::EdgeGrid {
                access_token_variable,
                client_token_variable,
                client_secret_variable,
            } => {
                check_signing(headers, url)?;
                return Ok(SendAuthorization::EdgeGrid(service_auth::EdgeGrid {
                    access_token: nonempty_credential(variables, access_token_variable)?,
                    client_token: nonempty_credential(variables, client_token_variable)?,
                    client_secret: nonempty_credential(variables, client_secret_variable)?,
                }));
            }
            Self::AtlassianAsap {
                issuer,
                audience,
                key_id,
                subject,
                private_key_variable,
            } => {
                check_signing(headers, url)?;
                return Ok(SendAuthorization::AtlassianAsap(
                    service_auth::AtlassianAsap {
                        issuer,
                        audience,
                        key_id,
                        subject: if subject.is_empty() { issuer } else { subject },
                        private_key: nonempty_credential(variables, private_key_variable)?,
                    },
                ));
            }
            Self::AwsSigV4 {
                access_key_variable,
                secret_key_variable,
                session_token_variable,
                region,
                service,
            } => {
                check_signing(headers, url)?;
                let access_key = nonempty_credential(variables, access_key_variable)?;
                if !access_key.bytes().all(|byte| byte.is_ascii_alphanumeric()) {
                    return Err("The AWS access key must contain only letters and digits.".into());
                }
                return Ok(SendAuthorization::Aws(signing::Aws {
                    access_key,
                    secret_key: nonempty_credential(variables, secret_key_variable)?,
                    session_token: (!session_token_variable.is_empty())
                        .then(|| nonempty_credential(variables, session_token_variable))
                        .transpose()?,
                    region,
                    service,
                }));
            }
            Self::OAuth2 {
                token_url,
                client_id_variable,
                client_secret_variable,
                scope,
                client_authentication,
            } => {
                check_authorization_header(headers)?;
                check_oauth_url(url)?;
                return Ok(SendAuthorization::OAuth2(oauth::ClientCredentials {
                    endpoint: oauth::token_endpoint(token_url)?,
                    client_id: nonempty_credential(variables, client_id_variable)?,
                    client_secret: nonempty_credential(variables, client_secret_variable)?,
                    scope: scope.trim(),
                    authentication: *client_authentication,
                }));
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
        Ok(SendAuthorization::None)
    }
}

fn check_oauth_url(url: &Url) -> Result<(), String> {
    if !oauth::allows_credentials(url) {
        return Err("OAuth requests must use HTTPS or loopback HTTP.".into());
    }
    Ok(())
}

fn check_signing(headers: &HeaderMap, url: &Url) -> Result<(), String> {
    check_authorization_header(headers)?;
    if !oauth::allows_credentials(url) {
        return Err("Signed requests must use HTTPS or loopback HTTP.".into());
    }
    Ok(())
}

fn nonempty_credential<'a>(variables: &'a Variables, name: &str) -> Result<&'a str, String> {
    let value = credential(variables, name)?;
    if value.is_empty() {
        return Err(format!(
            "Set a non-empty value for session variable: {name}"
        ));
    }
    Ok(value)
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

pub(super) fn insert_sensitive_header(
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

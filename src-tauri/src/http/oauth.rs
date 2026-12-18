use std::{
    net::IpAddr,
    time::{SystemTime, UNIX_EPOCH},
};

use base64::{Engine, engine::general_purpose::STANDARD};
use hmac::{Hmac, Mac};
use percent_encoding::{AsciiSet, NON_ALPHANUMERIC, utf8_percent_encode};
use reqwest::{
    Client, Request, RequestBuilder, Url,
    header::{ACCEPT, CONTENT_TYPE, HOST},
};
use serde::Deserialize;
use sha1::Sha1;

use super::{ClientAuthentication, urls::MAX_URL};

const OAUTH_ESCAPE: &AsciiSet = &NON_ALPHANUMERIC
    .remove(b'-')
    .remove(b'.')
    .remove(b'_')
    .remove(b'~');
const FORM: &str = "application/x-www-form-urlencoded";

pub(super) struct SigningCredentials<'a> {
    pub consumer_key: &'a str,
    pub consumer_secret: &'a str,
    pub token: &'a str,
    pub token_secret: &'a str,
}

impl SigningCredentials<'_> {
    pub(super) fn sign(&self, request: &Request) -> Result<String, String> {
        let timestamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| "The system clock is invalid for OAuth 1.0.")?
            .as_secs();
        let mut bytes = [0u8; 16];
        getrandom::fill(&mut bytes).map_err(|_| "Could not generate an OAuth 1.0 nonce.")?;
        self.sign_with(request, &STANDARD.encode(bytes), timestamp)
    }

    fn sign_with(&self, request: &Request, nonce: &str, timestamp: u64) -> Result<String, String> {
        if request.headers().contains_key(HOST) || request.method() == reqwest::Method::CONNECT {
            return Err("OAuth 1.0 requires the URL host and does not support CONNECT.".into());
        }
        let timestamp = timestamp.to_string();
        let oauth = [
            ("oauth_consumer_key", self.consumer_key),
            ("oauth_nonce", nonce),
            ("oauth_signature_method", "HMAC-SHA1"),
            ("oauth_timestamp", &timestamp),
            ("oauth_token", self.token),
        ];
        let body = request
            .headers()
            .get(CONTENT_TYPE)
            .and_then(|header| header.to_str().ok())
            .and_then(|header| header.split(';').next())
            .filter(|mime| mime.trim().eq_ignore_ascii_case(FORM))
            .and_then(|_| request.body().and_then(reqwest::Body::as_bytes))
            .unwrap_or_default();
        let mut params = Vec::new();
        for (name, value) in request
            .url()
            .query_pairs()
            .chain(form_urlencoded::parse(body))
        {
            if name.starts_with("oauth_") {
                return Err(
                    "Remove OAuth parameters from the query and form body before signing.".into(),
                );
            }
            params.push((encode(&name), encode(&value)));
        }
        params.extend(
            oauth
                .iter()
                .map(|(name, value)| (encode(name), encode(value))),
        );
        params.sort_unstable();
        let normalized = params
            .into_iter()
            .map(|(name, value)| format!("{name}={value}"))
            .collect::<Vec<_>>()
            .join("&");
        let mut base_url = request.url().clone();
        base_url.set_query(None);
        base_url.set_fragment(None);
        let base = format!(
            "{}&{}&{}",
            request.method().as_str().to_ascii_uppercase(),
            encode(base_url.as_str()),
            encode(&normalized)
        );
        let key = format!(
            "{}&{}",
            encode(self.consumer_secret),
            encode(self.token_secret)
        );
        let mut mac = Hmac::<Sha1>::new_from_slice(key.as_bytes())
            .map_err(|_| "Could not initialize OAuth 1.0 signing.")?;
        mac.update(base.as_bytes());
        let signature = STANDARD.encode(mac.finalize().into_bytes());
        let fields = oauth
            .into_iter()
            .chain([("oauth_signature", signature.as_str())])
            .map(|(name, value)| format!("{name}=\"{}\"", encode(value)))
            .collect::<Vec<_>>()
            .join(", ");
        Ok(format!("OAuth {fields}"))
    }
}

fn encode(value: &str) -> String {
    utf8_percent_encode(value, OAUTH_ESCAPE).to_string()
}

pub(super) fn allows_credentials(url: &Url) -> bool {
    url.scheme() == "https"
        || (url.scheme() == "http"
            && url.host_str().is_some_and(|host| {
                host == "localhost"
                    || host
                        .trim_matches(['[', ']'])
                        .parse::<IpAddr>()
                        .is_ok_and(|ip| ip.is_loopback())
            }))
}

pub(super) fn token_endpoint(value: &str) -> Result<Url, String> {
    let value = value.trim();
    let endpoint = Url::parse(value).map_err(|_| "Enter an absolute OAuth 2.0 token URL.")?;
    if !allows_credentials(&endpoint) {
        return Err("The OAuth 2.0 token URL must use HTTPS or loopback HTTP.".into());
    }
    if value.len() > MAX_URL
        || endpoint.as_str().len() > MAX_URL
        || endpoint.fragment().is_some()
        || super::urls::contains_user_info(value)
        || endpoint.query_pairs().any(|(name, _)| {
            matches!(
                name.to_ascii_lowercase().as_str(),
                "client_secret" | "access_token" | "refresh_token" | "token" | "password"
            )
        })
    {
        return Err("Use a token URL without credentials or fragments, up to 16 KiB.".into());
    }
    Ok(endpoint)
}

pub(super) struct ClientCredentials<'a> {
    pub endpoint: Url,
    pub client_id: &'a str,
    pub client_secret: &'a str,
    pub scope: &'a str,
    pub authentication: ClientAuthentication,
}

#[derive(Deserialize)]
struct Token {
    access_token: String,
    token_type: String,
}

impl ClientCredentials<'_> {
    fn token_request(&self, client: &Client) -> RequestBuilder {
        let mut form = form_urlencoded::Serializer::new(String::new());
        form.append_pair("grant_type", "client_credentials");
        if !self.scope.is_empty() {
            form.append_pair("scope", self.scope);
        }
        let mut request = client
            .post(self.endpoint.clone())
            .header(ACCEPT, "application/json");
        match self.authentication {
            ClientAuthentication::Basic => {
                let encode = |value: &str| {
                    form_urlencoded::byte_serialize(value.as_bytes()).collect::<String>()
                };
                request =
                    request.basic_auth(encode(self.client_id), Some(encode(self.client_secret)));
            }
            ClientAuthentication::Body => {
                form.append_pair("client_id", self.client_id)
                    .append_pair("client_secret", self.client_secret);
            }
        }
        request.header(CONTENT_TYPE, FORM).body(form.finish())
    }

    pub(super) async fn bearer(&self, client: &Client) -> Result<String, String> {
        let mut response = self
            .token_request(client)
            .send()
            .await
            .map_err(|_| "Could not reach the OAuth 2.0 token endpoint.")?;
        if !response.status().is_success() {
            return Err(format!(
                "OAuth 2.0 token endpoint returned HTTP {}.",
                response.status().as_u16()
            ));
        }
        let mut bytes = Vec::new();
        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(|_| "Could not read the OAuth 2.0 token response.")?
        {
            if chunk.len() > (64 * 1024) - bytes.len() {
                return Err("The OAuth 2.0 token response exceeds 64 KiB.".into());
            }
            bytes.extend_from_slice(&chunk);
        }
        let token: Token = serde_json::from_slice(&bytes)
            .map_err(|_| "The OAuth 2.0 token endpoint did not return a valid token response.")?;
        let base = token.access_token.trim_end_matches('=');
        if !token.token_type.eq_ignore_ascii_case("Bearer")
            || base.is_empty()
            || token.access_token.len() > 8192
            || !base
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || b"-._~+/".contains(&byte))
        {
            return Err(
                "The OAuth 2.0 token endpoint did not return a supported Bearer token.".into(),
            );
        }
        Ok(format!("Bearer {}", token.access_token))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn signs_the_corrected_rfc5849_form_request() -> Result<(), Box<dyn std::error::Error>> {
        let request = Client::new()
            .post("http://example.com/request?b5=%3D%253D&a3=a&c%40=&a2=r%20b")
            .header(CONTENT_TYPE, FORM)
            .body("c2&a3=2+q")
            .build()?;
        let credentials = SigningCredentials {
            consumer_key: "9djdj82h48djs9d2",
            consumer_secret: "j49sk3j29djd",
            token: "kkk9d7dh3k39sjv7",
            token_secret: "dh893hdasih9",
        };
        let value = credentials.sign_with(&request, "7d8f3e4a", 137131201)?;
        assert!(value.contains("oauth_signature=\"r6%2FTJjbCOr97%2F%2BUU0NsvSne7s5g%3D\""));
        Ok(())
    }
}

use http_auth::{
    ChallengeParser, DigestClient, PasswordParams,
    digest::{Algorithm, Qop},
};
use reqwest::{
    Request,
    header::{HeaderMap, HeaderValue, WWW_AUTHENTICATE},
};

pub(super) struct Credentials<'a> {
    pub username: &'a str,
    pub password: &'a str,
}

impl Credentials<'_> {
    pub(super) fn respond(&self, headers: &HeaderMap, request: &Request) -> Option<HeaderValue> {
        let mut challenge = headers
            .get_all(WWW_AUTHENTICATE)
            .iter()
            .filter_map(|header| std::str::from_utf8(header.as_bytes()).ok())
            .flat_map(|value| ChallengeParser::new(value).map_while(Result::ok))
            .filter(|challenge| challenge.scheme.eq_ignore_ascii_case("Digest"))
            .filter_map(|challenge| DigestClient::try_from(&challenge).ok())
            .filter(|challenge| !challenge.nonce().is_empty() && (challenge.qop() & Qop::Auth))
            .max_by_key(|challenge| {
                let strength = match challenge.algorithm() {
                    Algorithm::Sha512Trunc256 => 3,
                    Algorithm::Sha256 => 2,
                    Algorithm::Md5 => 1,
                    _ => 0,
                };
                (strength, !challenge.rfc2069_compat())
            })?;
        let uri = if let Some(query) = request.url().query() {
            format!("{}?{query}", request.url().path())
        } else {
            request.url().path().to_owned()
        };
        let response = challenge
            .respond(&PasswordParams {
                username: self.username,
                password: self.password,
                uri: &uri,
                method: request.method().as_str(),
                body: None,
            })
            .ok()?;
        let mut value = HeaderValue::from_str(&response).ok()?;
        value.set_sensitive(true);
        Some(value)
    }
}

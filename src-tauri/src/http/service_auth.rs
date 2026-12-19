use base64::{
    Engine,
    engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD},
};
use hmac::{Hmac, Mac};
use reqwest::{Method, Request, header::AUTHORIZATION};
use ring::{
    rand::SystemRandom,
    signature::{RSA_PKCS1_SHA256, RsaKeyPair},
};
use serde_json::json;
use sha2::{Digest, Sha256};
use time::OffsetDateTime;
use uuid::Uuid;

use super::{
    authorization::insert_sensitive_header,
    signing::{body_bytes, check_target},
};

const EDGEGRID_BODY_LIMIT: usize = 131_072;
const ASAP_LIFETIME_SECONDS: i64 = 3600;

pub(super) struct EdgeGrid<'a> {
    pub access_token: &'a str,
    pub client_token: &'a str,
    pub client_secret: &'a str,
}

impl EdgeGrid<'_> {
    pub(super) fn apply(&self, request: &mut Request) -> Result<(), String> {
        let now = OffsetDateTime::now_utc();
        let timestamp = format!(
            "{:04}{:02}{:02}T{:02}:{:02}:{:02}+0000",
            now.year(),
            u8::from(now.month()),
            now.day(),
            now.hour(),
            now.minute(),
            now.second(),
        );
        let header = self.sign(request, &timestamp, &Uuid::new_v4().to_string())?;
        insert_sensitive_header(request.headers_mut(), AUTHORIZATION, &header)
    }

    fn sign(&self, request: &Request, timestamp: &str, nonce: &str) -> Result<String, String> {
        check_target(request)?;
        if [self.client_token, self.access_token].iter().any(|token| {
            !token
                .bytes()
                .all(|byte| byte.is_ascii_graphic() && byte != b';')
        }) {
            return Err("EdgeGrid tokens must use visible ASCII without semicolons.".into());
        }
        let url = request.url();
        let host = url.host_str().ok_or("EdgeGrid requires a URL host.")?;
        let authority = match url.port() {
            Some(port) => format!("{host}:{port}"),
            None => host.to_owned(),
        };
        let target = match url.query().filter(|query| !query.is_empty()) {
            Some(query) => format!("{}?{query}", url.path()),
            None => url.path().to_owned(),
        };
        let content_hash = if request.method() == Method::POST {
            let body = body_bytes(request)?;
            if body.is_empty() {
                String::new()
            } else {
                STANDARD.encode(Sha256::digest(&body[..body.len().min(EDGEGRID_BODY_LIMIT)]))
            }
        } else {
            String::new()
        };
        let authorization = format!(
            "EG1-HMAC-SHA256 client_token={};access_token={};timestamp={timestamp};nonce={nonce};",
            self.client_token, self.access_token,
        );
        let data = [
            request.method().as_str(),
            url.scheme(),
            &authority,
            &target,
            "",
            &content_hash,
            &authorization,
        ]
        .join("\t");
        let key = hmac_sha256(self.client_secret, timestamp)?;
        let signature = hmac_sha256(&key, &data)?;
        Ok(format!("{authorization}signature={signature}"))
    }
}

fn hmac_sha256(key: &str, data: &str) -> Result<String, String> {
    let mut mac = Hmac::<Sha256>::new_from_slice(key.as_bytes())
        .map_err(|_| "Could not sign the EdgeGrid request.")?;
    mac.update(data.as_bytes());
    Ok(STANDARD.encode(mac.finalize().into_bytes()))
}

pub(super) struct AtlassianAsap<'a> {
    pub issuer: &'a str,
    pub audience: &'a str,
    pub key_id: &'a str,
    pub subject: &'a str,
    pub private_key: &'a str,
}

impl AtlassianAsap<'_> {
    pub(super) fn bearer(&self, request: &Request) -> Result<String, String> {
        check_target(request)?;
        let invalid_key =
            "Use an unencrypted RSA PKCS#8 private key in Base64 DER format for ASAP.";
        let key = STANDARD.decode(self.private_key).map_err(|_| invalid_key)?;
        let key = RsaKeyPair::from_pkcs8(&key).map_err(|_| invalid_key)?;
        let now = OffsetDateTime::now_utc().unix_timestamp();
        let header = json!({ "alg": "RS256", "typ": "JWT", "kid": self.key_id });
        let claims = json!({
            "iss": self.issuer,
            "aud": self.audience,
            "sub": self.subject,
            "iat": now,
            "exp": now + ASAP_LIFETIME_SECONDS,
            "jti": Uuid::new_v4().to_string(),
        });
        let input = format!(
            "{}.{}",
            URL_SAFE_NO_PAD.encode(header.to_string()),
            URL_SAFE_NO_PAD.encode(claims.to_string()),
        );
        let mut signature = vec![0; key.public().modulus_len()];
        key.sign(
            &RSA_PKCS1_SHA256,
            &SystemRandom::new(),
            input.as_bytes(),
            &mut signature,
        )
        .map_err(|_| "Could not sign the ASAP token with the supplied RSA key.")?;
        Ok(format!(
            "Bearer {input}.{}",
            URL_SAFE_NO_PAD.encode(signature)
        ))
    }
}

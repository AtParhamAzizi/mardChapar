use std::time::SystemTime;

use aws_credential_types::Credentials;
use aws_sigv4::{
    http_request::{
        PayloadChecksumKind, PercentEncodingMode, SignableBody, SignableRequest, SigningSettings,
        UriPathNormalizationMode, sign,
    },
    sign::v4,
};
use reqwest::{
    Method, Request,
    header::{AUTHORIZATION, CONTENT_TYPE, HOST, HeaderName, HeaderValue},
};

use super::authorization::insert_sensitive_header;

pub(super) struct Hawk<'a> {
    pub id: &'a str,
    pub key: &'a str,
    pub include_payload_hash: bool,
}

impl Hawk<'_> {
    pub(super) fn apply(&self, request: &mut Request) -> Result<(), String> {
        check_target(request)?;
        let invalid =
            "Could not sign the Hawk request. Check the credential ID and request headers.";
        let algorithm = hawk::DigestAlgorithm::Sha256;
        let credentials = hawk::Credentials {
            id: self.id.into(),
            key: hawk::Key::new(self.key, algorithm).map_err(|_| invalid)?,
        };
        let method = request.method().as_str().to_ascii_uppercase();
        let mut builder =
            hawk::RequestBuilder::from_url(&method, request.url()).map_err(|_| invalid)?;
        let hash;
        if self.include_payload_hash {
            let media_type = match request.headers().get(CONTENT_TYPE) {
                Some(value) => value.to_str().map_err(|_| invalid)?,
                None => "",
            };
            let media_type = media_type
                .split(';')
                .next()
                .unwrap_or_default()
                .trim()
                .to_ascii_lowercase();
            hash = hawk::PayloadHasher::hash(media_type, algorithm, body_bytes(request)?)
                .map_err(|_| invalid)?;
            builder = builder.hash(hash.as_slice());
        }
        let header = builder
            .request()
            .make_header(&credentials)
            .map_err(|_| invalid)?;
        insert_sensitive_header(
            request.headers_mut(),
            AUTHORIZATION,
            &format!("Hawk {header}"),
        )
    }
}

pub(super) struct Aws<'a> {
    pub access_key: &'a str,
    pub secret_key: &'a str,
    pub session_token: Option<&'a str>,
    pub region: &'a str,
    pub service: &'a str,
}

impl Aws<'_> {
    pub(super) fn apply(&self, request: &mut Request, time: SystemTime) -> Result<(), String> {
        check_target(request)?;
        if ["x-amz-date", "x-amz-security-token", "x-amz-content-sha256"]
            .iter()
            .any(|name| request.headers().contains_key(*name))
            || request.url().query_pairs().any(|(name, _)| {
                matches!(
                    name.to_ascii_lowercase().as_str(),
                    "x-amz-algorithm"
                        | "x-amz-credential"
                        | "x-amz-date"
                        | "x-amz-expires"
                        | "x-amz-security-token"
                        | "x-amz-signedheaders"
                        | "x-amz-signature"
                )
            })
        {
            return Err(
                "Remove existing AWS signing headers or query parameters before signing.".into(),
            );
        }

        let invalid = "Could not sign the AWS request. Check the credentials and request headers.";
        let identity = Credentials::new(
            self.access_key,
            self.secret_key,
            self.session_token.map(str::to_owned),
            None,
            "mardChapar session",
        )
        .into();
        let mut settings = SigningSettings::default();
        if self.service == "s3" {
            settings.payload_checksum_kind = PayloadChecksumKind::XAmzSha256;
            settings.percent_encoding_mode = PercentEncodingMode::Single;
            settings.uri_path_normalization_mode = UriPathNormalizationMode::Disabled;
        }
        let params = v4::SigningParams::builder()
            .identity(&identity)
            .region(self.region)
            .name(self.service)
            .time(time)
            .settings(settings)
            .build()
            .map_err(|_| invalid)?
            .into();
        let headers = request
            .headers()
            .iter()
            .map(|(name, value)| {
                value
                    .to_str()
                    .map(|value| (name.as_str(), value))
                    .map_err(|_| "AWS Signature requires text header values.")
            })
            .collect::<Result<Vec<_>, _>>()?;
        let signable = SignableRequest::new(
            request.method().as_str(),
            request.url().as_str(),
            headers.into_iter(),
            SignableBody::Bytes(body_bytes(request)?),
        )
        .map_err(|_| invalid)?;
        let (instructions, _) = sign(signable, &params).map_err(|_| invalid)?.into_parts();
        let (headers, _) = instructions.into_parts();
        for header in headers {
            let mut value = HeaderValue::from_str(header.value()).map_err(|_| invalid)?;
            let name = HeaderName::from_static(header.name());
            value.set_sensitive(header.sensitive() || name == AUTHORIZATION);
            request.headers_mut().insert(name, value);
        }
        Ok(())
    }
}

pub(super) fn check_target(request: &Request) -> Result<(), String> {
    if request.method() == Method::CONNECT || request.headers().contains_key(HOST) {
        return Err("Signing requires the URL host and does not support CONNECT.".into());
    }
    Ok(())
}

pub(super) fn body_bytes(request: &Request) -> Result<&[u8], String> {
    match request.body() {
        None => Ok(&[]),
        Some(body) => body
            .as_bytes()
            .ok_or_else(|| "Signing requires a buffered request body.".into()),
    }
}

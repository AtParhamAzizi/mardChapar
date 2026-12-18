use base64::{Engine, engine::general_purpose::STANDARD};
use reqwest::Certificate;

const MAX_BYTES: usize = 256 * 1024;
const MAX_CERTIFICATES: usize = 16;
const BEGIN: &str = "-----BEGIN CERTIFICATE-----";
const END: &str = "-----END CERTIFICATE-----";
const INVALID: &str = "Choose a PEM file containing only CA certificates, without private keys.";

pub(super) fn parse_bundle(pem: &str) -> Result<Vec<Certificate>, String> {
    if pem.len() > MAX_BYTES {
        return Err("CA files must be 256 KiB or smaller.".into());
    }
    let mut rest = pem.trim();
    let mut certificates = Vec::new();
    while !rest.is_empty() {
        if certificates.len() == MAX_CERTIFICATES {
            return Err("Use a PEM bundle with at most 16 CA certificates.".into());
        }
        let (contents, following) = rest
            .strip_prefix(BEGIN)
            .and_then(|block| block.split_once(END))
            .ok_or(INVALID)?;
        let encoded: Vec<_> = contents
            .bytes()
            .filter(|byte| !byte.is_ascii_whitespace())
            .collect();
        let der = STANDARD.decode(encoded).map_err(|_| INVALID)?;
        if der.is_empty() {
            return Err(INVALID.into());
        }
        certificates.push(Certificate::from_der(&der).map_err(|_| INVALID)?);
        rest = following.trim();
    }
    if certificates.is_empty() {
        return Err(INVALID.into());
    }
    Ok(certificates)
}

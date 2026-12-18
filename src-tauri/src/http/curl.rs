use std::fmt::Write;

use reqwest::Method;

use super::{
    HttpVersion,
    authorization::SendAuthorization,
    transport::{PreparedBody, PreparedRequest},
};

pub(super) fn render(request: &PreparedRequest<'_>) -> Result<String, String> {
    let mut command = String::new();
    let has_body = !matches!(request.body, PreparedBody::None);
    if has_body && request.method == Method::HEAD {
        return Err("cURL preview does not support a HEAD request with a body.".into());
    }
    if let PreparedBody::Text(body) = &request.body {
        if body.contains('\0') {
            return Err("cURL preview does not support NUL characters in the request body.".into());
        }
        command.push_str("printf '%s' ");
        quote(&mut command, body);
        command.push_str(" | ");
    }
    command.push_str("curl --disable --globoff --noproxy '*'");
    if matches!(request.http_version, HttpVersion::Http1) {
        command.push_str(" --http1.1");
    }
    let seconds = request.timeout_ms / 1000;
    let millis = request.timeout_ms % 1000;
    write!(command, " --max-time {seconds}.{millis:03}")
        .map_err(|_| "Could not format the cURL command.")?;
    if request.method == Method::HEAD {
        command.push_str(" --head");
    }
    if matches!(request.authorization, SendAuthorization::Digest(_)) {
        command.push_str(concat!(
            " --digest --user ",
            "\"${MARDCHAPAR_DIGEST_USERNAME:?Set MARDCHAPAR_DIGEST_USERNAME}:",
            "${MARDCHAPAR_DIGEST_PASSWORD?Set MARDCHAPAR_DIGEST_PASSWORD}\"",
        ));
    }
    flag(&mut command, "--request", request.method.as_str());
    for (name, value) in &request.headers {
        let value = std::str::from_utf8(value.as_bytes())
            .map_err(|_| "cURL preview requires text header values.")?;
        let header = if value.is_empty() {
            format!("{name};")
        } else {
            format!("{name}: {value}")
        };
        flag(&mut command, "--header", &header);
    }
    if has_body {
        flag(&mut command, "--data-binary", "@-");
    }
    flag(&mut command, "--url", request.url.as_str());
    if matches!(request.body, PreparedBody::File) {
        command.push_str(
            " < \"${MARDCHAPAR_TEST_FILE:?Set MARDCHAPAR_TEST_FILE to your test file path}\"",
        );
    }
    Ok(command)
}

fn flag(command: &mut String, name: &str, value: &str) {
    command.push_str(" \\\n  ");
    command.push_str(name);
    command.push(' ');
    quote(command, value);
}

fn quote(command: &mut String, value: &str) {
    command.push('\'');
    command.push_str(&value.replace('\'', r"'\''"));
    command.push('\'');
}

use std::fmt::Write;

use reqwest::Method;

use super::transport::PreparedRequest;

pub(super) fn render(request: &PreparedRequest) -> Result<String, String> {
    let mut command = String::new();
    if let Some(body) = &request.body {
        if request.method == Method::HEAD {
            return Err("cURL preview does not support a HEAD request with a body.".into());
        }
        if body.contains('\0') {
            return Err("cURL preview does not support NUL characters in the request body.".into());
        }
        command.push_str("printf '%s' ");
        quote(&mut command, body);
        command.push_str(" | ");
    }
    command.push_str("curl --disable --globoff --noproxy '*'");
    let seconds = request.timeout_ms / 1000;
    let millis = request.timeout_ms % 1000;
    write!(command, " --max-time {seconds}.{millis:03}")
        .map_err(|_| "Could not format the cURL command.")?;
    if request.method == Method::HEAD {
        command.push_str(" --head");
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
    if request.body.is_some() {
        flag(&mut command, "--data-binary", "@-");
    }
    flag(&mut command, "--url", request.url.as_str());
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

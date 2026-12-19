mod authorization;
mod certificates;
mod curl;
mod digest;
mod oauth;
mod scripts;
mod service_auth;
mod signing;
mod snippets;
mod templates;
mod transport;
mod urls;

pub use authorization::{ApiKeyLocation, Authorization, ClientAuthentication};
pub use snippets::{Snippet, SnippetFormat};
pub(crate) use templates::validate_template;

use std::{collections::BTreeMap, time::Duration};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio::sync::{OnceCell, Semaphore};

use scripts::{Hook, HookOutput};

type Variables = BTreeMap<String, Value>;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Field {
    pub name: String,
    pub value: String,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RequestHeader {
    pub name: String,
    pub value: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub disabled: bool,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RequestDraft {
    pub method: String,
    pub url: String,
    #[serde(default)]
    pub path: Vec<Field>,
    pub query: Vec<Field>,
    pub headers: Vec<RequestHeader>,
    pub body: String,
    pub body_mode: BodyMode,
    pub timeout_ms: u64,
    #[serde(default)]
    pub http_version: HttpVersion,
    #[serde(default)]
    pub authorization: Authorization,
}

#[derive(Clone, Copy, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum HttpVersion {
    #[default]
    Auto,
    Http1,
}

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum BodyMode {
    None,
    Text,
    Json,
    Xml,
    Html,
    Javascript,
    Form,
    Binary,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpInput {
    pub request: RequestDraft,
    pub before: String,
    pub after: String,
    pub variables: Variables,
    pub file_data: Option<String>,
    pub ca_pem: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResponsePreview {
    pub status: u16,
    pub reason: &'static str,
    pub http_version: &'static str,
    pub headers: Vec<Field>,
    pub body: String,
    pub truncated: bool,
    pub binary: bool,
    pub preview_bytes: usize,
    pub elapsed_ms: u64,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TestResult {
    pub name: String,
    pub passed: bool,
    pub message: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScriptReport {
    pub stage: &'static str,
    pub logs: Vec<String>,
    pub tests: Vec<TestResult>,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpOutput {
    pub response: Option<ResponsePreview>,
    pub variables: Variables,
    pub reports: Vec<ScriptReport>,
    pub error: Option<String>,
    pub analytics_warning: Option<&'static str>,
    #[serde(skip)]
    pub attempt: Option<AttemptMetrics>,
}

#[derive(Clone, Copy, Debug)]
pub struct AttemptMetrics {
    pub status: Option<u16>,
    pub elapsed_ms: u64,
}

pub struct HttpEngine {
    auto_client: OnceCell<reqwest::Client>,
    http1_client: OnceCell<reqwest::Client>,
    slots: Semaphore,
}

impl Default for HttpEngine {
    fn default() -> Self {
        Self {
            auto_client: OnceCell::new(),
            http1_client: OnceCell::new(),
            slots: Semaphore::new(4),
        }
    }
}

impl HttpEngine {
    pub async fn run(&self, input: HttpInput) -> HttpOutput {
        let mut output = HttpOutput {
            variables: input.variables,
            ..HttpOutput::default()
        };
        if let Err(error) = validate_variables(&output.variables) {
            output.variables.clear();
            output.error = Some(error);
            return output;
        }
        let Ok(_slot) = self.slots.try_acquire() else {
            output.error =
                Some("Four requests are already running. Try again when one finishes.".into());
            return output;
        };
        if let Err(error) = self
            .execute(
                input.request,
                input.before,
                input.after,
                input.file_data,
                input.ca_pem,
                &mut output,
            )
            .await
        {
            output.error = Some(error);
        }
        output
    }

    async fn execute(
        &self,
        request: RequestDraft,
        before: String,
        after: String,
        file_data: Option<String>,
        ca_pem: Option<String>,
        output: &mut HttpOutput,
    ) -> Result<(), String> {
        if after.len() > scripts::MAX_SCRIPT {
            return Err("Each script must be 64 KiB or smaller.".into());
        }
        let request = run_before(request, before, output).await?;
        let prepared = transport::prepare(&request, &output.variables)?;
        let client = if let Some(pem) = ca_pem {
            if prepared.url.scheme() != "https" {
                return Err("A custom CA certificate requires an HTTPS request.".into());
            }
            client_builder(prepared.http_version)
                .tls_certs_merge(certificates::parse_bundle(&pem)?)
                .build()
                .map_err(|_| "Could not load the CA certificates. Choose a valid PEM bundle.")?
        } else {
            self.client_for(prepared.http_version).await?.clone()
        };
        output.response =
            Some(transport::send(&client, prepared, file_data, &mut output.attempt).await?);
        if !after.trim().is_empty() {
            let result = scripts::run(
                Hook::After,
                after,
                &request,
                &output.variables,
                output.response.as_ref(),
            )
            .await?;
            output.apply_hook(Hook::After, result)?;
        }
        Ok(())
    }

    async fn client_for(&self, version: HttpVersion) -> Result<&reqwest::Client, String> {
        let client = match version {
            HttpVersion::Auto => &self.auto_client,
            HttpVersion::Http1 => &self.http1_client,
        };
        client
            .get_or_try_init(|| async { client_builder(version).build() })
            .await
            .map_err(|_| "Could not initialize the HTTP transport.".into())
    }

    pub async fn curl_snippet(&self, input: HttpInput) -> Result<String, String> {
        Ok(self.code_snippet(input, SnippetFormat::Curl).await?.text)
    }

    pub async fn code_snippet(
        &self,
        input: HttpInput,
        format: SnippetFormat,
    ) -> Result<Snippet, String> {
        validate_variables(&input.variables)?;
        let _slot = self
            .slots
            .try_acquire()
            .map_err(|_| "The request worker is busy. Try again when a request finishes.")?;
        let mut output = HttpOutput {
            variables: input.variables,
            ..HttpOutput::default()
        };
        let request = run_before(input.request, input.before, &mut output).await?;
        if matches!(
            request.authorization,
            Authorization::OAuth1 { .. }
                | Authorization::OAuth2 { .. }
                | Authorization::Hawk { .. }
                | Authorization::AwsSigV4 { .. }
                | Authorization::EdgeGrid { .. }
                | Authorization::AtlassianAsap { .. }
        ) {
            return Err("This authorization mode runs on Send. Code snippets are unavailable for this request.".into());
        }
        let prepared = transport::prepare(&request, &output.variables)?;
        snippets::render(&prepared, format)
    }
}

fn client_builder(version: HttpVersion) -> reqwest::ClientBuilder {
    let builder = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .retry(reqwest::retry::never())
        .connect_timeout(Duration::from_secs(10));
    match version {
        HttpVersion::Auto => builder,
        HttpVersion::Http1 => builder.http1_only(),
    }
}

async fn run_before(
    request: RequestDraft,
    before: String,
    output: &mut HttpOutput,
) -> Result<RequestDraft, String> {
    transport::check_draft_size(&request)?;
    if before.len() > scripts::MAX_SCRIPT {
        return Err("Each script must be 64 KiB or smaller.".into());
    }
    if before.trim().is_empty() {
        return Ok(request);
    }
    let result = scripts::run(Hook::Before, before, &request, &output.variables, None).await?;
    output
        .apply_hook(Hook::Before, result)?
        .ok_or_else(|| "Pre-request script returned an invalid request.".into())
}

impl HttpOutput {
    fn apply_hook(
        &mut self,
        hook: Hook,
        result: HookOutput,
    ) -> Result<Option<RequestDraft>, String> {
        self.reports.push(ScriptReport {
            stage: hook.label(),
            logs: result.logs,
            tests: result.tests,
        });
        if let Some(error) = result.error {
            return Err(format!("{}: {error}", hook.label()));
        }
        validate_variables(&result.variables)?;
        self.variables = result.variables;
        Ok(result.request)
    }
}

fn validate_variables(variables: &Variables) -> Result<(), String> {
    if variables.len() > 128
        || variables.keys().any(|name| !valid_variable_name(name))
        || serde_json::to_vec(variables).map_or(true, |data| data.len() > 64 * 1024)
    {
        return Err("Keep session variables below 128 entries and 64 KiB total.".into());
    }
    Ok(())
}

fn valid_variable_name(name: &str) -> bool {
    !name.is_empty() && name.len() <= 128 && !name.chars().any(char::is_control)
}

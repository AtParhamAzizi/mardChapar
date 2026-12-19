mod authorization;
mod certificates;
mod cookies;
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

use crate::error::{AppError, ErrorCode, Failure, Stage};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio::sync::{OnceCell, Semaphore};
use tokio_util::sync::CancellationToken;

use scripts::{Hook, HookOutput};

pub type Variables = BTreeMap<String, Value>;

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
    #[serde(default)]
    pub environment_variables: Variables,
    pub file_data: Option<String>,
    pub ca_pem: Option<String>,
    #[serde(default)]
    pub use_session_cookies: bool,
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
    pub headers_ms: u64,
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
    pub failure: Option<AppError>,
    pub queue_ms: Option<u64>,
    pub analytics_warning: Option<&'static str>,
    pub phase: RequestPhase,
    #[serde(skip)]
    pub attempt: Option<AttemptMetrics>,
}

#[derive(Clone, Copy, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum RequestPhase {
    #[default]
    Prepare,
    BeforeScript,
    Exchange,
    AfterScript,
    Complete,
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
    cookies: cookies::SessionCookies,
}

impl Default for HttpEngine {
    fn default() -> Self {
        Self {
            auto_client: OnceCell::new(),
            http1_client: OnceCell::new(),
            slots: Semaphore::new(4),
            cookies: cookies::SessionCookies::default(),
        }
    }
}

impl HttpEngine {
    pub async fn run(&self, input: HttpInput) -> HttpOutput {
        self.run_in_workspace(0, input, &CancellationToken::new())
            .await
    }

    pub(crate) fn clear_session_cookies(&self, workspace_id: i64) {
        self.cookies.clear(workspace_id);
    }

    pub(crate) async fn run_in_workspace(
        &self,
        workspace_id: i64,
        mut input: HttpInput,
        cancellation: &CancellationToken,
    ) -> HttpOutput {
        let mut output = HttpOutput {
            variables: std::mem::take(&mut input.variables),
            ..HttpOutput::default()
        };
        if let Err(error) = validate_variables(&output.variables) {
            output.variables.clear();
            output.set_failure(Failure {
                legacy: error,
                error: AppError::new(
                    ErrorCode::InvalidVariable,
                    Stage::VariableResolution,
                    "Check the session variables and their size limits.",
                ),
            });
            return output;
        }
        if let Err(error) = validate_environment(&input.environment_variables) {
            output.set_failure(Failure {
                legacy: error,
                error: AppError::new(
                    ErrorCode::InvalidVariable,
                    Stage::VariableResolution,
                    "Check the environment variables and their size limits.",
                ),
            });
            return output;
        }
        if let Err(error) = self
            .execute(input, workspace_id, &mut output, cancellation)
            .await
        {
            output.set_failure(error);
        }
        output
    }

    async fn execute(
        &self,
        input: HttpInput,
        workspace_id: i64,
        output: &mut HttpOutput,
        cancellation: &CancellationToken,
    ) -> Result<(), Failure> {
        let HttpInput {
            request,
            before,
            after,
            file_data,
            ca_pem,
            environment_variables,
            use_session_cookies,
            ..
        } = input;
        if after.len() > scripts::MAX_SCRIPT {
            return Err(Failure::local(
                ErrorCode::RequestTooLarge,
                Stage::Validation,
                "Each script must be 64 KiB or smaller.",
            ));
        }
        if !before.trim().is_empty() {
            output.phase = RequestPhase::BeforeScript;
        }
        let request = run_before(
            request,
            before,
            &environment_variables,
            output,
            cancellation,
        )
        .await?;
        if cancellation.is_cancelled() {
            return Err(AppError::cancelled(Stage::PreRequestScript).into());
        }
        output.phase = RequestPhase::Prepare;
        let effective = effective_variables(&environment_variables, &output.variables);
        let prepared = transport::prepare(&request, &effective)?;
        let client = if let Some(pem) = ca_pem {
            if prepared.url.scheme() != "https" {
                return Err(Failure::local(
                    ErrorCode::RequestValidationFailed,
                    Stage::Validation,
                    "A custom CA certificate requires an HTTPS request.",
                ));
            }
            client_builder(prepared.http_version)
                .tls_certs_merge(certificates::parse_bundle(&pem).map_err(|legacy| Failure {
                    legacy,
                    error: AppError::new(
                        ErrorCode::TlsCertificateError,
                        Stage::Validation,
                        "Choose a valid PEM CA certificate bundle.",
                    ),
                })?)
                .build()
                .map_err(|_| {
                    Failure::local(
                        ErrorCode::TlsCertificateError,
                        Stage::Validation,
                        "Could not load the CA certificates. Choose a valid PEM bundle.",
                    )
                })?
        } else {
            self.client_for(prepared.http_version)
                .await
                .map_err(|_| {
                    Failure::local(
                        ErrorCode::UnknownError,
                        Stage::Transport,
                        "Could not initialize the HTTP transport.",
                    )
                })?
                .clone()
        };
        output.phase = RequestPhase::Exchange;
        output.response = Some(tokio::select! {
            biased;
            () = cancellation.cancelled() => return Err(AppError::cancelled(Stage::Transport).into()),
            result = transport::send(
            &client,
            prepared,
            file_data,
            use_session_cookies.then_some((&self.cookies, workspace_id)),
            &mut output.attempt,
            ) => result?,
        });
        if cancellation.is_cancelled() {
            return Err(AppError::cancelled(Stage::Transport).into());
        }
        if !after.trim().is_empty() {
            output.phase = RequestPhase::AfterScript;
            let result = scripts::run(
                Hook::After,
                after,
                &request,
                &output.variables,
                &environment_variables,
                output.response.as_ref(),
                cancellation,
            )
            .await?;
            output.apply_hook(Hook::After, result)?;
        }
        output.phase = RequestPhase::Complete;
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
        validate_environment(&input.environment_variables)?;
        let _slot = self
            .slots
            .try_acquire()
            .map_err(|_| "The request worker is busy. Try again when a request finishes.")?;
        let mut output = HttpOutput {
            variables: input.variables,
            ..HttpOutput::default()
        };
        let request = run_before(
            input.request,
            input.before,
            &input.environment_variables,
            &mut output,
            &CancellationToken::new(),
        )
        .await
        .map_err(|failure| failure.legacy)?;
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
        let effective = effective_variables(&input.environment_variables, &output.variables);
        let prepared =
            transport::prepare(&request, &effective).map_err(|failure| failure.legacy)?;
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
    environment: &Variables,
    output: &mut HttpOutput,
    cancellation: &CancellationToken,
) -> Result<RequestDraft, Failure> {
    transport::check_draft_size(&request).map_err(|legacy| Failure {
        legacy,
        error: AppError::new(
            ErrorCode::RequestTooLarge,
            Stage::Validation,
            "The request exceeds a field or body size limit.",
        ),
    })?;
    if before.len() > scripts::MAX_SCRIPT {
        return Err(Failure::local(
            ErrorCode::RequestTooLarge,
            Stage::Validation,
            "Each script must be 64 KiB or smaller.",
        ));
    }
    if before.trim().is_empty() {
        return Ok(request);
    }
    let result = scripts::run(
        Hook::Before,
        before,
        &request,
        &output.variables,
        environment,
        None,
        cancellation,
    )
    .await?;
    output
        .apply_hook(Hook::Before, result)?
        .ok_or_else(|| Hook::Before.failure("Pre-request script returned an invalid request."))
}

impl HttpOutput {
    pub(crate) fn from_error(error: AppError) -> Self {
        let mut output = Self::default();
        output.set_failure(error.into());
        output
    }

    fn set_failure(&mut self, failure: Failure) {
        self.error = Some(failure.legacy);
        self.failure = Some(failure.error);
    }
    fn apply_hook(
        &mut self,
        hook: Hook,
        result: HookOutput,
    ) -> Result<Option<RequestDraft>, Failure> {
        self.reports.push(ScriptReport {
            stage: hook.label(),
            logs: result.logs,
            tests: result.tests,
        });
        if let Some(error) = result.error {
            return Err(hook.runtime_failure(error));
        }
        validate_variables(&result.variables)
            .map_err(|_| hook.failure("The script produced invalid session variables."))?;
        self.variables = result.variables;
        Ok(result.request)
    }
}

pub(crate) fn validate_variables(variables: &Variables) -> Result<(), String> {
    if variables.len() > 128
        || variables.keys().any(|name| !valid_variable_name(name))
        || serde_json::to_vec(variables).map_or(true, |data| data.len() > 64 * 1024)
    {
        return Err("Keep session variables below 128 entries and 64 KiB total.".into());
    }
    Ok(())
}

fn validate_environment(variables: &Variables) -> Result<(), String> {
    validate_variables(variables)
        .map_err(|_| "Keep environment variables below 128 entries and 64 KiB total.".into())
}

fn effective_variables(environment: &Variables, session: &Variables) -> Variables {
    let mut effective = environment.clone();
    effective.extend(
        session
            .iter()
            .map(|(name, value)| (name.clone(), value.clone())),
    );
    let now = time::OffsetDateTime::now_utc();
    effective
        .entry("$guid".into())
        .or_insert_with(|| Value::String(uuid::Uuid::new_v4().to_string()));
    effective
        .entry("$timestamp".into())
        .or_insert_with(|| Value::from(now.unix_timestamp()));
    effective.entry("$isoTimestamp".into()).or_insert_with(|| {
        Value::String(format!(
            "{}T{:02}:{:02}:{:02}Z",
            now.date(),
            now.hour(),
            now.minute(),
            now.second()
        ))
    });
    effective
}

fn valid_variable_name(name: &str) -> bool {
    !name.is_empty() && name.len() <= 128 && !name.chars().any(char::is_control)
}

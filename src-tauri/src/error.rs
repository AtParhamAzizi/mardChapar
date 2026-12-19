use serde::Serialize;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum ErrorCode {
    DnsResolutionFailed,
    ConnectionRefused,
    ConnectionReset,
    ConnectionTimeout,
    RequestTimeout,
    NetworkUnreachable,
    TlsCertificateError,
    TlsHandshakeFailed,
    ProxyError,
    InvalidUrl,
    InvalidMethod,
    InvalidHeader,
    InvalidBody,
    InvalidJson,
    RequestValidationFailed,
    RequestTooLarge,
    UnresolvedVariable,
    InvalidVariable,
    VariableResolutionFailed,
    RequestCancelled,
    RequestQueueFull,
    ExecutionConflict,
    ConcurrencyLimitError,
    PreRequestScriptFailed,
    PostResponseScriptFailed,
    ScriptTimeout,
    ScriptMemoryLimit,
    ScriptSyntaxError,
    ResponseTooLarge,
    ResponseReadFailed,
    ResponseDecodingFailed,
    DatabaseUnavailable,
    DatabaseMigrationFailed,
    DatabaseWriteFailed,
    DatabaseReadFailed,
    DatabaseIntegrityError,
    UnknownError,
}

#[derive(Clone, Copy, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Category {
    Network,
    Request,
    Variables,
    Execution,
    Scripting,
    Response,
    Storage,
    General,
}

#[derive(Clone, Copy, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Stage {
    Validation,
    VariableResolution,
    PreRequestScript,
    Queue,
    Dns,
    Connection,
    Tls,
    Transport,
    ReadingResponse,
    PostResponseScript,
    Storage,
}

#[derive(Clone, Debug, Serialize, thiserror::Error)]
#[error("{message}")]
#[serde(rename_all = "camelCase")]
pub struct AppError {
    pub code: ErrorCode,
    pub category: Category,
    pub message: &'static str,
    pub stage: Stage,
    pub retryable: bool,
}

impl AppError {
    pub(crate) const fn new(code: ErrorCode, stage: Stage, message: &'static str) -> Self {
        use ErrorCode::*;
        let category = match code {
            DnsResolutionFailed | ConnectionRefused | ConnectionReset | ConnectionTimeout
            | RequestTimeout | NetworkUnreachable | TlsCertificateError | TlsHandshakeFailed
            | ProxyError => Category::Network,
            InvalidUrl
            | InvalidMethod
            | InvalidHeader
            | InvalidBody
            | InvalidJson
            | RequestValidationFailed
            | RequestTooLarge => Category::Request,
            UnresolvedVariable | InvalidVariable | VariableResolutionFailed => Category::Variables,
            RequestCancelled | RequestQueueFull | ExecutionConflict | ConcurrencyLimitError => {
                Category::Execution
            }
            PreRequestScriptFailed
            | PostResponseScriptFailed
            | ScriptTimeout
            | ScriptMemoryLimit
            | ScriptSyntaxError => Category::Scripting,
            ResponseTooLarge | ResponseReadFailed | ResponseDecodingFailed => Category::Response,
            DatabaseUnavailable
            | DatabaseMigrationFailed
            | DatabaseWriteFailed
            | DatabaseReadFailed
            | DatabaseIntegrityError => Category::Storage,
            UnknownError => Category::General,
        };
        Self {
            code,
            category,
            message,
            stage,
            retryable: matches!(
                code,
                ConnectionRefused
                    | ConnectionReset
                    | ConnectionTimeout
                    | RequestTimeout
                    | NetworkUnreachable
                    | RequestQueueFull
                    | ResponseReadFailed
            ),
        }
    }

    pub(crate) const fn cancelled(stage: Stage) -> Self {
        Self::new(
            ErrorCode::RequestCancelled,
            stage,
            "The request was cancelled before completion.",
        )
    }
}

#[derive(Debug)]
pub(crate) struct Failure {
    pub error: AppError,
    pub(crate) legacy: String,
}

impl Failure {
    pub(crate) fn local(code: ErrorCode, stage: Stage, message: &'static str) -> Self {
        AppError::new(code, stage, message).into()
    }
}

impl From<AppError> for Failure {
    fn from(error: AppError) -> Self {
        Self {
            legacy: error.message.into(),
            error,
        }
    }
}

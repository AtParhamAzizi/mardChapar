use std::time::{Duration, Instant};

use rquickjs::{Context, Function, Runtime};
use serde::{Deserialize, Serialize};
use tokio_util::sync::CancellationToken;

use super::{RequestDraft, ResponsePreview, TestResult, Variables};
use crate::error::{AppError, ErrorCode, Failure, Stage};

pub(super) const MAX_SCRIPT: usize = 64 * 1024;
const EXECUTION_TIME: Duration = Duration::from_millis(250);
const SCRIPT_HEAP: usize = 16 * 1024 * 1024;

#[derive(Clone, Copy)]
pub(super) enum Hook {
    Before,
    After,
}

impl Hook {
    pub(super) fn label(self) -> &'static str {
        match self {
            Self::Before => "Pre-request",
            Self::After => "Post-response",
        }
    }

    fn stage(self) -> Stage {
        match self {
            Self::Before => Stage::PreRequestScript,
            Self::After => Stage::PostResponseScript,
        }
    }

    pub(super) fn failure(self, message: &'static str) -> Failure {
        let code = match self {
            Self::Before => ErrorCode::PreRequestScriptFailed,
            Self::After => ErrorCode::PostResponseScriptFailed,
        };
        Failure {
            legacy: format!("{}: {message}", self.label()),
            error: AppError::new(code, self.stage(), message),
        }
    }

    pub(super) fn runtime_failure(self, error: HookError) -> Failure {
        match error {
            HookError::Syntax => Failure::local(
                ErrorCode::ScriptSyntaxError,
                self.stage(),
                "The script has a JavaScript syntax error.",
            ),
            HookError::Execution => {
                self.failure("The script threw an exception. Check the script and its inputs.")
            }
        }
    }
}

#[derive(Serialize)]
struct HookInput<'a> {
    request: &'a RequestDraft,
    variables: &'a Variables,
    environment: &'a Variables,
    response: Option<&'a ResponsePreview>,
}

#[derive(Deserialize)]
pub(super) struct HookOutput {
    pub request: Option<RequestDraft>,
    pub variables: Variables,
    pub logs: Vec<String>,
    pub tests: Vec<TestResult>,
    pub error: Option<HookError>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) enum HookError {
    Syntax,
    Execution,
}

pub(super) async fn run(
    hook: Hook,
    source: String,
    request: &RequestDraft,
    variables: &Variables,
    environment: &Variables,
    response: Option<&ResponsePreview>,
    cancellation: &CancellationToken,
) -> Result<HookOutput, Failure> {
    if cancellation.is_cancelled() {
        return Err(AppError::cancelled(hook.stage()).into());
    }
    let data = serde_json::to_string(&HookInput {
        request,
        variables,
        environment,
        response,
    })
    .map_err(|_| hook.failure("Could not encode script input."))?;
    let worker_token = cancellation.clone();
    tokio::task::spawn_blocking(move || execute(hook, source, data, worker_token))
        .await
        .map_err(|_| hook.failure("The script worker stopped unexpectedly."))?
}

fn execute(
    hook: Hook,
    source: String,
    data: String,
    cancellation: CancellationToken,
) -> Result<HookOutput, Failure> {
    if cancellation.is_cancelled() {
        return Err(AppError::cancelled(hook.stage()).into());
    }
    let runtime =
        Runtime::new().map_err(|_| hook.failure("Could not start the JavaScript runtime."))?;
    runtime.set_memory_limit(SCRIPT_HEAP);
    runtime.set_max_stack_size(256 * 1024);
    let context = Context::full(&runtime)
        .map_err(|_| hook.failure("Could not create a JavaScript context."))?;
    let deadline = Instant::now() + EXECUTION_TIME;
    let worker_token = cancellation.clone();
    runtime.set_interrupt_handler(Some(Box::new(move || {
        worker_token.is_cancelled() || Instant::now() >= deadline
    })));

    let result = context.with(|context| {
        let execute: Function = context
            .eval(include_str!("script_api.js"))
            .map_err(|_| hook.failure("Could not initialize the script API."))?;
        let json: String = execute.call((data, source)).map_err(|error| match error {
            rquickjs::Error::Allocation => Failure::local(
                ErrorCode::ScriptMemoryLimit,
                hook.stage(),
                "The script could not allocate memory within its limit.",
            ),
            _ => hook.failure("Could not execute the script. Check its inputs and resource use."),
        })?;
        serde_json::from_str::<HookOutput>(&json).map_err(|_| {
            hook.failure(
                "The script produced invalid data. Check mc.request fields and variable values.",
            )
        })
    });
    if cancellation.is_cancelled() {
        return Err(AppError::cancelled(hook.stage()).into());
    }
    if Instant::now() >= deadline {
        return Err(Failure::local(
            ErrorCode::ScriptTimeout,
            hook.stage(),
            "Script exceeded the 250 ms execution limit.",
        ));
    }
    result
}

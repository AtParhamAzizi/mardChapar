use std::time::{Duration, Instant};

use rquickjs::{CatchResultExt, Context, Function, Runtime};
use serde::{Deserialize, Serialize};

use super::{RequestDraft, ResponsePreview, TestResult, Variables};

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
    pub error: Option<String>,
}

pub(super) async fn run(
    hook: Hook,
    source: String,
    request: &RequestDraft,
    variables: &Variables,
    environment: &Variables,
    response: Option<&ResponsePreview>,
) -> Result<HookOutput, String> {
    let data = serde_json::to_string(&HookInput {
        request,
        variables,
        environment,
        response,
    })
    .map_err(|_| format!("{}: could not encode script input.", hook.label()))?;
    tokio::task::spawn_blocking(move || execute(source, data))
        .await
        .map_err(|_| format!("{}: script worker stopped unexpectedly.", hook.label()))?
        .map_err(|error| format!("{}: {error}", hook.label()))
}

fn execute(source: String, data: String) -> Result<HookOutput, String> {
    let runtime = Runtime::new().map_err(|_| "Could not start the JavaScript runtime.")?;
    runtime.set_memory_limit(SCRIPT_HEAP);
    runtime.set_max_stack_size(256 * 1024);
    let context = Context::full(&runtime).map_err(|_| "Could not create a JavaScript context.")?;
    let deadline = Instant::now() + EXECUTION_TIME;
    runtime.set_interrupt_handler(Some(Box::new(move || Instant::now() >= deadline)));

    let result = context.with(|context| {
        let execute: Function = context
            .eval(include_str!("script_api.js"))
            .catch(&context)
            .map_err(|error| bounded_error(&error.to_string()))?;
        let json: String = execute
            .call((data, source))
            .catch(&context)
            .map_err(|error| bounded_error(&error.to_string()))?;
        serde_json::from_str::<HookOutput>(&json).map_err(|_| {
            "The script produced invalid data. Check mc.request fields and variable values.".into()
        })
    });
    if Instant::now() >= deadline {
        return Err("Script exceeded the 250 ms execution limit.".into());
    }
    result
}

fn bounded_error(message: &str) -> String {
    message.chars().take(512).collect()
}

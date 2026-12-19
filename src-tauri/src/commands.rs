use std::{path::PathBuf, sync::Arc};

use serde::{Deserialize, Serialize};
use tauri::{State, ipc::Channel};
use tokio::sync::{OnceCell, Semaphore};
use uuid::Uuid;

use crate::error::{AppError, ErrorCode, Stage};
use crate::executions::{ExecutionManager, ExecutionState, parse_id};
use crate::http::{HttpEngine, HttpInput, HttpOutput, Snippet, SnippetFormat, Variables};
use crate::local_api::{Endpoint, LocalApi};
use crate::storage::{
    AnalyticsDashboard, AnalyticsRange, Collection, CollectionChange, ExampleChange,
    ResponseExample, SaveRequest, SavedRequest, Store, StoreError, WorkspaceChange, WorkspaceState,
};

pub struct DesktopState {
    path: PathBuf,
    store: OnceCell<Arc<Store>>,
    http: HttpEngine,
    executions: ExecutionManager,
    network_settings: Semaphore,
    local_api: LocalApi,
}

impl DesktopState {
    pub fn new(path: PathBuf) -> Self {
        Self {
            path,
            store: OnceCell::new(),
            http: HttpEngine::default(),
            executions: ExecutionManager::default(),
            network_settings: Semaphore::new(1),
            local_api: LocalApi::default(),
        }
    }

    async fn store(&self) -> Result<&Arc<Store>, CommandError> {
        self.store
            .get_or_try_init(|| async {
                let store = Store::open(&self.path).await?;
                self.executions
                    .set_limit(store.snapshot().await?.max_concurrent_requests);
                Ok::<_, StoreError>(Arc::new(store))
            })
            .await
            .map_err(Into::into)
    }

    pub(crate) fn shutdown_requests(&self) {
        self.executions.shutdown();
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopSnapshot {
    #[serde(flatten)]
    state: WorkspaceState,
    database_path: String,
}

impl DesktopSnapshot {
    fn new(state: WorkspaceState, desktop: &DesktopState) -> Self {
        Self {
            state,
            database_path: desktop.path.to_string_lossy().into_owned(),
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommandError {
    code: &'static str,
    message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    failure: Option<AppError>,
}

impl From<StoreError> for CommandError {
    fn from(error: StoreError) -> Self {
        let code = match &error {
            StoreError::InvalidName => "invalidName",
            StoreError::InvalidConcurrency => "invalidConcurrency",
            StoreError::InvalidVariables => "invalidVariables",
            StoreError::DuplicateName => "duplicateName",
            StoreError::MissingWorkspace => "missingWorkspace",
            StoreError::LastWorkspace => "lastWorkspace",
            StoreError::InvalidLibraryName => "invalidLibraryName",
            StoreError::DuplicateCollection => "duplicateCollection",
            StoreError::MissingCollection => "missingCollection",
            StoreError::MissingRequest => "missingRequest",
            StoreError::InvalidRequest(_) => "invalidRequest",
            StoreError::Database(_)
            | StoreError::Migration(_)
            | StoreError::Directory(_)
            | StoreError::RequestData(_) => {
                let category = match &error {
                    StoreError::Database(_) => "sqlite",
                    StoreError::Migration(_) => "migration",
                    StoreError::RequestData(_) => "request format",
                    _ => "directory",
                };
                tracing::error!(category, "local workspace storage failed");
                "storageUnavailable"
            }
        };
        Self {
            code,
            message: error.to_string(),
            failure: match error {
                StoreError::InvalidConcurrency => Some(AppError::new(
                    ErrorCode::ConcurrencyLimitError,
                    Stage::Validation,
                    "Maximum concurrent requests must be between 1 and 100.",
                )),
                StoreError::Migration(_) => Some(AppError::new(
                    ErrorCode::DatabaseMigrationFailed,
                    Stage::Storage,
                    "Could not update the database schema. Your existing data was kept.",
                )),
                StoreError::RequestData(_) => Some(AppError::new(
                    ErrorCode::DatabaseIntegrityError,
                    Stage::Storage,
                    "Could not decode stored request data.",
                )),
                StoreError::Database(_) | StoreError::Directory(_) => Some(AppError::new(
                    ErrorCode::DatabaseUnavailable,
                    Stage::Storage,
                    "Could not access the local workspace database.",
                )),
                _ => None,
            },
        }
    }
}

impl CommandError {
    fn read(error: StoreError) -> Self {
        Self::storage_operation(
            error,
            ErrorCode::DatabaseReadFailed,
            "Could not read local workspace data.",
        )
    }

    fn write(error: StoreError) -> Self {
        Self::storage_operation(
            error,
            ErrorCode::DatabaseWriteFailed,
            "Could not save the local workspace changes.",
        )
    }

    fn storage_operation(error: StoreError, code: ErrorCode, message: &'static str) -> Self {
        let failed_operation = matches!(&error, StoreError::Database(source)
            if !matches!(source, sqlx::Error::PoolClosed | sqlx::Error::PoolTimedOut | sqlx::Error::Io(_)));
        let mut result = Self::from(error);
        if failed_operation {
            result.message = message.into();
            result.failure = Some(AppError::new(code, Stage::Storage, message));
        }
        result
    }
}

#[cfg(test)]
mod error_tests {
    use super::*;

    #[test]
    fn storage_errors_keep_legacy_codes_and_exclude_sources() {
        for (error, expected) in [
            (
                CommandError::read(StoreError::Database(sqlx::Error::Protocol(
                    "private-row".into(),
                ))),
                "DATABASE_READ_FAILED",
            ),
            (
                CommandError::write(StoreError::Database(sqlx::Error::Protocol(
                    "private-binding".into(),
                ))),
                "DATABASE_WRITE_FAILED",
            ),
            (
                CommandError::from(StoreError::Directory(std::io::Error::other("private-path"))),
                "DATABASE_UNAVAILABLE",
            ),
        ] {
            let payload = serde_json::to_value(error).unwrap();
            assert_eq!(payload["code"], "storageUnavailable");
            assert_eq!(payload["failure"]["code"], expected);
            assert_eq!(payload["failure"]["stage"], "storage");
            assert!(!payload.to_string().contains("private-"));
        }
    }
}

#[tauri::command]
pub async fn workspace_state(
    desktop: State<'_, DesktopState>,
) -> Result<DesktopSnapshot, CommandError> {
    let state = desktop
        .store()
        .await?
        .snapshot()
        .await
        .map_err(CommandError::read)?;
    Ok(DesktopSnapshot::new(state, &desktop))
}

#[tauri::command]
pub async fn mutate_workspace(
    desktop: State<'_, DesktopState>,
    change: WorkspaceChange,
) -> Result<DesktopSnapshot, CommandError> {
    let deleted = match &change {
        WorkspaceChange::Delete { id } => Some(*id),
        _ => None,
    };
    let store = desktop.store().await?;
    let limit_changed = matches!(change, WorkspaceChange::SetConcurrency { .. });
    let _preference_write = if limit_changed {
        desktop.network_settings.acquire().await.ok()
    } else {
        None
    };
    let state = store.mutate(change).await.map_err(CommandError::write)?;
    if limit_changed {
        desktop.executions.set_limit(state.max_concurrent_requests);
    }
    if let Some(id) = deleted {
        desktop.executions.cancel_workspace(id);
        desktop.http.clear_session_cookies(id);
    }
    Ok(DesktopSnapshot::new(state, &desktop))
}

#[tauri::command]
pub async fn send_http(
    desktop: State<'_, DesktopState>,
    workspace_id: i64,
    input: HttpInput,
) -> Result<HttpOutput, CommandError> {
    execute_http(&desktop, workspace_id, 0, Uuid::new_v4(), input, |_| {}).await
}

#[tauri::command]
pub async fn workspace_variables(
    desktop: State<'_, DesktopState>,
    workspace_id: i64,
) -> Result<Variables, CommandError> {
    desktop
        .store()
        .await?
        .workspace_variables(workspace_id)
        .await
        .map_err(CommandError::read)
}

#[tauri::command]
pub async fn save_workspace_variables(
    desktop: State<'_, DesktopState>,
    workspace_id: i64,
    variables: Variables,
) -> Result<(), CommandError> {
    desktop
        .store()
        .await?
        .save_workspace_variables(workspace_id, &variables)
        .await
        .map_err(CommandError::write)
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExecutionUpdate {
    execution_id: String,
    workspace_id: i64,
    tab_id: u32,
    state: ExecutionState,
}

#[tauri::command]
pub async fn send_http_execution(
    desktop: State<'_, DesktopState>,
    workspace_id: i64,
    tab_id: u32,
    execution_id: String,
    input: HttpInput,
    updates: Channel<ExecutionUpdate>,
) -> Result<HttpOutput, CommandError> {
    let id = match parse_id(&execution_id) {
        Ok(id) => id,
        Err(error) => return Ok(HttpOutput::from_error(error)),
    };
    let result = execute_http(&desktop, workspace_id, tab_id, id, input, |state| {
        let _ = updates.send(ExecutionUpdate {
            execution_id: execution_id.clone(),
            workspace_id,
            tab_id,
            state,
        });
    })
    .await;
    match result {
        Err(CommandError {
            failure: Some(failure),
            ..
        }) => Ok(HttpOutput::from_error(failure)),
        result => result,
    }
}

#[tauri::command]
pub fn cancel_http(
    desktop: State<'_, DesktopState>,
    workspace_id: i64,
    tab_id: u32,
    execution_id: String,
) -> Result<bool, AppError> {
    Ok(desktop
        .executions
        .cancel(parse_id(&execution_id)?, (workspace_id, tab_id)))
}

async fn execute_http(
    desktop: &DesktopState,
    workspace_id: i64,
    tab_id: u32,
    id: Uuid,
    input: HttpInput,
    update: impl Fn(ExecutionState),
) -> Result<HttpOutput, CommandError> {
    let store = desktop.store().await?;
    let mut execution = match desktop.executions.register(id, (workspace_id, tab_id)) {
        Ok(execution) => execution,
        Err(error) => return Ok(HttpOutput::from_error(error)),
    };
    let initial = execution.state();
    update(initial);
    let queue_ms = match execution.admit().await {
        Ok(queue_ms) => queue_ms,
        Err(error) => return Ok(HttpOutput::from_error(error)),
    };
    if initial == ExecutionState::Queued {
        update(ExecutionState::Running);
    }
    let exists = tokio::select! {
        biased;
        () = execution.token.cancelled() => return Ok(HttpOutput::from_error(AppError::cancelled(Stage::Validation))),
        exists = store.workspace_exists(workspace_id) => exists.map_err(CommandError::read)?,
    };
    if !exists {
        return Err(StoreError::MissingWorkspace.into());
    }
    let mut output = desktop
        .http
        .run_in_workspace(workspace_id, input, &execution.token)
        .await;
    if execution.finish() {
        let stage = output
            .failure
            .as_ref()
            .map_or(Stage::Transport, |failure| failure.stage);
        return Ok(HttpOutput::from_error(AppError::cancelled(stage)));
    }
    output.queue_ms = Some(queue_ms);
    if let Some(attempt) = output.attempt
        && store.record_attempt(workspace_id, attempt).await.is_err()
    {
        tracing::warn!("local request analytics write failed");
        output.analytics_warning = Some("Could not update local request analytics.");
    }
    Ok(output)
}

#[tauri::command]
pub fn clear_session_cookies(desktop: State<'_, DesktopState>, workspace_id: i64) {
    desktop.http.clear_session_cookies(workspace_id);
}

#[tauri::command]
pub async fn curl_snippet(
    desktop: State<'_, DesktopState>,
    input: HttpInput,
) -> Result<String, String> {
    desktop.http.curl_snippet(input).await
}

#[tauri::command]
pub async fn code_snippet(
    desktop: State<'_, DesktopState>,
    input: HttpInput,
    format: SnippetFormat,
) -> Result<Snippet, String> {
    desktop.http.code_snippet(input, format).await
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum AnalyticsAction {
    Read,
    SetRecording { enabled: bool },
    Clear,
}

#[tauri::command]
pub async fn workspace_analytics(
    desktop: State<'_, DesktopState>,
    workspace_id: i64,
    action: AnalyticsAction,
    range: AnalyticsRange,
) -> Result<AnalyticsDashboard, CommandError> {
    let store = desktop.store().await?;
    match action {
        AnalyticsAction::Read => {}
        AnalyticsAction::SetRecording { enabled } => store
            .set_analytics_recording(workspace_id, enabled)
            .await
            .map_err(CommandError::write)?,
        AnalyticsAction::Clear => store
            .clear_analytics(workspace_id)
            .await
            .map_err(CommandError::write)?,
    }
    store
        .analytics_dashboard(workspace_id, range)
        .await
        .map_err(CommandError::read)
}

#[tauri::command]
pub async fn list_collections(
    desktop: State<'_, DesktopState>,
    workspace_id: i64,
) -> Result<Vec<Collection>, CommandError> {
    desktop
        .store()
        .await?
        .list_collections(workspace_id)
        .await
        .map_err(CommandError::read)
}

#[tauri::command]
pub async fn mutate_collection(
    desktop: State<'_, DesktopState>,
    workspace_id: i64,
    change: CollectionChange,
) -> Result<(), CommandError> {
    desktop
        .store()
        .await?
        .mutate_collection(workspace_id, change)
        .await
        .map_err(CommandError::write)
}

#[tauri::command]
pub async fn collection_description(
    desktop: State<'_, DesktopState>,
    workspace_id: i64,
    id: i64,
) -> Result<String, CommandError> {
    desktop
        .store()
        .await?
        .collection_description(workspace_id, id)
        .await
        .map_err(CommandError::read)
}

#[tauri::command]
pub async fn export_collection(
    desktop: State<'_, DesktopState>,
    workspace_id: i64,
    id: i64,
) -> Result<String, CommandError> {
    desktop
        .store()
        .await?
        .export_collection(workspace_id, id)
        .await
        .map_err(CommandError::read)
}

#[tauri::command]
pub async fn load_request(
    desktop: State<'_, DesktopState>,
    workspace_id: i64,
    id: i64,
) -> Result<SavedRequest, CommandError> {
    desktop
        .store()
        .await?
        .load_request(workspace_id, id)
        .await
        .map_err(CommandError::read)
}

#[tauri::command]
pub async fn save_request(
    desktop: State<'_, DesktopState>,
    workspace_id: i64,
    input: SaveRequest,
) -> Result<SavedRequest, CommandError> {
    desktop
        .store()
        .await?
        .save_request(workspace_id, input)
        .await
        .map_err(CommandError::write)
}

#[tauri::command]
pub async fn list_examples(
    desktop: State<'_, DesktopState>,
    workspace_id: i64,
    request_id: i64,
) -> Result<Vec<ResponseExample>, CommandError> {
    desktop
        .store()
        .await?
        .list_examples(workspace_id, request_id)
        .await
        .map_err(CommandError::read)
}

#[tauri::command]
pub async fn mutate_example(
    desktop: State<'_, DesktopState>,
    workspace_id: i64,
    request_id: i64,
    change: ExampleChange,
) -> Result<Vec<ResponseExample>, CommandError> {
    let store = desktop.store().await?;
    store
        .mutate_example(workspace_id, request_id, change)
        .await
        .map_err(CommandError::write)?;
    store
        .list_examples(workspace_id, request_id)
        .await
        .map_err(CommandError::read)
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum LocalApiAction {
    Status,
    Start,
    Stop,
}

#[tauri::command]
pub async fn local_api(
    desktop: State<'_, DesktopState>,
    action: LocalApiAction,
) -> Result<LocalApiStatus, CommandError> {
    let endpoint = match action {
        LocalApiAction::Status => desktop.local_api.status().await,
        LocalApiAction::Start => {
            let store = Arc::clone(desktop.store().await?);
            let endpoint = desktop
                .local_api
                .start(store)
                .await
                .map_err(|error| CommandError {
                    failure: None,
                    code: "localApiUnavailable",
                    message: format!("Could not start the local API: {error}."),
                })?;
            Some(endpoint)
        }
        LocalApiAction::Stop => {
            desktop.local_api.stop().await;
            None
        }
    };
    Ok(LocalApiStatus { endpoint })
}

#[derive(Serialize)]
pub struct LocalApiStatus {
    endpoint: Option<Endpoint>,
}

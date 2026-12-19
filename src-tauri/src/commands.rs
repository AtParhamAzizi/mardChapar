use std::{path::PathBuf, sync::Arc};

use serde::{Deserialize, Serialize};
use tauri::State;
use tokio::sync::OnceCell;

use crate::http::{HttpEngine, HttpInput, HttpOutput, Snippet, SnippetFormat};
use crate::local_api::{Endpoint, LocalApi};
use crate::storage::{
    AnalyticsDashboard, AnalyticsRange, Collection, CollectionChange, ExampleChange,
    ResponseExample, SaveRequest, SavedRequest, Store, StoreError, WorkspaceChange, WorkspaceState,
};

pub struct DesktopState {
    path: PathBuf,
    store: OnceCell<Arc<Store>>,
    http: HttpEngine,
    local_api: LocalApi,
}

impl DesktopState {
    pub fn new(path: PathBuf) -> Self {
        Self {
            path,
            store: OnceCell::new(),
            http: HttpEngine::default(),
            local_api: LocalApi::default(),
        }
    }

    async fn store(&self) -> Result<&Arc<Store>, CommandError> {
        self.store
            .get_or_try_init(|| async { Store::open(&self.path).await.map(Arc::new) })
            .await
            .map_err(Into::into)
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
}

impl From<StoreError> for CommandError {
    fn from(error: StoreError) -> Self {
        let code = match &error {
            StoreError::InvalidName => "invalidName",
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
        }
    }
}

#[tauri::command]
pub async fn workspace_state(
    desktop: State<'_, DesktopState>,
) -> Result<DesktopSnapshot, CommandError> {
    let state = desktop.store().await?.snapshot().await?;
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
    let state = desktop.store().await?.mutate(change).await?;
    if let Some(id) = deleted {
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
    let mut output = desktop.http.run_in_workspace(workspace_id, input).await;
    if let Some(attempt) = output.attempt {
        let recorded = match desktop.store().await {
            Ok(store) => store.record_attempt(workspace_id, attempt).await.is_ok(),
            Err(_) => false,
        };
        if !recorded {
            tracing::warn!("local request analytics write failed");
            output.analytics_warning = Some("Could not update local request analytics.");
        }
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
        AnalyticsAction::SetRecording { enabled } => {
            store.set_analytics_recording(workspace_id, enabled).await?
        }
        AnalyticsAction::Clear => store.clear_analytics(workspace_id).await?,
    }
    Ok(store.analytics_dashboard(workspace_id, range).await?)
}

#[tauri::command]
pub async fn list_collections(
    desktop: State<'_, DesktopState>,
    workspace_id: i64,
) -> Result<Vec<Collection>, CommandError> {
    Ok(desktop
        .store()
        .await?
        .list_collections(workspace_id)
        .await?)
}

#[tauri::command]
pub async fn mutate_collection(
    desktop: State<'_, DesktopState>,
    workspace_id: i64,
    change: CollectionChange,
) -> Result<(), CommandError> {
    Ok(desktop
        .store()
        .await?
        .mutate_collection(workspace_id, change)
        .await?)
}

#[tauri::command]
pub async fn collection_description(
    desktop: State<'_, DesktopState>,
    workspace_id: i64,
    id: i64,
) -> Result<String, CommandError> {
    Ok(desktop
        .store()
        .await?
        .collection_description(workspace_id, id)
        .await?)
}

#[tauri::command]
pub async fn export_collection(
    desktop: State<'_, DesktopState>,
    workspace_id: i64,
    id: i64,
) -> Result<String, CommandError> {
    Ok(desktop
        .store()
        .await?
        .export_collection(workspace_id, id)
        .await?)
}

#[tauri::command]
pub async fn load_request(
    desktop: State<'_, DesktopState>,
    workspace_id: i64,
    id: i64,
) -> Result<SavedRequest, CommandError> {
    Ok(desktop
        .store()
        .await?
        .load_request(workspace_id, id)
        .await?)
}

#[tauri::command]
pub async fn save_request(
    desktop: State<'_, DesktopState>,
    workspace_id: i64,
    input: SaveRequest,
) -> Result<SavedRequest, CommandError> {
    Ok(desktop
        .store()
        .await?
        .save_request(workspace_id, input)
        .await?)
}

#[tauri::command]
pub async fn list_examples(
    desktop: State<'_, DesktopState>,
    workspace_id: i64,
    request_id: i64,
) -> Result<Vec<ResponseExample>, CommandError> {
    Ok(desktop
        .store()
        .await?
        .list_examples(workspace_id, request_id)
        .await?)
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
        .await?;
    Ok(store.list_examples(workspace_id, request_id).await?)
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

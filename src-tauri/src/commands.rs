use std::path::PathBuf;

use serde::Serialize;
use tauri::State;
use tokio::sync::OnceCell;

use crate::http::{HttpEngine, HttpInput, HttpOutput};
use crate::storage::{
    Collection, SaveRequest, SavedRequest, Store, StoreError, WorkspaceChange, WorkspaceState,
};

pub struct DesktopState {
    path: PathBuf,
    store: OnceCell<Store>,
    http: HttpEngine,
}

impl DesktopState {
    pub fn new(path: PathBuf) -> Self {
        Self {
            path,
            store: OnceCell::new(),
            http: HttpEngine::default(),
        }
    }

    async fn store(&self) -> Result<&Store, CommandError> {
        self.store
            .get_or_try_init(|| Store::open(&self.path))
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
    let state = desktop.store().await?.mutate(change).await?;
    Ok(DesktopSnapshot::new(state, &desktop))
}

#[tauri::command]
pub async fn send_http(
    desktop: State<'_, DesktopState>,
    input: HttpInput,
) -> Result<HttpOutput, CommandError> {
    Ok(desktop.http.run(input).await)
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

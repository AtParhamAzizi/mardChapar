use serde::{Deserialize, Serialize};
use sqlx::SqliteConnection;

use super::{Store, StoreError};

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize, sqlx::Type)]
#[serde(rename_all = "lowercase")]
#[sqlx(rename_all = "lowercase")]
pub enum Theme {
    Dark,
    Light,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Workspace {
    pub id: i64,
    pub name: String,
    pub created_at: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceState {
    pub active_workspace_id: i64,
    pub theme: Theme,
    pub max_concurrent_requests: u32,
    pub workspaces: Vec<Workspace>,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum WorkspaceChange {
    Create { name: String },
    Rename { id: i64, name: String },
    Select { id: i64 },
    Delete { id: i64 },
    SetTheme { theme: Theme },
    SetConcurrency { limit: u32 },
}

impl Store {
    pub(crate) async fn workspace_exists(&self, id: i64) -> Result<bool, StoreError> {
        Ok(
            sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM workspaces WHERE id = ?)")
                .bind(id)
                .fetch_one(&self.pool)
                .await?,
        )
    }

    pub async fn snapshot(&self) -> Result<WorkspaceState, StoreError> {
        let mut tx = self.pool.begin().await?;
        let state = read_state(&mut tx).await?;
        tx.commit().await?;
        Ok(state)
    }

    pub async fn mutate(&self, change: WorkspaceChange) -> Result<WorkspaceState, StoreError> {
        let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;
        match change {
            WorkspaceChange::Create { name } => {
                let (name, key) = normalize_name(&name)?;
                let id: i64 = sqlx::query_scalar(
                    "INSERT INTO workspaces (name, name_key) VALUES (?, ?) RETURNING id",
                )
                .bind(name)
                .bind(key)
                .fetch_one(&mut *tx)
                .await
                .map_err(map_name_error)?;
                select_workspace(&mut tx, id).await?;
            }
            WorkspaceChange::Rename { id, name } => {
                let (name, key) = normalize_name(&name)?;
                let result =
                    sqlx::query("UPDATE workspaces SET name = ?, name_key = ? WHERE id = ?")
                        .bind(name)
                        .bind(key)
                        .bind(id)
                        .execute(&mut *tx)
                        .await
                        .map_err(map_name_error)?;
                if result.rows_affected() == 0 {
                    return Err(StoreError::MissingWorkspace);
                }
            }
            WorkspaceChange::Select { id } => select_workspace(&mut tx, id).await?,
            WorkspaceChange::Delete { id } => delete_workspace(&mut tx, id).await?,
            WorkspaceChange::SetTheme { theme } => {
                sqlx::query("UPDATE app_state SET theme = ? WHERE id = 1")
                    .bind(theme)
                    .execute(&mut *tx)
                    .await?;
            }
            WorkspaceChange::SetConcurrency { limit } => {
                if !(1..=crate::executions::MAX_LIMIT).contains(&limit) {
                    return Err(StoreError::InvalidConcurrency);
                }
                sqlx::query("UPDATE app_state SET max_concurrent_requests = ? WHERE id = 1")
                    .bind(limit)
                    .execute(&mut *tx)
                    .await?;
            }
        }
        let state = read_state(&mut tx).await?;
        tx.commit().await?;
        Ok(state)
    }
}

fn normalize_name(value: &str) -> Result<(&str, String), StoreError> {
    let name = value.trim();
    if name.is_empty() || name.chars().take(81).count() > 80 || name.chars().any(char::is_control) {
        return Err(StoreError::InvalidName);
    }
    Ok((name, name.to_lowercase()))
}

fn map_name_error(error: sqlx::Error) -> StoreError {
    if error
        .as_database_error()
        .is_some_and(|error| error.is_unique_violation())
    {
        StoreError::DuplicateName
    } else {
        error.into()
    }
}

async fn read_state(connection: &mut SqliteConnection) -> Result<WorkspaceState, StoreError> {
    let (active_workspace_id, theme, max_concurrent_requests): (i64, Theme, u32) = sqlx::query_as(
        "SELECT active_workspace_id, theme, max_concurrent_requests FROM app_state WHERE id = 1",
    )
    .fetch_one(&mut *connection)
    .await?;
    let workspaces = sqlx::query_as("SELECT id, name, created_at FROM workspaces ORDER BY id")
        .fetch_all(connection)
        .await?;
    Ok(WorkspaceState {
        active_workspace_id,
        theme,
        max_concurrent_requests,
        workspaces,
    })
}

async fn select_workspace(connection: &mut SqliteConnection, id: i64) -> Result<(), StoreError> {
    let result = sqlx::query(
        "UPDATE app_state SET active_workspace_id = ? WHERE id = 1
         AND EXISTS (SELECT 1 FROM workspaces WHERE id = ?)",
    )
    .bind(id)
    .bind(id)
    .execute(connection)
    .await?;
    if result.rows_affected() == 0 {
        return Err(StoreError::MissingWorkspace);
    }
    Ok(())
}

async fn delete_workspace(connection: &mut SqliteConnection, id: i64) -> Result<(), StoreError> {
    let exists: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM workspaces WHERE id = ?)")
        .bind(id)
        .fetch_one(&mut *connection)
        .await?;
    if !exists {
        return Err(StoreError::MissingWorkspace);
    }
    let fallback: i64 =
        sqlx::query_scalar("SELECT id FROM workspaces WHERE id <> ? ORDER BY id LIMIT 1")
            .bind(id)
            .fetch_optional(&mut *connection)
            .await?
            .ok_or(StoreError::LastWorkspace)?;
    sqlx::query("UPDATE app_state SET active_workspace_id = ? WHERE active_workspace_id = ?")
        .bind(fallback)
        .bind(id)
        .execute(&mut *connection)
        .await?;
    sqlx::query("DELETE FROM workspaces WHERE id = ?")
        .bind(id)
        .execute(connection)
        .await?;
    Ok(())
}

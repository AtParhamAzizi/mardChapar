use serde::Serialize;
use sqlx::FromRow;

use super::{Store, StoreError, Workspace, collections::RequestSummary};

#[derive(FromRow, Serialize)]
pub(crate) struct CollectionSummary {
    id: i64,
    name: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Page<T> {
    items: Vec<T>,
    next_after: Option<i64>,
}

fn page<T>(mut items: Vec<T>, limit: u32, id: impl FnOnce(&T) -> i64) -> Page<T> {
    let next_after = if items.len() > limit as usize {
        items.pop();
        items.last().map(id)
    } else {
        None
    };
    Page { items, next_after }
}

impl Store {
    pub(crate) async fn workspace_page(
        &self,
        after: i64,
        limit: u32,
    ) -> Result<Page<Workspace>, StoreError> {
        let items = sqlx::query_as(
            "SELECT id, name, created_at FROM workspaces WHERE id > ? ORDER BY id LIMIT ?",
        )
        .bind(after)
        .bind(limit + 1)
        .fetch_all(&self.pool)
        .await?;
        Ok(page(items, limit, |row: &Workspace| row.id))
    }

    pub(crate) async fn collection_page(
        &self,
        workspace: i64,
        after: i64,
        limit: u32,
    ) -> Result<Page<CollectionSummary>, StoreError> {
        let mut tx = self.pool.begin().await?;
        let exists: bool =
            sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM workspaces WHERE id = ?)")
                .bind(workspace)
                .fetch_one(&mut *tx)
                .await?;
        if !exists {
            return Err(StoreError::MissingWorkspace);
        }
        let items = sqlx::query_as("SELECT id, name FROM collections WHERE workspace_id = ? AND id > ? ORDER BY id LIMIT ?")
            .bind(workspace)
            .bind(after)
            .bind(limit + 1)
            .fetch_all(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(page(items, limit, |row: &CollectionSummary| row.id))
    }

    pub(crate) async fn request_page(
        &self,
        workspace: i64,
        collection: i64,
        after: i64,
        limit: u32,
    ) -> Result<Page<RequestSummary>, StoreError> {
        let mut tx = self.pool.begin().await?;
        let exists: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM collections WHERE workspace_id = ? AND id = ?)",
        )
        .bind(workspace)
        .bind(collection)
        .fetch_one(&mut *tx)
        .await?;
        if !exists {
            return Err(StoreError::MissingCollection);
        }
        let items = sqlx::query_as(
            "SELECT id, name, method FROM saved_requests
             WHERE workspace_id = ? AND collection_id = ? AND id > ? ORDER BY id LIMIT ?",
        )
        .bind(workspace)
        .bind(collection)
        .bind(after)
        .bind(limit + 1)
        .fetch_all(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(page(items, limit, |row: &RequestSummary| row.id))
    }
}

use serde::{Deserialize, Serialize};
use sqlx::{FromRow, SqliteExecutor};

use crate::http::RequestDraft;

use super::{Store, StoreError};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Collection {
    pub id: i64,
    pub name: String,
    pub requests: Vec<RequestSummary>,
}

#[derive(Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct RequestSummary {
    pub id: i64,
    pub name: String,
    pub method: String,
}

#[derive(Clone, Deserialize, Serialize)]
pub struct RequestTemplate {
    pub request: RequestDraft,
    pub before: String,
    pub after: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedRequest {
    pub id: i64,
    pub collection_id: i64,
    pub name: String,
    pub content: RequestTemplate,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum CollectionTarget {
    Existing { id: i64 },
    New { name: String },
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum CollectionChange {
    Create { name: String },
    Rename { id: i64, name: String },
}

#[derive(Deserialize)]
pub struct SaveRequest {
    pub id: Option<i64>,
    pub name: String,
    pub target: CollectionTarget,
    pub content: RequestTemplate,
}

#[derive(FromRow)]
struct LibraryRow {
    collection_id: i64,
    collection_name: String,
    request_id: Option<i64>,
    request_name: Option<String>,
    method: Option<String>,
}

impl Store {
    pub async fn mutate_collection(
        &self,
        workspace_id: i64,
        change: CollectionChange,
    ) -> Result<(), StoreError> {
        match change {
            CollectionChange::Create { name } => {
                insert_collection(&self.pool, workspace_id, &name).await?;
            }
            CollectionChange::Rename { id, name } => {
                let name = checked_name(&name)?;
                let result = sqlx::query(
                    "UPDATE collections SET name = ?, name_key = ? WHERE workspace_id = ? AND id = ?",
                )
                .bind(name)
                .bind(name.to_lowercase())
                .bind(workspace_id)
                .bind(id)
                .execute(&self.pool)
                .await
                .map_err(|error| {
                    if error.as_database_error().is_some_and(|error| error.is_unique_violation()) {
                        StoreError::DuplicateCollection
                    } else {
                        error.into()
                    }
                })?;
                if result.rows_affected() == 0 {
                    return Err(StoreError::MissingCollection);
                }
            }
        }
        Ok(())
    }

    pub async fn list_collections(&self, workspace_id: i64) -> Result<Vec<Collection>, StoreError> {
        let rows = sqlx::query_as::<_, LibraryRow>(
            "SELECT collections.id AS collection_id, collections.name AS collection_name,
                    saved_requests.id AS request_id, saved_requests.name AS request_name, method
             FROM collections LEFT JOIN saved_requests
                ON saved_requests.workspace_id = collections.workspace_id
                AND saved_requests.collection_id = collections.id
             WHERE collections.workspace_id = ?
             ORDER BY collections.id, saved_requests.id",
        )
        .bind(workspace_id)
        .fetch_all(&self.pool)
        .await?;
        let mut collections: Vec<Collection> = Vec::new();
        for row in rows {
            let request = match (row.request_id, row.request_name, row.method) {
                (Some(id), Some(name), Some(method)) => Some(RequestSummary { id, name, method }),
                _ => None,
            };
            if let Some(collection) = collections.last_mut()
                && collection.id == row.collection_id
            {
                collection.requests.extend(request);
            } else {
                collections.push(Collection {
                    id: row.collection_id,
                    name: row.collection_name,
                    requests: request.into_iter().collect(),
                });
            }
        }
        Ok(collections)
    }

    pub async fn save_request(
        &self,
        workspace_id: i64,
        input: SaveRequest,
    ) -> Result<SavedRequest, StoreError> {
        let name = checked_name(&input.name)?;
        crate::http::validate_template(
            &input.content.request,
            &input.content.before,
            &input.content.after,
        )
        .map_err(StoreError::InvalidRequest)?;
        let json = serde_json::to_string(&input.content).map_err(StoreError::RequestData)?;
        let method = &input.content.request.method;
        let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;
        let collection_id: i64 = match input.target {
            CollectionTarget::Existing { id } => {
                sqlx::query_scalar("SELECT id FROM collections WHERE workspace_id = ? AND id = ?")
                    .bind(workspace_id)
                    .bind(id)
                    .fetch_optional(&mut *tx)
                    .await?
                    .ok_or(StoreError::MissingCollection)?
            }
            CollectionTarget::New { name } => {
                insert_collection(&mut *tx, workspace_id, &name).await?
            }
        };
        let id = if let Some(id) = input.id {
            sqlx::query_scalar(
                "UPDATE saved_requests SET collection_id = ?, name = ?, method = ?, content = ?
                 WHERE id = ? AND workspace_id = ? RETURNING id",
            )
            .bind(collection_id)
            .bind(name)
            .bind(method)
            .bind(json)
            .bind(id)
            .bind(workspace_id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or(StoreError::MissingRequest)?
        } else {
            sqlx::query_scalar(
                "INSERT INTO saved_requests (workspace_id, collection_id, name, method, content)
                 VALUES (?, ?, ?, ?, ?) RETURNING id",
            )
            .bind(workspace_id)
            .bind(collection_id)
            .bind(name)
            .bind(method)
            .bind(json)
            .fetch_one(&mut *tx)
            .await?
        };
        tx.commit().await?;
        Ok(SavedRequest {
            id,
            collection_id,
            name: name.into(),
            content: input.content,
        })
    }

    pub async fn load_request(
        &self,
        workspace_id: i64,
        id: i64,
    ) -> Result<SavedRequest, StoreError> {
        let (collection_id, name, content): (i64, String, String) = sqlx::query_as(
            "SELECT collection_id, name, content FROM saved_requests WHERE workspace_id = ? AND id = ?",
        )
        .bind(workspace_id)
        .bind(id)
        .fetch_optional(&self.pool)
        .await?
        .ok_or(StoreError::MissingRequest)?;
        Ok(SavedRequest {
            id,
            collection_id,
            name,
            content: serde_json::from_str(&content).map_err(StoreError::RequestData)?,
        })
    }
}

async fn insert_collection<'database>(
    database: impl SqliteExecutor<'database>,
    workspace_id: i64,
    name: &str,
) -> Result<i64, StoreError> {
    let name = checked_name(name)?;
    sqlx::query_scalar(
        "INSERT INTO collections (workspace_id, name, name_key)
         VALUES (?, ?, ?) ON CONFLICT (workspace_id, name_key) DO NOTHING RETURNING id",
    )
    .bind(workspace_id)
    .bind(name)
    .bind(name.to_lowercase())
    .fetch_optional(database)
    .await
    .map_err(|error| {
        if error
            .as_database_error()
            .is_some_and(|error| error.is_foreign_key_violation())
        {
            StoreError::MissingWorkspace
        } else {
            error.into()
        }
    })?
    .ok_or(StoreError::DuplicateCollection)
}

fn checked_name(name: &str) -> Result<&str, StoreError> {
    let name = name.trim();
    if name.is_empty() || name.chars().take(81).count() > 80 || name.chars().any(char::is_control) {
        return Err(StoreError::InvalidLibraryName);
    }
    Ok(name)
}

use serde::{Deserialize, Serialize};
use sqlx::{FromRow, SqliteExecutor};
use std::collections::HashSet;

use crate::http::RequestDraft;

use super::{Store, StoreError};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Collection {
    pub id: i64,
    pub name: String,
    pub folders: Vec<Vec<String>>,
    pub requests: Vec<RequestSummary>,
}

#[derive(Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct RequestSummary {
    pub id: i64,
    pub name: String,
    pub method: String,
    #[sqlx(skip)]
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub folder: Vec<String>,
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
    pub folder: Vec<String>,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum CollectionTarget {
    Existing { id: i64 },
    Folder { id: i64, path: Vec<String> },
    New { name: String },
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum CollectionChange {
    Create {
        name: String,
    },
    Rename {
        id: i64,
        name: String,
    },
    Describe {
        id: i64,
        description: String,
    },
    Import {
        name: String,
        document: String,
    },
    CreateFolder {
        id: i64,
        parent: Vec<String>,
        name: String,
    },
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
    folder: Option<String>,
    folders: String,
}

const COLLECTION_FORMAT: &str = "mardchapar-collection-v1";
const FOLDER_COLLECTION_FORMAT: &str = "mardchapar-collection-v2";
const MAX_DOCUMENT_BYTES: usize = 1024 * 1024;
const MAX_DOCUMENT_REQUESTS: usize = 100;

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct CollectionDocument {
    format: String,
    name: String,
    description: String,
    requests: Vec<DocumentRequest>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    folders: Vec<Vec<String>>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct DocumentRequest {
    name: String,
    content: RequestTemplate,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    folder: Vec<String>,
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
            CollectionChange::Describe { id, description } => {
                let description = checked_description(&description)?;
                let result = sqlx::query(
                    "UPDATE collections SET description = ? WHERE workspace_id = ? AND id = ?",
                )
                .bind(description)
                .bind(workspace_id)
                .bind(id)
                .execute(&self.pool)
                .await?;
                if result.rows_affected() == 0 {
                    return Err(StoreError::MissingCollection);
                }
            }
            CollectionChange::Import { name, document } => {
                self.import_collection(workspace_id, &name, &document)
                    .await?
            }
            CollectionChange::CreateFolder {
                id,
                mut parent,
                name,
            } => {
                let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;
                let json: String = sqlx::query_scalar(
                    "SELECT folders FROM collections WHERE workspace_id = ? AND id = ?",
                )
                .bind(workspace_id)
                .bind(id)
                .fetch_optional(&mut *tx)
                .await?
                .ok_or(StoreError::MissingCollection)?;
                let mut folders: Vec<Vec<String>> = decode(&json)?;
                parent.push(checked_name(&name)?.to_owned());
                folders.push(parent);
                validate_folders(&folders)?;
                sqlx::query("UPDATE collections SET folders = ? WHERE workspace_id = ? AND id = ?")
                    .bind(encode(&folders)?)
                    .bind(workspace_id)
                    .bind(id)
                    .execute(&mut *tx)
                    .await?;
                tx.commit().await?;
            }
        }
        Ok(())
    }

    pub async fn list_collections(&self, workspace_id: i64) -> Result<Vec<Collection>, StoreError> {
        let rows = sqlx::query_as::<_, LibraryRow>(
            "SELECT collections.id AS collection_id, collections.name AS collection_name,
                    saved_requests.id AS request_id, saved_requests.name AS request_name, method,
                    saved_requests.folder, collections.folders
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
                (Some(id), Some(name), Some(method)) => Some(RequestSummary {
                    id,
                    name,
                    method,
                    folder: row
                        .folder
                        .as_deref()
                        .map(decode)
                        .transpose()?
                        .unwrap_or_default(),
                }),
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
                    folders: decode(&row.folders)?,
                    requests: request.into_iter().collect(),
                });
            }
        }
        Ok(collections)
    }

    pub async fn collection_description(
        &self,
        workspace_id: i64,
        id: i64,
    ) -> Result<String, StoreError> {
        sqlx::query_scalar("SELECT description FROM collections WHERE workspace_id = ? AND id = ?")
            .bind(workspace_id)
            .bind(id)
            .fetch_optional(&self.pool)
            .await?
            .ok_or(StoreError::MissingCollection)
    }

    pub async fn export_collection(
        &self,
        workspace_id: i64,
        id: i64,
    ) -> Result<String, StoreError> {
        let mut tx = self.pool.begin().await?;
        let (name, description, folders): (String, String, String) = sqlx::query_as(
            "SELECT name, description, folders FROM collections WHERE workspace_id = ? AND id = ?",
        )
        .bind(workspace_id)
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or(StoreError::MissingCollection)?;
        let (count, content_bytes): (i64, i64) = sqlx::query_as(
            "SELECT count(*), coalesce(sum(length(CAST(content AS BLOB))), 0)
             FROM saved_requests WHERE workspace_id = ? AND collection_id = ?",
        )
        .bind(workspace_id)
        .bind(id)
        .fetch_one(&mut *tx)
        .await?;
        check_document_size(count as usize, content_bytes as usize)?;
        let rows: Vec<(String, String, String)> = sqlx::query_as(
            "SELECT name, content, folder FROM saved_requests WHERE workspace_id = ? AND collection_id = ? ORDER BY id",
        )
        .bind(workspace_id)
        .bind(id)
        .fetch_all(&mut *tx)
        .await?;
        tx.commit().await?;
        let requests: Vec<DocumentRequest> = rows
            .into_iter()
            .map(|(name, content, folder)| {
                Ok(DocumentRequest {
                    name,
                    content: decode(&content)?,
                    folder: decode(&folder)?,
                })
            })
            .collect::<Result<_, StoreError>>()?;
        let count = requests.len();
        let folders: Vec<Vec<String>> = decode(&folders)?;
        let document = serde_json::to_string(&CollectionDocument {
            format: if folders.is_empty() {
                COLLECTION_FORMAT
            } else {
                FOLDER_COLLECTION_FORMAT
            }
            .into(),
            name,
            description,
            requests,
            folders,
        })
        .map_err(StoreError::RequestData)?;
        check_document_size(count, document.len())?;
        Ok(document)
    }

    async fn import_collection(
        &self,
        workspace_id: i64,
        name: &str,
        document: &str,
    ) -> Result<(), StoreError> {
        let name = checked_name(name)?;
        check_document_size(0, document.len())?;
        let document: CollectionDocument = serde_json::from_str(document).map_err(|_| {
            StoreError::InvalidRequest("Enter valid mardChapar collection JSON.".into())
        })?;
        if document.format != FOLDER_COLLECTION_FORMAT
            && (document.format != COLLECTION_FORMAT
                || !document.folders.is_empty()
                || document.requests.iter().any(|item| !item.folder.is_empty()))
        {
            return Err(StoreError::InvalidRequest(
                "Unsupported collection format version.".into(),
            ));
        }
        checked_name(&document.name)?;
        let description = checked_description(&document.description)?;
        check_document_size(document.requests.len(), 0)?;
        if document.format == FOLDER_COLLECTION_FORMAT && document.folders.is_empty() {
            return Err(StoreError::InvalidRequest(
                "Version 2 requires at least one folder.".into(),
            ));
        }
        validate_folders(&document.folders)?;
        let mut requests = Vec::with_capacity(document.requests.len());
        for item in document.requests {
            if !item.folder.is_empty() && !document.folders.contains(&item.folder) {
                return Err(StoreError::InvalidRequest(
                    "A request refers to a missing folder.".into(),
                ));
            }
            crate::http::validate_template(
                &item.content.request,
                &item.content.before,
                &item.content.after,
            )
            .map_err(StoreError::InvalidRequest)?;
            requests.push((
                checked_name(&item.name)?.to_owned(),
                item.content.request.method.clone(),
                serde_json::to_string(&item.content).map_err(StoreError::RequestData)?,
                encode(&item.folder)?,
            ));
        }
        let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;
        let id = insert_collection(&mut *tx, workspace_id, name).await?;
        sqlx::query(
            "UPDATE collections SET description = ?, folders = ? WHERE workspace_id = ? AND id = ?",
        )
        .bind(description)
        .bind(encode(&document.folders)?)
        .bind(workspace_id)
        .bind(id)
        .execute(&mut *tx)
        .await?;
        for (name, method, content, folder) in requests {
            sqlx::query(
                "INSERT INTO saved_requests (workspace_id, collection_id, name, method, content, folder)
                         VALUES (?, ?, ?, ?, ?, ?)",
            )
            .bind(workspace_id)
            .bind(id)
            .bind(name)
            .bind(method)
            .bind(content)
            .bind(folder)
            .execute(&mut *tx)
            .await?;
        }
        tx.commit().await?;
        Ok(())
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
        let (collection_id, folder): (i64, Vec<String>) = match input.target {
            CollectionTarget::Existing { id } => {
                let id = sqlx::query_scalar(
                    "SELECT id FROM collections WHERE workspace_id = ? AND id = ?",
                )
                .bind(workspace_id)
                .bind(id)
                .fetch_optional(&mut *tx)
                .await?
                .ok_or(StoreError::MissingCollection)?;
                (id, Vec::new())
            }
            CollectionTarget::Folder { id, path } => {
                let json: String = sqlx::query_scalar(
                    "SELECT folders FROM collections WHERE workspace_id = ? AND id = ?",
                )
                .bind(workspace_id)
                .bind(id)
                .fetch_optional(&mut *tx)
                .await?
                .ok_or(StoreError::MissingCollection)?;
                let folders: Vec<Vec<String>> = decode(&json)?;
                if !folders.contains(&path) {
                    return Err(StoreError::InvalidRequest(
                        "That folder no longer exists.".into(),
                    ));
                }
                (id, path)
            }
            CollectionTarget::New { name } => (
                insert_collection(&mut *tx, workspace_id, &name).await?,
                Vec::new(),
            ),
        };
        let id = if let Some(id) = input.id {
            sqlx::query_scalar(
                "UPDATE saved_requests SET collection_id = ?, name = ?, method = ?, content = ?, folder = ?
                 WHERE id = ? AND workspace_id = ? RETURNING id",
            )
            .bind(collection_id)
            .bind(name)
            .bind(method)
            .bind(json)
            .bind(encode(&folder)?)
            .bind(id)
            .bind(workspace_id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or(StoreError::MissingRequest)?
        } else {
            sqlx::query_scalar(
                "INSERT INTO saved_requests (workspace_id, collection_id, name, method, content, folder)
                 VALUES (?, ?, ?, ?, ?, ?) RETURNING id",
            )
            .bind(workspace_id)
            .bind(collection_id)
            .bind(name)
            .bind(method)
            .bind(json)
            .bind(encode(&folder)?)
            .fetch_one(&mut *tx)
            .await?
        };
        tx.commit().await?;
        Ok(SavedRequest {
            id,
            collection_id,
            name: name.into(),
            content: input.content,
            folder,
        })
    }

    pub async fn load_request(
        &self,
        workspace_id: i64,
        id: i64,
    ) -> Result<SavedRequest, StoreError> {
        let (collection_id, name, content, folder): (i64, String, String, String) = sqlx::query_as(
            "SELECT collection_id, name, content, folder FROM saved_requests WHERE workspace_id = ? AND id = ?",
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
            folder: decode(&folder)?,
        })
    }
}

fn validate_folders(folders: &[Vec<String>]) -> Result<(), StoreError> {
    if folders.len() > 200 {
        return Err(StoreError::InvalidRequest(
            "A collection supports up to 200 folders.".into(),
        ));
    }
    let mut canonical = HashSet::new();
    for path in folders {
        if path.is_empty() || path.len() > 8 {
            return Err(StoreError::InvalidRequest(
                "Folders can be nested up to eight levels.".into(),
            ));
        }
        for name in path {
            if checked_name(name)? != name || name.contains('/') {
                return Err(StoreError::InvalidRequest(
                    "Folder names cannot contain a slash or surrounding spaces.".into(),
                ));
            }
        }
        if !canonical.insert(
            path.iter()
                .map(|name| name.to_lowercase())
                .collect::<Vec<_>>(),
        ) {
            return Err(StoreError::InvalidRequest(
                "A folder with that name already exists here.".into(),
            ));
        }
    }
    let paths: HashSet<_> = folders.iter().map(Vec::as_slice).collect();
    if folders
        .iter()
        .any(|path| path.len() > 1 && !paths.contains(&path[..path.len() - 1]))
    {
        return Err(StoreError::InvalidRequest(
            "A parent folder is missing.".into(),
        ));
    }
    Ok(())
}

fn encode(value: &impl Serialize) -> Result<String, StoreError> {
    serde_json::to_string(value).map_err(StoreError::RequestData)
}

fn decode<T: serde::de::DeserializeOwned>(value: &str) -> Result<T, StoreError> {
    serde_json::from_str(value).map_err(StoreError::RequestData)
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

fn checked_description(description: &str) -> Result<&str, StoreError> {
    if description.len() > 4096
        || description
            .chars()
            .any(|ch| ch.is_control() && !matches!(ch, '\n' | '\r' | '\t'))
    {
        return Err(StoreError::InvalidRequest(
            "Use a collection description of up to 4 KiB of text.".into(),
        ));
    }
    Ok(description)
}

fn check_document_size(requests: usize, bytes: usize) -> Result<(), StoreError> {
    if requests > MAX_DOCUMENT_REQUESTS || bytes > MAX_DOCUMENT_BYTES {
        return Err(StoreError::InvalidRequest(
            "Collection JSON supports up to 100 requests and 1 MiB.".into(),
        ));
    }
    Ok(())
}

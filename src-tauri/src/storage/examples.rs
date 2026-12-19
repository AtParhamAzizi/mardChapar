use serde::{Deserialize, Serialize};
use sqlx::FromRow;

use super::{Store, StoreError};

#[derive(Debug, FromRow, Serialize)]
pub struct ResponseExample {
    pub id: i64,
    pub name: String,
    pub status: u16,
    pub body: String,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ExampleChange {
    Save {
        name: String,
        status: u16,
        body: String,
    },
    Delete {
        id: i64,
    },
}

impl Store {
    pub async fn list_examples(
        &self,
        workspace_id: i64,
        request_id: i64,
    ) -> Result<Vec<ResponseExample>, StoreError> {
        Ok(sqlx::query_as(
            "SELECT response_examples.id, response_examples.name, status, body
             FROM response_examples JOIN saved_requests ON saved_requests.id = request_id
             WHERE saved_requests.workspace_id = ? AND request_id = ?
             ORDER BY response_examples.id DESC",
        )
        .bind(workspace_id)
        .bind(request_id)
        .fetch_all(&self.pool)
        .await?)
    }

    pub async fn mutate_example(
        &self,
        workspace_id: i64,
        request_id: i64,
        change: ExampleChange,
    ) -> Result<(), StoreError> {
        let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;
        let exists: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM saved_requests WHERE workspace_id = ? AND id = ?)",
        )
        .bind(workspace_id)
        .bind(request_id)
        .fetch_one(&mut *tx)
        .await?;
        if !exists {
            return Err(StoreError::MissingRequest);
        }
        match change {
            ExampleChange::Save { name, status, body } => {
                let name = name.trim();
                if name.is_empty()
                    || name.chars().count() > 80
                    || name.chars().any(char::is_control)
                {
                    return Err(StoreError::InvalidRequest(
                        "Enter an example name of 1 to 80 characters.".into(),
                    ));
                }
                if !(100..=599).contains(&status) || body.len() > 65_536 {
                    return Err(StoreError::InvalidRequest("Examples require an HTTP status from 100 to 599 and at most 64 KiB of text.".into()));
                }
                let result = sqlx::query(
                    "INSERT INTO response_examples (request_id, name, status, body)
                     SELECT ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM response_examples WHERE request_id = ?) < 10",
                )
                .bind(request_id)
                .bind(name)
                .bind(status)
                .bind(body)
                .bind(request_id)
                .execute(&mut *tx)
                .await?;
                if result.rows_affected() == 0 {
                    return Err(StoreError::InvalidRequest(
                        "A saved request can have up to 10 examples.".into(),
                    ));
                }
            }
            ExampleChange::Delete { id } => {
                sqlx::query("DELETE FROM response_examples WHERE request_id = ? AND id = ?")
                    .bind(request_id)
                    .bind(id)
                    .execute(&mut *tx)
                    .await?;
            }
        }
        tx.commit().await?;
        Ok(())
    }
}

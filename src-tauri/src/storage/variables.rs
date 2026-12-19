use super::{Store, StoreError};
use crate::http::{Variables, validate_variables};

impl Store {
    pub async fn workspace_variables(&self, workspace_id: i64) -> Result<Variables, StoreError> {
        let data = sqlx::query_scalar::<_, Option<String>>(
            "SELECT v.values_json FROM workspaces w LEFT JOIN workspace_variables v
             ON v.workspace_id = w.id WHERE w.id = ?",
        )
        .bind(workspace_id)
        .fetch_optional(&self.pool)
        .await?
        .ok_or(StoreError::MissingWorkspace)?;
        match data {
            Some(data) => serde_json::from_str(&data).map_err(|_| StoreError::InvalidVariables),
            None => Ok(Variables::new()),
        }
    }

    pub async fn save_workspace_variables(
        &self,
        workspace_id: i64,
        variables: &Variables,
    ) -> Result<(), StoreError> {
        validate_variables(variables).map_err(|_| StoreError::InvalidVariables)?;
        let data = serde_json::to_string(variables).map_err(|_| StoreError::InvalidVariables)?;
        let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;
        let exists: bool =
            sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM workspaces WHERE id = ?)")
                .bind(workspace_id)
                .fetch_one(&mut *tx)
                .await?;
        if !exists {
            return Err(StoreError::MissingWorkspace);
        }
        if variables.is_empty() {
            sqlx::query("DELETE FROM workspace_variables WHERE workspace_id = ?")
                .bind(workspace_id)
                .execute(&mut *tx)
                .await?;
        } else {
            sqlx::query(
                "INSERT INTO workspace_variables (workspace_id, values_json) VALUES (?, ?)
                 ON CONFLICT(workspace_id) DO UPDATE SET values_json = excluded.values_json",
            )
            .bind(workspace_id)
            .bind(data)
            .execute(&mut *tx)
            .await?;
        }
        tx.commit().await?;
        Ok(())
    }
}

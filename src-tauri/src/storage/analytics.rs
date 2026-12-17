use serde::{Deserialize, Serialize};
use sqlx::{FromRow, QueryBuilder, Sqlite, Transaction};

use crate::http::AttemptMetrics;

use super::{Store, StoreError};

#[derive(Clone, Copy, Deserialize)]
pub enum AnalyticsRange {
    #[serde(rename = "last_7_days")]
    Last7Days,
    #[serde(rename = "last_30_days")]
    Last30Days,
    #[serde(rename = "last_180_days")]
    Last180Days,
    #[serde(rename = "last_1_year")]
    Last1Year,
}

impl AnalyticsRange {
    pub(crate) const SUPPORTED: [(&'static str, Self); 4] = [
        ("last_7_days", Self::Last7Days),
        ("last_30_days", Self::Last30Days),
        ("last_180_days", Self::Last180Days),
        ("last_1_year", Self::Last1Year),
    ];

    pub fn parse(value: &str) -> Option<Self> {
        Self::SUPPORTED
            .into_iter()
            .find_map(|(name, range)| (name == value).then_some(range))
    }

    fn start_modifier(self) -> &'static str {
        match self {
            Self::Last7Days => "-6 days",
            Self::Last30Days => "-29 days",
            Self::Last180Days => "-179 days",
            Self::Last1Year => "-364 days",
        }
    }
}

#[derive(FromRow, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CallTotals {
    pub calls: i64,
    pub transport_errors: i64,
    pub successful_calls: i64,
    pub average_duration_ms: Option<f64>,
}

impl CallTotals {
    pub fn success_rate(&self) -> Option<f64> {
        (self.calls > 0).then(|| 100.0 * self.successful_calls as f64 / self.calls as f64)
    }
}

#[derive(FromRow, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DayActivity {
    pub day: String,
    pub calls: i64,
    pub transport_errors: i64,
    pub successful_calls: i64,
    pub average_duration_ms: Option<f64>,
}

#[derive(FromRow, Serialize)]
pub struct StatusCount {
    pub status: i64,
    pub calls: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AnalyticsDashboard {
    pub recording: bool,
    pub totals: CallTotals,
    pub success_rate: Option<f64>,
    pub days: Vec<DayActivity>,
    pub statuses: Vec<StatusCount>,
}

const TOTAL_FIELDS: &str = "COALESCE(SUM(calls), 0) AS calls,
    COALESCE(SUM(CASE WHEN status = 0 THEN calls ELSE 0 END), 0) AS transport_errors,
    COALESCE(SUM(CASE WHEN status BETWEEN 200 AND 299 THEN calls ELSE 0 END), 0) AS successful_calls,
    1.0 * SUM(elapsed_ms) / NULLIF(SUM(calls), 0) AS average_duration_ms";

impl Store {
    pub async fn record_attempt(
        &self,
        workspace: i64,
        attempt: AttemptMetrics,
    ) -> Result<(), StoreError> {
        let mut tx = self.pool.begin().await?;
        let changes = sqlx::query(
            "INSERT INTO request_analytics_daily (workspace_id, day, status, calls, elapsed_ms)
             SELECT id, date('now'), ?, 1, ? FROM workspaces WHERE id = ? AND analytics_enabled = 1
             ON CONFLICT(workspace_id, day, status) DO UPDATE SET
                 calls = calls + 1, elapsed_ms = elapsed_ms + excluded.elapsed_ms",
        )
        .bind(i64::from(attempt.status.unwrap_or(0)))
        .bind(i64::try_from(attempt.elapsed_ms).unwrap_or(i64::MAX))
        .bind(workspace)
        .execute(&mut *tx)
        .await?;
        if changes.rows_affected() != 0 {
            sqlx::query("DELETE FROM request_analytics_daily WHERE day < date('now', '-364 days')")
                .execute(&mut *tx)
                .await?;
        }
        tx.commit().await?;
        Ok(())
    }

    pub async fn set_analytics_recording(
        &self,
        workspace: i64,
        enabled: bool,
    ) -> Result<(), StoreError> {
        let changes = sqlx::query("UPDATE workspaces SET analytics_enabled = ? WHERE id = ?")
            .bind(enabled)
            .bind(workspace)
            .execute(&self.pool)
            .await?;
        if changes.rows_affected() == 0 {
            return Err(StoreError::MissingWorkspace);
        }
        Ok(())
    }

    pub async fn clear_analytics(&self, workspace: i64) -> Result<(), StoreError> {
        sqlx::query("DELETE FROM request_analytics_daily WHERE workspace_id = ?")
            .bind(workspace)
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    pub async fn analytics_dashboard(
        &self,
        workspace: i64,
        range: AnalyticsRange,
    ) -> Result<AnalyticsDashboard, StoreError> {
        let mut tx = self.pool.begin().await?;
        let recording = recording(&mut tx, workspace).await?;
        let totals = totals(&mut tx, Some(workspace), range).await?;
        let days = days(&mut tx, Some(workspace), range).await?;
        let statuses = statuses(&mut tx, Some(workspace), range).await?;
        tx.commit().await?;
        Ok(AnalyticsDashboard {
            recording,
            success_rate: totals.success_rate(),
            totals,
            days,
            statuses,
        })
    }

    pub async fn analytics_totals(
        &self,
        workspace: Option<i64>,
        range: AnalyticsRange,
    ) -> Result<CallTotals, StoreError> {
        let mut tx = self.analytics_read(workspace).await?;
        let report = totals(&mut tx, workspace, range).await?;
        tx.commit().await?;
        Ok(report)
    }

    pub async fn analytics_days(
        &self,
        workspace: Option<i64>,
        range: AnalyticsRange,
    ) -> Result<Vec<DayActivity>, StoreError> {
        let mut tx = self.analytics_read(workspace).await?;
        let report = days(&mut tx, workspace, range).await?;
        tx.commit().await?;
        Ok(report)
    }

    pub async fn analytics_statuses(
        &self,
        workspace: Option<i64>,
        range: AnalyticsRange,
    ) -> Result<Vec<StatusCount>, StoreError> {
        let mut tx = self.analytics_read(workspace).await?;
        let report = statuses(&mut tx, workspace, range).await?;
        tx.commit().await?;
        Ok(report)
    }

    async fn analytics_read(
        &self,
        workspace: Option<i64>,
    ) -> Result<Transaction<'_, Sqlite>, StoreError> {
        let mut tx = self.pool.begin().await?;
        if let Some(id) = workspace {
            recording(&mut tx, id).await?;
        }
        Ok(tx)
    }
}

async fn recording(tx: &mut Transaction<'_, Sqlite>, workspace: i64) -> Result<bool, StoreError> {
    sqlx::query_scalar("SELECT analytics_enabled FROM workspaces WHERE id = ?")
        .bind(workspace)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or(StoreError::MissingWorkspace)
}

fn query(
    fields: &str,
    workspace: Option<i64>,
    range: AnalyticsRange,
) -> QueryBuilder<'static, Sqlite> {
    let mut query = QueryBuilder::new("SELECT ");
    query
        .push(fields)
        .push(" FROM request_analytics_daily WHERE day BETWEEN date('now', ")
        .push_bind(range.start_modifier())
        .push(") AND date('now')");
    if let Some(workspace) = workspace {
        query.push(" AND workspace_id = ").push_bind(workspace);
    }
    query
}

async fn totals(
    tx: &mut Transaction<'_, Sqlite>,
    workspace: Option<i64>,
    range: AnalyticsRange,
) -> Result<CallTotals, StoreError> {
    Ok(query(TOTAL_FIELDS, workspace, range)
        .build_query_as()
        .fetch_one(&mut **tx)
        .await?)
}

async fn days(
    tx: &mut Transaction<'_, Sqlite>,
    workspace: Option<i64>,
    range: AnalyticsRange,
) -> Result<Vec<DayActivity>, StoreError> {
    Ok(query(&format!("day, {TOTAL_FIELDS}"), workspace, range)
        .push(" GROUP BY day ORDER BY day")
        .build_query_as()
        .fetch_all(&mut **tx)
        .await?)
}

async fn statuses(
    tx: &mut Transaction<'_, Sqlite>,
    workspace: Option<i64>,
    range: AnalyticsRange,
) -> Result<Vec<StatusCount>, StoreError> {
    Ok(query("status, SUM(calls) AS calls", workspace, range)
        .push(" AND status <> 0 GROUP BY status ORDER BY status")
        .build_query_as()
        .fetch_all(&mut **tx)
        .await?)
}

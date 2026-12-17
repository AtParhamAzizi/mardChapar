use std::sync::Arc;

use mardchapar::{
    http::AttemptMetrics,
    local_api::LocalApi,
    storage::{AnalyticsRange, Store, WorkspaceChange},
};
use reqwest::{Client, StatusCode};
use serde_json::{Value, json};
use tempfile::tempdir;

#[tokio::test]
async fn analytics_are_opt_in_scoped_and_persistent() -> Result<(), Box<dyn std::error::Error>> {
    let directory = tempdir()?;
    let path = directory.path().join("analytics.sqlite3");
    let store = Store::open(&path).await?;
    let workspace = store.snapshot().await?.active_workspace_id;
    let other = store
        .mutate(WorkspaceChange::Create {
            name: "Other".into(),
        })
        .await?
        .active_workspace_id;
    let range = AnalyticsRange::Last7Days;
    let attempt = |status, elapsed_ms| AttemptMetrics { status, elapsed_ms };
    store
        .record_attempt(workspace, attempt(Some(200), 5))
        .await?;
    let report = store.analytics_dashboard(workspace, range).await?;
    assert!(!report.recording);
    assert_eq!(report.totals.calls, 0);
    assert_eq!(report.success_rate, None);
    store.set_analytics_recording(workspace, true).await?;
    store.set_analytics_recording(other, true).await?;
    for (status, elapsed_ms) in [(Some(201), 10), (Some(500), 20), (None, 30)] {
        store
            .record_attempt(workspace, attempt(status, elapsed_ms))
            .await?;
    }
    store.record_attempt(other, attempt(Some(200), 80)).await?;
    store.set_analytics_recording(workspace, false).await?;
    store
        .record_attempt(workspace, attempt(Some(204), 10))
        .await?;
    drop(store);

    let store = Store::open(&path).await?;
    let report = store.analytics_dashboard(workspace, range).await?;
    assert!(!report.recording);
    assert_eq!(report.totals.calls, 3);
    assert_eq!(report.totals.transport_errors, 1);
    assert_eq!(report.totals.average_duration_ms, Some(20.0));
    assert_eq!(report.success_rate, Some(100.0 / 3.0));
    assert_eq!(report.days.iter().map(|day| day.calls).sum::<i64>(), 3);
    assert_eq!(
        report
            .statuses
            .into_iter()
            .map(|row| row.status)
            .collect::<Vec<_>>(),
        [201, 500]
    );
    assert_eq!(store.analytics_totals(None, range).await?.calls, 4);
    store.clear_analytics(workspace).await?;
    assert_eq!(
        store.analytics_totals(Some(workspace), range).await?.calls,
        0
    );
    assert_eq!(store.analytics_totals(Some(other), range).await?.calls, 1);
    Ok(())
}

#[tokio::test]
async fn local_api_returns_filtered_analytics_tables() -> Result<(), Box<dyn std::error::Error>> {
    let directory = tempdir()?;
    let store = Arc::new(Store::open(&directory.path().join("analytics.sqlite3")).await?);
    let workspace = store.snapshot().await?.active_workspace_id;
    store.set_analytics_recording(workspace, true).await?;
    for status in [Some(201), Some(404), None] {
        store
            .record_attempt(
                workspace,
                AttemptMetrics {
                    status,
                    elapsed_ms: 25,
                },
            )
            .await?;
    }
    let api = LocalApi::default();
    let endpoint = api.start(store).await?;
    let client = Client::builder().no_proxy().build()?;
    let url = format!("{}/analytics?resource=workspace", endpoint.base_url);
    let get = |query: &str| {
        client
            .get(format!("{url}&{query}"))
            .header("X-API-Key", endpoint.api_key.as_ref())
    };
    let unauthenticated = client
        .get(format!("{url}&metrics=api_calls"))
        .send()
        .await?;
    assert_eq!(unauthenticated.status(), StatusCode::UNAUTHORIZED);
    assert_eq!(
        get("metrics=success_rate&workspaceId=999")
            .send()
            .await?
            .status(),
        StatusCode::NOT_FOUND
    );
    for query in [
        "metrics=unknown",
        "metrics=success_rate&view=trend",
        "metrics=api_calls&limit=101",
        "metrics=api_calls&teamId=42",
    ] {
        assert_eq!(get(query).send().await?.status(), StatusCode::BAD_REQUEST);
    }
    let body = get(&format!(
        "metrics=response_status&workspaceId={workspace}&limit=1&offset=1"
    ))
    .send()
    .await?
    .error_for_status()?
    .bytes()
    .await?;
    let data: Value = serde_json::from_slice(&body)?;
    let summary = &data["data"]["summary"];
    assert_eq!(summary["schema"]["columns"][0]["name"], "response_status");
    assert_eq!(summary["rows"], json!([[404, 1]]));
    assert_eq!(
        summary["pagination"],
        json!({"total":2,"limit":1,"offset":1,"has_more":false})
    );
    let body = get("metrics=api_calls&view=trend&duration=last_30_days")
        .send()
        .await?
        .error_for_status()?
        .bytes()
        .await?;
    let data: Value = serde_json::from_slice(&body)?;
    let row = &data["data"]["trend"]["rows"][0];
    assert_eq!(row[1], 3);
    assert_eq!(row[2], 1);
    assert_eq!(row[3].as_f64(), Some(25.0));
    Ok(())
}

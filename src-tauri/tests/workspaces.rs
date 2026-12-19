use mardchapar::storage::{Store, StoreError, Theme, WorkspaceChange};
use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};
use tempfile::tempdir;

#[tokio::test]
async fn workspace_variables_survive_reopen_and_clear_without_leaking_between_workspaces()
-> Result<(), Box<dyn std::error::Error>> {
    let directory = tempdir()?;
    let path = directory.path().join("variables.sqlite3");
    let store = Store::open(&path).await?;
    let first = store.snapshot().await?.active_workspace_id;
    let second = store
        .mutate(WorkspaceChange::Create {
            name: "Other".into(),
        })
        .await?
        .active_workspace_id;
    let original = [
        ("access_token".into(), serde_json::json!("local-fixture")),
        ("last_status".into(), serde_json::json!(200)),
        ("empty".into(), serde_json::json!("")),
    ]
    .into();
    store.save_workspace_variables(first, &original).await?;
    drop(store);

    let reopened = Store::open(&path).await?;
    assert_eq!(reopened.workspace_variables(first).await?, original);
    assert!(reopened.workspace_variables(second).await?.is_empty());
    let invalid = [("broken\nname".into(), serde_json::json!("invalid"))].into();
    assert!(matches!(
        reopened.save_workspace_variables(first, &invalid).await,
        Err(StoreError::InvalidVariables)
    ));
    assert_eq!(reopened.workspace_variables(first).await?, original);
    reopened
        .save_workspace_variables(first, &Default::default())
        .await?;
    reopened.save_workspace_variables(second, &original).await?;
    reopened
        .mutate(WorkspaceChange::Delete { id: second })
        .await?;
    assert!(matches!(
        reopened.save_workspace_variables(second, &original).await,
        Err(StoreError::MissingWorkspace)
    ));
    drop(reopened);

    let reopened = Store::open(&path).await?;
    assert!(reopened.workspace_variables(first).await?.is_empty());
    assert!(matches!(
        reopened.workspace_variables(second).await,
        Err(StoreError::MissingWorkspace)
    ));
    Ok(())
}

#[tokio::test]
async fn initializes_and_reopens_the_database() -> Result<(), Box<dyn std::error::Error>> {
    let dir = tempdir()?;
    let path = dir.path().join("data").join("workspaces.sqlite3");
    let store = Store::open(&path).await?;
    let initial = store.snapshot().await?;
    assert_eq!(initial.workspaces.len(), 1);
    assert_eq!(initial.workspaces[0].name, "Personal");
    assert_eq!(initial.theme, Theme::Dark);

    let created = store
        .mutate(WorkspaceChange::Create {
            name: " Billing API ".into(),
        })
        .await?;
    let id = created.active_workspace_id;
    assert_ne!(id, initial.active_workspace_id);
    assert_eq!(created.workspaces[1].name, "Billing API");
    store
        .mutate(WorkspaceChange::Rename {
            id,
            name: "Billing v2".into(),
        })
        .await?;
    store
        .mutate(WorkspaceChange::SetTheme {
            theme: Theme::Light,
        })
        .await?;
    drop(store);

    let reopened = Store::open(&path).await?.snapshot().await?;
    assert_eq!(reopened.active_workspace_id, id);
    assert_eq!(reopened.workspaces[1].name, "Billing v2");
    assert_eq!(
        reopened.workspaces[1].created_at,
        created.workspaces[1].created_at
    );
    assert_eq!(reopened.theme, Theme::Light);
    Ok(())
}

#[tokio::test]
async fn rejects_invalid_or_conflicting_changes_without_data_loss()
-> Result<(), Box<dyn std::error::Error>> {
    let dir = tempdir()?;
    let store = Store::open(&dir.path().join("workspaces.sqlite3")).await?;
    let initial = store.snapshot().await?;
    let id = initial.active_workspace_id;
    for name in ["".into(), " \t ".into(), "One\nTwo".into(), "✨".repeat(81)] {
        let result = store.mutate(WorkspaceChange::Create { name }).await;
        assert!(matches!(result, Err(StoreError::InvalidName)));
    }
    let result = store
        .mutate(WorkspaceChange::Create {
            name: " PERSONAL ".into(),
        })
        .await;
    assert!(matches!(result, Err(StoreError::DuplicateName)));
    let result = store.mutate(WorkspaceChange::Delete { id }).await;
    assert!(matches!(result, Err(StoreError::LastWorkspace)));
    let result = store.mutate(WorkspaceChange::Select { id: -1 }).await;
    assert!(matches!(result, Err(StoreError::MissingWorkspace)));
    let result = store
        .mutate(WorkspaceChange::Rename {
            id: -1,
            name: "Missing".into(),
        })
        .await;
    assert!(matches!(result, Err(StoreError::MissingWorkspace)));
    let result = store.mutate(WorkspaceChange::Delete { id: -1 }).await;
    assert!(matches!(result, Err(StoreError::MissingWorkspace)));
    let state = store.snapshot().await?;
    assert_eq!(state.workspaces.len(), 1);
    assert_eq!(state.active_workspace_id, id);
    assert_eq!(state.workspaces[0].name, "Personal");
    Ok(())
}

#[tokio::test]
async fn workspace_deletes_preserve_a_valid_selection() -> Result<(), Box<dyn std::error::Error>> {
    let dir = tempdir()?;
    let store = Store::open(&dir.path().join("workspaces.sqlite3")).await?;
    let original = store.snapshot().await?.active_workspace_id;
    let created = store
        .mutate(WorkspaceChange::Create {
            name: "Second".into(),
        })
        .await?;
    let second = created.active_workspace_id;
    let selected = store
        .mutate(WorkspaceChange::Select { id: original })
        .await?;
    assert_eq!(selected.active_workspace_id, original);
    store.mutate(WorkspaceChange::Select { id: second }).await?;

    let (first_delete, second_delete) = tokio::join!(
        store.mutate(WorkspaceChange::Delete { id: second }),
        store.mutate(WorkspaceChange::Delete { id: original })
    );
    assert!(matches!(
        (&first_delete, &second_delete),
        (Ok(_), Err(StoreError::LastWorkspace)) | (Err(StoreError::LastWorkspace), Ok(_))
    ));
    let remaining = store.snapshot().await?;
    assert_eq!(remaining.workspaces.len(), 1);
    assert_eq!(remaining.active_workspace_id, remaining.workspaces[0].id);
    Ok(())
}

#[tokio::test]
async fn sqlite_schema_enforces_selection_and_reports_integrity()
-> Result<(), Box<dyn std::error::Error>> {
    let dir = tempdir()?;
    let path = dir.path().join("workspaces.sqlite3");
    let _store = Store::open(&path).await?;
    let pool = SqlitePoolOptions::new()
        .connect_with(
            SqliteConnectOptions::new()
                .filename(path)
                .foreign_keys(true),
        )
        .await?;
    let result = sqlx::query("DELETE FROM workspaces WHERE id = 1")
        .execute(&pool)
        .await;
    assert!(result.is_err());
    let integrity: String = sqlx::query_scalar("PRAGMA integrity_check")
        .fetch_one(&pool)
        .await?;
    assert_eq!(integrity, "ok");
    let version: i64 =
        sqlx::query_scalar("SELECT max(version) FROM _sqlx_migrations WHERE success")
            .fetch_one(&pool)
            .await?;
    assert!(version >= 1);
    let journal: String = sqlx::query_scalar("PRAGMA journal_mode")
        .fetch_one(&pool)
        .await?;
    assert_eq!(journal, "wal");
    Ok(())
}
#[tokio::test]
async fn concurrency_limit_validates_and_survives_reopen() {
    use mardchapar::storage::{Store, StoreError, WorkspaceChange};

    let directory = tempfile::tempdir().unwrap();
    let database = directory.path().join("prefs.sqlite3");
    let store = Store::open(&database).await.unwrap();
    assert_eq!(store.snapshot().await.unwrap().max_concurrent_requests, 10);
    for limit in [0, 101] {
        assert!(matches!(
            store
                .mutate(WorkspaceChange::SetConcurrency { limit })
                .await,
            Err(StoreError::InvalidConcurrency)
        ));
    }
    store
        .mutate(WorkspaceChange::SetConcurrency { limit: 3 })
        .await
        .unwrap();
    drop(store);
    assert_eq!(
        Store::open(&database)
            .await
            .unwrap()
            .snapshot()
            .await
            .unwrap()
            .max_concurrent_requests,
        3
    );
}

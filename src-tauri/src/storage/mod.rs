mod analytics;
mod catalog;
mod collections;
mod examples;
mod inventory;
mod variables;
mod workspaces;

use std::{path::Path, time::Duration};

use sqlx::{
    SqlitePool,
    sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions, SqliteSynchronous},
};

pub use analytics::{AnalyticsDashboard, AnalyticsRange, CallTotals};
pub use collections::{
    Collection, CollectionChange, CollectionTarget, RequestTemplate, SaveRequest, SavedRequest,
};
pub use examples::{ExampleChange, ResponseExample};
pub use workspaces::{Theme, Workspace, WorkspaceChange, WorkspaceState};

static MIGRATIONS: sqlx::migrate::Migrator = sqlx::migrate!();

#[derive(Debug, thiserror::Error)]
pub enum StoreError {
    #[error("Use a workspace name of 1 to 80 characters without control characters.")]
    InvalidName,
    #[error("Maximum concurrent requests must be between 1 and 100.")]
    InvalidConcurrency,
    #[error(
        "Use valid variable names and keep workspace variables within 128 entries and 64 KiB total."
    )]
    InvalidVariables,
    #[error("That workspace name is already in use.")]
    DuplicateName,
    #[error("That workspace no longer exists.")]
    MissingWorkspace,
    #[error("Keep at least one workspace.")]
    LastWorkspace,
    #[error("Use a collection or request name of 1 to 80 characters without control characters.")]
    InvalidLibraryName,
    #[error("A collection with that name already exists in this workspace.")]
    DuplicateCollection,
    #[error("That collection is unavailable in this workspace.")]
    MissingCollection,
    #[error("That saved request is unavailable in this workspace.")]
    MissingRequest,
    #[error("{0}")]
    InvalidRequest(String),
    #[error("Could not read or write the saved request format.")]
    RequestData(#[source] serde_json::Error),
    #[error("Could not access the local workspace database.")]
    Database(#[from] sqlx::Error),
    #[error("Could not apply the database migrations. Your existing data was kept.")]
    Migration(#[from] sqlx::migrate::MigrateError),
    #[error("Could not create the local application data directory.")]
    Directory(#[from] std::io::Error),
}

pub struct Store {
    pool: SqlitePool,
}

impl Store {
    pub async fn open(path: &Path) -> Result<Self, StoreError> {
        if let Some(parent) = path
            .parent()
            .filter(|parent| !parent.as_os_str().is_empty())
        {
            tokio::fs::create_dir_all(parent).await?;
        }

        let options = SqliteConnectOptions::new()
            .filename(path)
            .create_if_missing(true)
            .foreign_keys(true)
            .journal_mode(SqliteJournalMode::Wal)
            .synchronous(SqliteSynchronous::Full)
            .busy_timeout(Duration::from_secs(5));
        let pool = SqlitePoolOptions::new()
            .max_connections(4)
            .connect_with(options)
            .await?;
        MIGRATIONS.run(&pool).await?;
        tracing::info!("local workspace storage is ready");
        Ok(Self { pool })
    }
}

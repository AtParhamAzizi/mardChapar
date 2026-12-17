use sqlx::{FromRow, QueryBuilder, Sqlite};

use super::{Store, StoreError};

#[derive(FromRow)]
pub(crate) struct CatalogCollection {
    pub id: i64,
    pub workspace_id: i64,
    pub name: String,
    pub endpoints_count: i64,
}

impl Store {
    pub(crate) async fn catalog_collections(
        &self,
        workspace_id: Option<i64>,
        search: Option<&str>,
        after: i64,
        limit: u32,
    ) -> Result<(i64, Vec<CatalogCollection>), StoreError> {
        let mut tx = self.pool.begin().await?;
        let mut count = QueryBuilder::new("SELECT COUNT(*)");
        catalog_filter(&mut count, workspace_id, search);
        let total = count.build_query_scalar().fetch_one(&mut *tx).await?;

        let mut page = QueryBuilder::new(
            "SELECT collections.id, collections.workspace_id, collections.name,
                (SELECT COUNT(*) FROM saved_requests
                 WHERE saved_requests.workspace_id = collections.workspace_id
                   AND saved_requests.collection_id = collections.id) AS endpoints_count",
        );
        catalog_filter(&mut page, workspace_id, search);
        page.push(" AND collections.id > ")
            .push_bind(after)
            .push(" ORDER BY collections.id LIMIT ")
            .push_bind(limit);
        let rows = page.build_query_as().fetch_all(&mut *tx).await?;
        tx.commit().await?;
        Ok((total, rows))
    }
}

fn catalog_filter<'args>(
    query: &mut QueryBuilder<'args, Sqlite>,
    workspace_id: Option<i64>,
    search: Option<&'args str>,
) {
    query.push(" FROM collections WHERE 1 = 1");
    if let Some(id) = workspace_id {
        query.push(" AND collections.workspace_id = ").push_bind(id);
    }
    if let Some(search) = search {
        query
            .push(" AND instr(collections.name_key, ")
            .push_bind(search)
            .push(") > 0");
    }
}

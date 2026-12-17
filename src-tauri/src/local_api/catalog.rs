use std::collections::BTreeMap;

use hyper::StatusCode;
use serde_json::json;

use crate::storage::Store;

use super::routes::{Reply, error, integer, json as reply_json, resource_id};

const SOURCE: &str = "local_collection";
const STATUS: &str = "integrated";

struct Filters {
    include_collections: bool,
    workspace_id: Option<i64>,
    search: Option<String>,
    after: i64,
    limit: u32,
}

impl Filters {
    fn parse(query: Option<&str>) -> Option<Self> {
        let mut fields = BTreeMap::new();
        for (key, value) in form_urlencoded::parse(query.unwrap_or_default().as_bytes()) {
            if !matches!(
                key.as_ref(),
                "discoverySource" | "status" | "search" | "cursor" | "limit" | "workspaceId"
            ) || fields.insert(key, value).is_some()
            {
                return None;
            }
        }
        let source_matches = match fields.get("discoverySource").map(|value| value.as_ref()) {
            None | Some(SOURCE) => true,
            Some("api_gateway_app" | "insights_project" | "infra_watcher" | "public_api") => false,
            Some(_) => return None,
        };
        let status_matches = match fields.get("status") {
            None => true,
            Some(statuses) => {
                let mut matches = false;
                for status in statuses.split(',').map(str::trim) {
                    match status {
                        STATUS => matches = true,
                        "discovered" | "archived" => {}
                        _ => return None,
                    }
                }
                matches
            }
        };
        let search = match fields.get("search").map(|value| value.trim()) {
            Some(value) if value.chars().count() > 80 || value.chars().any(char::is_control) => {
                return None;
            }
            Some(value) if !value.is_empty() => Some(value.to_lowercase()),
            _ => None,
        };
        let workspace_id = match fields.get("workspaceId") {
            Some(id) => Some(resource_id(id)?),
            None => None,
        };
        let after = match fields.get("cursor") {
            Some(cursor) => resource_id(cursor.strip_prefix("collection:")?)?,
            None => 0,
        };
        let limit = match fields.get("limit") {
            Some(limit) => integer(limit).filter(|limit| (1..=100).contains(limit))? as u32,
            None => 20,
        };
        Some(Self {
            include_collections: source_matches && status_matches,
            workspace_id,
            search,
            after,
            limit,
        })
    }
}

pub(super) async fn reply(query: Option<&str>, store: &Store) -> Reply {
    let Some(filters) = Filters::parse(query) else {
        return error(
            StatusCode::BAD_REQUEST,
            "invalidCatalogQuery",
            "Use a supported discovery source or status, a search of up to 80 characters, a positive workspace ID, a returned cursor, and a limit from 1 to 100.",
        );
    };
    let (total, mut rows) = if filters.include_collections {
        match store
            .catalog_collections(
                filters.workspace_id,
                filters.search.as_deref(),
                filters.after,
                filters.limit + 1,
            )
            .await
        {
            Ok(result) => result,
            Err(_) => {
                tracing::error!("local API catalog query failed");
                return error(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "storageUnavailable",
                    "Could not read the local API catalog.",
                );
            }
        }
    } else {
        (0, Vec::new())
    };
    let next_cursor = if rows.len() > filters.limit as usize {
        rows.pop();
        rows.last().map(|row| format!("collection:{}", row.id))
    } else {
        None
    };
    let data = rows
        .into_iter()
        .map(|row| {
            json!({
                "id": format!("collection:{}", row.id),
                "workspaceId": row.workspace_id,
                "name": row.name,
                "version": null,
                "sourceEnvironment": null,
                "systemEnvironmentId": null,
                "status": STATUS,
                "endpointsCount": row.endpoints_count,
                "discoverySource": SOURCE,
                "tags": []
            })
        })
        .collect::<Vec<_>>();
    reply_json(
        StatusCode::OK,
        &json!({"meta": {"total": total, "nextCursor": next_cursor}, "data": data}),
    )
}

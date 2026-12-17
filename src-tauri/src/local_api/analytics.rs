use hyper::StatusCode;
use serde::Serialize;
use serde_json::{Value, json};

use crate::storage::{AnalyticsRange, CallTotals, Store, StoreError};

use super::routes::{error, integer, json as reply_json, resource_id};

#[derive(Clone, Copy)]
enum Report {
    Calls,
    DailyCalls,
    ResponseStatus,
    SuccessRate,
}

struct Filters {
    report: Report,
    workspace: Option<i64>,
    range: AnalyticsRange,
    limit: usize,
    offset: usize,
}

impl Filters {
    fn parse(query: Option<&str>) -> Option<Self> {
        let mut fields = std::collections::BTreeMap::new();
        for pair in query?.split('&') {
            let (name, value) = pair.split_once('=')?;
            if !matches!(
                name,
                "resource" | "metrics" | "view" | "workspaceId" | "duration" | "limit" | "offset"
            ) || fields.insert(name, value).is_some()
            {
                return None;
            }
        }
        if fields.remove("resource")? != "workspace" {
            return None;
        }
        let report = match (
            fields.remove("metrics")?,
            fields.remove("view").unwrap_or("summary"),
        ) {
            ("api_calls", "summary") => Report::Calls,
            ("api_calls", "trend") => Report::DailyCalls,
            ("response_status", "summary") => Report::ResponseStatus,
            ("success_rate", "summary") => Report::SuccessRate,
            _ => return None,
        };
        let workspace = match fields.remove("workspaceId") {
            Some(id) => Some(resource_id(id)?),
            None => None,
        };
        let range = AnalyticsRange::parse(fields.remove("duration").unwrap_or("last_30_days"))?;
        let limit = integer(fields.remove("limit").unwrap_or("100"))?;
        let offset = usize::try_from(integer(fields.remove("offset").unwrap_or("0"))?).ok()?;
        (1..=100).contains(&limit).then_some(Self {
            report,
            workspace,
            range,
            limit: limit as usize,
            offset,
        })
    }
}

#[derive(Serialize)]
struct Column {
    name: &'static str,
    #[serde(rename = "type")]
    kind: &'static str,
}

const CALLS: Column = Column {
    name: "api_calls",
    kind: "INTEGER",
};
const ERRORS: Column = Column {
    name: "transport_errors",
    kind: "INTEGER",
};
const DURATION: Column = Column {
    name: "average_duration_ms",
    kind: "NUMBER",
};

async fn report(
    store: &Store,
    filters: &Filters,
) -> Result<(&'static [Column], Vec<Vec<Value>>), StoreError> {
    let Filters {
        workspace,
        range,
        report,
        ..
    } = *filters;
    match report {
        Report::Calls => {
            let CallTotals {
                calls,
                transport_errors,
                average_duration_ms,
                ..
            } = store.analytics_totals(workspace, range).await?;
            Ok((
                &[CALLS, ERRORS, DURATION],
                vec![vec![
                    json!(calls),
                    json!(transport_errors),
                    json!(average_duration_ms),
                ]],
            ))
        }
        Report::DailyCalls => {
            let rows = store
                .analytics_days(workspace, range)
                .await?
                .into_iter()
                .map(|day| {
                    vec![
                        json!(day.day),
                        json!(day.calls),
                        json!(day.transport_errors),
                        json!(day.average_duration_ms),
                    ]
                })
                .collect();
            Ok((
                &[
                    Column {
                        name: "date",
                        kind: "DATE",
                    },
                    CALLS,
                    ERRORS,
                    DURATION,
                ],
                rows,
            ))
        }
        Report::ResponseStatus => {
            let rows = store
                .analytics_statuses(workspace, range)
                .await?
                .into_iter()
                .map(|entry| vec![json!(entry.status), json!(entry.calls)])
                .collect();
            Ok((
                &[
                    Column {
                        name: "response_status",
                        kind: "INTEGER",
                    },
                    CALLS,
                ],
                rows,
            ))
        }
        Report::SuccessRate => {
            let totals = store.analytics_totals(workspace, range).await?;
            Ok((
                &[
                    CALLS,
                    Column {
                        name: "successful_calls",
                        kind: "INTEGER",
                    },
                    Column {
                        name: "success_rate",
                        kind: "NUMBER",
                    },
                ],
                vec![vec![
                    json!(totals.calls),
                    json!(totals.successful_calls),
                    json!(totals.success_rate()),
                ]],
            ))
        }
    }
}

pub(super) async fn reply(query: Option<&str>, store: &Store) -> super::routes::Reply {
    let Some(filters) = Filters::parse(query) else {
        return error(
            StatusCode::BAD_REQUEST,
            "invalidAnalyticsQuery",
            "Use resource=workspace with a supported metric, view, and filters.",
        );
    };
    match report(store, &filters).await {
        Ok((columns, rows)) => {
            let total = rows.len();
            let rows = rows
                .into_iter()
                .skip(filters.offset)
                .take(filters.limit)
                .collect::<Vec<_>>();
            let view = match filters.report {
                Report::DailyCalls => "trend",
                _ => "summary",
            };
            let table = json!({
                "schema": {"columns":columns}, "rows":rows,
                "pagination":{"total":total,"limit":filters.limit,"offset":filters.offset,"has_more":filters.offset.saturating_add(rows.len()) < total}
            });
            reply_json(StatusCode::OK, &json!({"data":{(view):table}}))
        }
        Err(StoreError::MissingWorkspace) => error(
            StatusCode::NOT_FOUND,
            "notFound",
            "The requested workspace was not found.",
        ),
        Err(_) => {
            tracing::error!("local API analytics query failed");
            error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "storageUnavailable",
                "Could not read local workspace analytics.",
            )
        }
    }
}

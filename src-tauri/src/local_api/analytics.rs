use hyper::StatusCode;
use serde::Serialize;
use serde_json::{Value, json};

use crate::storage::{AnalyticsRange, CallTotals, Store, StoreError};

use super::routes::{error, integer, json as reply_json, resource_id};

mod metadata;
pub(super) use metadata::reply as metadata_reply;

const RESOURCE: &str = "workspace";
const DEFAULT_VIEW: &str = "summary";

#[derive(Clone, Copy)]
enum Report {
    Calls,
    DailyCalls,
    ResponseStatus,
    SuccessRate,
}

struct View {
    name: &'static str,
    report: Report,
    columns: &'static [Column],
}

struct Metric {
    name: &'static str,
    description: &'static str,
    views: &'static [View],
}

struct Filters {
    view: &'static View,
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
        if fields.remove("resource")? != RESOURCE {
            return None;
        }
        let metric = fields.remove("metrics")?;
        let view = fields.remove("view").unwrap_or(DEFAULT_VIEW);
        let view = METRICS
            .iter()
            .find(|entry| entry.name == metric)?
            .views
            .iter()
            .find(|entry| entry.name == view)?;
        let workspace = match fields.remove("workspaceId") {
            Some(id) => Some(resource_id(id)?),
            None => None,
        };
        let range = AnalyticsRange::parse(fields.remove("duration").unwrap_or("last_30_days"))?;
        let limit = integer(fields.remove("limit").unwrap_or("100"))?;
        let offset = usize::try_from(integer(fields.remove("offset").unwrap_or("0"))?).ok()?;
        (1..=100).contains(&limit).then_some(Self {
            view,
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

const METRICS: &[Metric] = &[
    Metric {
        name: "api_calls",
        description: "Request counts, transport errors, and average duration, in total or by UTC day.",
        views: &[
            View {
                name: DEFAULT_VIEW,
                report: Report::Calls,
                columns: &[CALLS, ERRORS, DURATION],
            },
            View {
                name: "trend",
                report: Report::DailyCalls,
                columns: &[
                    Column {
                        name: "date",
                        kind: "DATE",
                    },
                    CALLS,
                    ERRORS,
                    DURATION,
                ],
            },
        ],
    },
    Metric {
        name: "response_status",
        description: "Request counts by HTTP response status, excluding transport errors.",
        views: &[View {
            name: DEFAULT_VIEW,
            report: Report::ResponseStatus,
            columns: &[
                Column {
                    name: "response_status",
                    kind: "INTEGER",
                },
                CALLS,
            ],
        }],
    },
    Metric {
        name: "success_rate",
        description: "Percentage of request attempts that returned a 2xx response.",
        views: &[View {
            name: DEFAULT_VIEW,
            report: Report::SuccessRate,
            columns: &[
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
        }],
    },
];

async fn report(store: &Store, filters: &Filters) -> Result<Vec<Vec<Value>>, StoreError> {
    let Filters {
        workspace,
        range,
        view,
        ..
    } = *filters;
    match view.report {
        Report::Calls => {
            let CallTotals {
                calls,
                transport_errors,
                average_duration_ms,
                ..
            } = store.analytics_totals(workspace, range).await?;
            Ok(vec![vec![
                json!(calls),
                json!(transport_errors),
                json!(average_duration_ms),
            ]])
        }
        Report::DailyCalls => Ok(store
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
            .collect()),
        Report::ResponseStatus => Ok(store
            .analytics_statuses(workspace, range)
            .await?
            .into_iter()
            .map(|entry| vec![json!(entry.status), json!(entry.calls)])
            .collect()),
        Report::SuccessRate => {
            let totals = store.analytics_totals(workspace, range).await?;
            Ok(vec![vec![
                json!(totals.calls),
                json!(totals.successful_calls),
                json!(totals.success_rate()),
            ]])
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
        Ok(rows) => {
            let total = rows.len();
            let rows = rows
                .into_iter()
                .skip(filters.offset)
                .take(filters.limit)
                .collect::<Vec<_>>();
            let view = filters.view.name;
            let table = json!({
                "schema": {"columns":filters.view.columns}, "rows":rows,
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

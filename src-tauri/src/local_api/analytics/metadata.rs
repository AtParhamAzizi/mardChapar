use hyper::StatusCode;
use serde_json::{Value, json};

use crate::local_api::routes::{Reply, error, json as reply_json};
use crate::storage::AnalyticsRange;

use super::{METRICS, Metric, RESOURCE};

#[derive(Default)]
struct Selection {
    resources: Option<Vec<String>>,
    metrics: Option<Vec<String>>,
    parameters: bool,
    response: bool,
}

impl Selection {
    fn parse(query: Option<&str>) -> Option<Self> {
        let mut selection = Self::default();
        let mut include_seen = false;
        for (field, value) in form_urlencoded::parse(query.unwrap_or_default().as_bytes()) {
            let values = value.split(',').map(str::trim);
            match field.as_ref() {
                "resources" if selection.resources.is_none() => {
                    selection.resources = Some(values.map(identifier).collect::<Option<_>>()?);
                }
                "metrics" if selection.metrics.is_none() => {
                    selection.metrics = Some(values.map(identifier).collect::<Option<_>>()?);
                }
                "include" if !include_seen => {
                    include_seen = true;
                    for value in values {
                        match value {
                            "parameters" => selection.parameters = true,
                            "response" => selection.response = true,
                            _ => return None,
                        }
                    }
                }
                _ => return None,
            }
        }
        Some(selection)
    }

    fn metric(&self, metric: &Metric) -> Value {
        let mut result = json!({
            "metric": metric.name,
            "description": metric.description
        });
        if self.parameters {
            result["parameters"] = json!({
                "view": {
                    "type": "ENUM",
                    "isRequired": false,
                    "allowed_values": metric.views.iter().map(|view| view.name).collect::<Vec<_>>()
                },
                "filters": {
                    "workspaceId": {"type": "INTEGER", "isRequired": false},
                    "duration": {
                        "type": "ENUM",
                        "isRequired": false,
                        "allowed_values": AnalyticsRange::SUPPORTED.map(|(name, _)| name)
                    }
                },
                "pagination": {"supported": true, "allowed_values": ["limit", "offset"]}
            });
        }
        if self.response {
            result["response"] = Value::Object(
                metric
                    .views
                    .iter()
                    .map(|view| {
                        (
                            view.name.into(),
                            json!({"schema": {"columns": view.columns}}),
                        )
                    })
                    .collect(),
            );
        }
        result
    }
}

fn identifier(value: &str) -> Option<String> {
    (!value.is_empty()
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_'))
    .then(|| value.to_owned())
}

pub(in crate::local_api) fn reply(query: Option<&str>) -> Reply {
    let Some(selection) = Selection::parse(query) else {
        return error(
            StatusCode::BAD_REQUEST,
            "invalidAnalyticsMetadataQuery",
            "Use comma-separated resources, metrics, or include (parameters, response).",
        );
    };
    let mut resources = Vec::new();
    if selection
        .resources
        .as_ref()
        .is_none_or(|names| names.iter().any(|name| name == RESOURCE))
    {
        let metrics = METRICS
            .iter()
            .filter(|metric| {
                selection
                    .metrics
                    .as_ref()
                    .is_none_or(|names| names.iter().any(|name| name == metric.name))
            })
            .map(|metric| selection.metric(metric))
            .collect::<Vec<_>>();
        if !metrics.is_empty() {
            resources.push(json!({
                "resource": RESOURCE,
                "description": "Request analytics for local workspaces.",
                "metrics": metrics
            }));
        }
    }
    reply_json(
        StatusCode::OK,
        &json!({"data": {"description": "Catalog for the local analytics API.", "resources": resources}}),
    )
}

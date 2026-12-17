# Local API reference

The mardChapar Local API lets local clients read workspace, collection, and saved request metadata, plus aggregate request analytics. It follows the API key and JSON conventions of the [Postman API reference](https://learning.postman.com/api-docs/api-reference) and uses mardChapar's local resource IDs.

## Start and authenticate

Open **Settings → Local API**, click **Start local API**, then **Show API key**. The displayed base URL contains an assigned port on `127.0.0.1` and ends in `/v1`. In the HTTP client or another local client, send the key in `X-API-Key`. Browser requests with an Origin header are rejected.

For example, from Bash paste the displayed URL and key when prompted:

```sh
read -rp 'Base URL: ' BASE_URL
read -rsp 'API key: ' API_KEY; printf '\n'
curl --noproxy 127.0.0.1 --header "X-API-Key: $API_KEY" "$BASE_URL/workspaces?limit=10"
unset API_KEY
```

The API starts disabled. Stopping it or closing mardChapar ends access. Each start generates a new key. A key grants read access to the metadata and aggregate analytics of all local workspaces.

## Endpoints

Paths are relative to the displayed base URL.

| Method and path | Fields in each item |
| --- | --- |
| `GET /workspaces` | `id`, `name`, `createdAt` |
| `GET /workspaces/{workspaceId}/collections` | `id`, `name` |
| `GET /workspaces/{workspaceId}/collections/{collectionId}/requests` | `id`, `name`, `method` |

Successful responses contain `items` sorted by ascending numeric ID, and `nextAfter`. Set `limit` to a value from 1 to 100 (default 25). Pass the last response's `nextAfter` as `after` to read the next page. A null `nextAfter` means there are no further items.

```json
{"items":[{"id":3,"name":"Local greeting","method":"GET"}],"nextAfter":null}
```

Malformed IDs or pagination return `400`; missing or invalid keys return `401`; disallowed hosts and browser origins return `403`; missing resources return `404`; and methods other than GET return `405`. Application errors include an `error` object with `code` and `message`.

Saved URLs, headers, bodies, scripts, response contents, variables and credentials are outside the API's scope. The API does not execute requests or modify the database.

## Catalog discovery services

`GET /api-catalog/discovery-services` adapts the [Postman discovered services endpoint](https://learning.postman.com/api-docs/api-reference/api-catalog/get-api-catalog-discovery-services) to saved local collections. Each collection is a service with source `local_collection` and status `integrated`. Its `endpointsCount` counts saved request templates, including multiple requests for the same URL. The catalog reads SQLite without contacting any of those URLs. It does not connect to gateways or remote discovery providers.

| Query parameter | Effect |
| --- | --- |
| `search` | Case-insensitive substring of the collection name, up to 80 characters. |
| `workspaceId` | Positive local workspace ID. Omit to search all workspaces. |
| `discoverySource` | Use `local_collection`. Recognized Postman sources (`api_gateway_app`, `insights_project`, `infra_watcher`, `public_api`) have no local matches. |
| `status` | Comma-separated values. `integrated` matches local collections; `discovered` and `archived` have no local matches. |
| `limit` | Page size from 1 to 100, default 20. |
| `cursor` | Pass the previous page's `meta.nextCursor` with the same filters. |

Results contain `data` and `meta` with `total` (all matching services before pagination) and `nextCursor` (null on the last page). Items are ordered by collection ID and include a string service ID, the local `workspaceId`, the name, status, source, and endpoint count. Version and environment fields are null, tags are empty, and discovery timestamps are omitted because saved collections do not record them. Invalid filters or cursors return `400`.

For example, append `/api-catalog/discovery-services?search=billing&limit=10` to the displayed base URL and send the regular `X-API-Key` header.

## Analytics metadata

`GET /analytics-metadata` adapts the [Postman analytics catalog](https://learning.postman.com/api-docs/api-reference/analytics/get-analytics-metadata) to local reports. It lists the available resources and metrics under `data.resources`. It requires the same `X-API-Key` header as the reports and works even when recording is off or no reports contain data.

| Query parameter | Effect |
| --- | --- |
| `resources` | Comma-separated resource names. The local catalog supports `workspace`. |
| `metrics` | Comma-separated metric names: `api_calls`, `response_status`, and `success_rate`. |
| `include` | `parameters` adds accepted views, filters, and pagination; `response` adds column names and types under `response.<view>.schema.columns`. Use both for full details. |

For example, append `/analytics-metadata?resources=workspace&metrics=api_calls&include=parameters,response` to the displayed base URL. Use the returned metric and view names to call `GET /analytics`. Filters combine, and no matches produce an empty `data.resources` list. Invalid queries, including unknown include values, return `400`.

## Request analytics

`GET /analytics` adapts the [Postman analytics reference](https://learning.postman.com/api-docs/api-reference/analytics/get-analytics-data) to local workspaces. Use the same `X-API-Key` header. For example, append `/analytics?resource=workspace&metrics=api_calls&duration=last_7_days` to the displayed base URL.

| `metrics` | `view` | Columns, in row order |
| --- | --- | --- |
| `api_calls` | `summary` | `api_calls`, `transport_errors`, `average_duration_ms` |
| `api_calls` | `trend` | `date`, `api_calls`, `transport_errors`, `average_duration_ms` |
| `response_status` | `summary` | `response_status`, `api_calls` |
| `success_rate` | `summary` | `api_calls`, `successful_calls`, `success_rate` |

Supply `resource=workspace` and one metric. The default view is `summary`. Set `workspaceId` to scope the report to one workspace; omit it to combine local workspaces. Supported durations are `last_7_days`, `last_30_days` (default), `last_180_days`, and `last_1_year` (365 days). Each includes today in UTC. Result tables appear under `data.summary` or `data.trend` with `schema.columns`, `rows`, and `pagination` (`total`, `limit`, `offset`, and `has_more`). Use a `limit` of 1–100 (default 100) and a nonnegative `offset` (default 0). Unsupported filters, metrics, or views return `400`; an unknown workspace returns `404`.

Recording is off by default. Enable it in **Analytics → Start recording** for the workspaces you want to measure. The report counts completed transport attempts, including transport failures. Success means a completed HTTP response with a 2xx status, regardless of JavaScript test results. Response status counts exclude transport errors, and daily trends omit dates without activity. Averages and success rates are null when there were no calls. Cloud account, team, and AI metrics are outside this local API.

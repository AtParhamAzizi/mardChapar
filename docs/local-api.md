# Local API reference

The mardChapar Local API lets scripts read workspace, collection, and saved request metadata. It follows the API key and JSON conventions of the [Postman API reference](https://learning.postman.com/api-docs/api-reference) and uses mardChapar's local resource IDs.

## Start and authenticate

Open **Settings → Local API**, click **Start local API**, then **Show API key**. The displayed base URL contains an assigned port on `127.0.0.1` and ends in `/v1`. In the HTTP client or another local client, send the key in `X-API-Key`. Browser requests with an Origin header are rejected.

For example, from Bash paste the displayed URL and key when prompted:

```sh
read -rp 'Base URL: ' BASE_URL
read -rsp 'API key: ' API_KEY; printf '\n'
curl --noproxy 127.0.0.1 --header "X-API-Key: $API_KEY" "$BASE_URL/workspaces?limit=10"
unset API_KEY
```

The API starts disabled. Stopping it or closing mardChapar ends access. Each start generates a new key. A key grants read access to the metadata of all local workspaces.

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

The API exposes metadata only. Saved URLs, headers, bodies, scripts, responses, variables and credentials are outside its scope. It does not execute requests or modify the database.

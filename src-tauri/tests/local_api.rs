use std::{sync::Arc, time::Duration};

use mardchapar::{
    http::{BodyMode, RequestDraft},
    local_api::LocalApi,
    storage::{CollectionTarget, RequestTemplate, SaveRequest, Store, WorkspaceChange},
};
use reqwest::{Client, StatusCode};
use serde_json::{Value, json};
use tempfile::tempdir;

async fn payload(response: reqwest::Response) -> Result<Value, Box<dyn std::error::Error>> {
    Ok(serde_json::from_slice(
        &response.error_for_status()?.bytes().await?,
    )?)
}

#[tokio::test]
async fn lists_only_scoped_metadata_with_a_valid_key() -> Result<(), Box<dyn std::error::Error>> {
    let directory = tempdir()?;
    let store = Arc::new(Store::open(&directory.path().join("db.sqlite3")).await?);
    let personal = store.snapshot().await?.active_workspace_id;
    let second = store
        .mutate(WorkspaceChange::Create {
            name: "Second".into(),
        })
        .await?
        .active_workspace_id;
    let saved = store
        .save_request(
            personal,
            SaveRequest {
                id: None,
                name: "Greeting".into(),
                target: CollectionTarget::New {
                    name: "Examples".into(),
                },
                content: RequestTemplate {
                    request: RequestDraft {
                        method: "POST".into(),
                        url: "http://localhost/private".into(),
                        body: "private content".into(),
                        body_mode: BodyMode::Text,
                        path: Vec::new(),
                        headers: Vec::new(),
                        query: Vec::new(),
                        timeout_ms: 1000,
                        http_version: Default::default(),
                        authorization: Default::default(),
                    },
                    before: "console.log('private script');".into(),
                    after: String::new(),
                },
            },
        )
        .await?;
    let api = LocalApi::default();
    assert!(api.status().await.is_none());
    let endpoint = api.start(store).await?;
    let client = Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(3))
        .build()?;
    let url = format!("{}/workspaces", endpoint.base_url);
    let get = |url: &str| {
        client
            .get(url)
            .header("X-API-Key", endpoint.api_key.as_ref())
    };
    assert_eq!(
        client.get(&url).send().await?.status(),
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        client
            .get(&url)
            .header("X-API-Key", "invalid")
            .send()
            .await?
            .status(),
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        get(&url)
            .header("Origin", "http://localhost:1234")
            .send()
            .await?
            .status(),
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        get(&url)
            .header("Host", "localhost:81")
            .send()
            .await?
            .status(),
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        client
            .post(&url)
            .header("X-API-Key", endpoint.api_key.as_ref())
            .send()
            .await?
            .status(),
        StatusCode::METHOD_NOT_ALLOWED
    );
    for query in [
        "limit=0",
        "limit=101",
        "limit=1&limit=2",
        "after=-1",
        "key=test",
    ] {
        assert_eq!(
            get(&format!("{url}?{query}")).send().await?.status(),
            StatusCode::BAD_REQUEST
        );
    }
    let first = payload(get(&format!("{url}?limit=1")).send().await?).await?;
    assert_eq!(first["nextAfter"], personal);
    assert_eq!(first["items"][0]["id"], personal);
    let last = payload(
        get(&format!("{url}?limit=1&after={personal}"))
            .send()
            .await?,
    )
    .await?;
    assert_eq!(last["items"][0]["id"], second);
    assert!(last["nextAfter"].is_null());
    let collections = payload(get(&format!("{url}/{personal}/collections")).send().await?).await?;
    assert_eq!(
        collections["items"],
        json!([{ "id": saved.collection_id, "name": "Examples" }])
    );
    let requests = payload(
        get(&format!(
            "{url}/{personal}/collections/{}/requests",
            saved.collection_id
        ))
        .send()
        .await?,
    )
    .await?;
    assert_eq!(
        requests["items"],
        json!([{ "id": saved.id, "name": "Greeting", "method": "POST" }])
    );
    assert_eq!(
        get(&format!(
            "{url}/{second}/collections/{}/requests",
            saved.collection_id
        ))
        .send()
        .await?
        .status(),
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        get(&format!("{url}/999/collections"))
            .send()
            .await?
            .status(),
        StatusCode::NOT_FOUND
    );
    Ok(())
}

#[tokio::test]
async fn rotates_key_after_stop() -> Result<(), Box<dyn std::error::Error>> {
    let directory = tempdir()?;
    let store = Arc::new(Store::open(&directory.path().join("db.sqlite3")).await?);
    let api = LocalApi::default();
    let first = api.start(Arc::clone(&store)).await?;
    let client = Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(3))
        .build()?;
    let duplicate = api.start(Arc::clone(&store)).await?;
    assert!(duplicate.api_key == first.api_key);
    api.stop().await;
    assert!(api.status().await.is_none());
    assert!(
        client
            .get(format!("{}/workspaces", first.base_url))
            .send()
            .await
            .is_err()
    );
    let second = api.start(store).await?;
    assert!(second.api_key != first.api_key);
    assert_eq!(
        client
            .get(format!("{}/workspaces", second.base_url))
            .header("X-API-Key", first.api_key.as_ref())
            .send()
            .await?
            .status(),
        StatusCode::UNAUTHORIZED
    );
    Ok(())
}

#[tokio::test]
async fn discovers_and_pages_services_from_saved_collections()
-> Result<(), Box<dyn std::error::Error>> {
    let directory = tempdir()?;
    let store = Arc::new(Store::open(&directory.path().join("db.sqlite3")).await?);
    let personal = store.snapshot().await?.active_workspace_id;
    let other = store
        .mutate(WorkspaceChange::Create {
            name: "Other".into(),
        })
        .await?
        .active_workspace_id;
    let api = LocalApi::default();
    let endpoint = api.start(Arc::clone(&store)).await?;
    let client = Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(3))
        .build()?;
    let url = format!("{}/api-catalog/discovery-services", endpoint.base_url);
    let get = |query: &str| {
        client
            .get(format!("{url}{query}"))
            .header("X-API-Key", endpoint.api_key.as_ref())
    };
    assert_eq!(
        client.get(&url).send().await?.status(),
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        get("")
            .header("Origin", "http://localhost")
            .send()
            .await?
            .status(),
        StatusCode::FORBIDDEN
    );
    let empty = json!({"meta": {"total": 0, "nextCursor": null}, "data": []});
    assert_eq!(payload(get("").send().await?).await?, empty);

    let template = |target| SaveRequest {
        id: None,
        name: "Private request name".into(),
        target,
        content: RequestTemplate {
            request: RequestDraft {
                method: "POST".into(),
                url: "https://example.invalid/private".into(),
                body: "Private body".into(),
                body_mode: BodyMode::Text,
                path: Vec::new(),
                headers: Vec::new(),
                query: Vec::new(),
                timeout_ms: 1000,
                http_version: Default::default(),
                authorization: Default::default(),
            },
            before: "console.log('private script');".into(),
            after: String::new(),
        },
    };
    let first = store
        .save_request(
            personal,
            template(CollectionTarget::New {
                name: "Équipe Billing".into(),
            }),
        )
        .await?;
    store
        .save_request(
            personal,
            template(CollectionTarget::Existing {
                id: first.collection_id,
            }),
        )
        .await?;
    let second = store
        .save_request(
            other,
            template(CollectionTarget::New {
                name: "Billing_100%".into(),
            }),
        )
        .await?;
    let first_id = format!("collection:{}", first.collection_id);
    let second_id = format!("collection:{}", second.collection_id);

    let first_page = payload(get("?search=BILLING&limit=1").send().await?).await?;
    assert_eq!(
        first_page["meta"],
        json!({"total": 2, "nextCursor": first_id})
    );
    assert_eq!(
        first_page["data"],
        json!([{
            "id": first_id, "name": "Équipe Billing", "workspaceId": personal,
            "status": "integrated", "discoverySource": "local_collection", "endpointsCount": 2,
            "version": null, "sourceEnvironment": null, "systemEnvironmentId": null, "tags": []
        }])
    );

    let cursor = first_page["meta"]["nextCursor"]
        .as_str()
        .ok_or("missing catalog cursor")?;
    let second_page = payload(
        get(&format!("?search=BILLING&limit=1&cursor={cursor}"))
            .send()
            .await?,
    )
    .await?;
    assert_eq!(second_page["meta"], json!({"total": 2, "nextCursor": null}));
    assert_eq!(second_page["data"][0]["id"], second_id);
    assert_eq!(second_page["data"][0]["endpointsCount"], 1);
    assert_eq!(second_page["data"][0]["workspaceId"], other);

    for (query, expected) in [
        ("?search=%C3%A9QUIPE".to_string(), &first_id),
        ("?search=_%31%30%30%25".to_string(), &second_id),
        (
            format!(
                "?workspaceId={other}&discoverySource=local_collection&status=discovered%2Cintegrated"
            ),
            &second_id,
        ),
    ] {
        let page = payload(get(&query).send().await?).await?;
        assert_eq!(
            page["meta"],
            json!({"total": 1, "nextCursor": null}),
            "{query}"
        );
        assert_eq!(page["data"][0]["id"], expected.as_str(), "{query}");
    }
    for query in [
        "?discoverySource=api_gateway_app",
        "?status=discovered,archived",
        "?workspaceId=999",
        "?search=%27+OR+1%3D1",
    ] {
        assert_eq!(payload(get(query).send().await?).await?, empty, "{query}");
    }
    for query in [
        "?limit=0",
        "?limit=101",
        "?limit=2&limit=2",
        "?cursor=invalid",
        "?cursor=collection%3A0",
        "?workspaceId=-1",
        "?status=integrated,",
        "?discoverySource=unknown",
        "?search=%00",
        "?after=1",
    ] {
        assert_eq!(
            get(query).send().await?.status(),
            StatusCode::BAD_REQUEST,
            "{query}"
        );
    }

    store
        .mutate(WorkspaceChange::Delete { id: personal })
        .await?;
    let remaining = payload(get("").send().await?).await?;
    assert_eq!(remaining["meta"], json!({"total": 1, "nextCursor": null}));
    assert_eq!(remaining["data"][0]["id"], second_id);
    Ok(())
}

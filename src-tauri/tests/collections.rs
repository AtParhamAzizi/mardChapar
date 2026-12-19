use mardchapar::{
    http::{
        ApiKeyLocation, Authorization, BodyMode, Field, HttpVersion, RequestDraft, RequestHeader,
    },
    storage::{
        CollectionChange, CollectionTarget, ExampleChange, RequestTemplate, SaveRequest, Store,
        StoreError, WorkspaceChange,
    },
};
use tempfile::tempdir;

fn input(target: CollectionTarget) -> SaveRequest {
    SaveRequest {
        id: None,
        name: " Local greeting ".into(),
        target,
        content: RequestTemplate {
            request: RequestDraft {
                url: "{{origin}}/greet".into(),
                method: "GET".into(),
                headers: vec![RequestHeader {
                    name: "Authorization".into(),
                    value: "Bearer {{token}}".into(),
                    disabled: false,
                }],
                path: Vec::new(),
                query: Vec::new(),
                body_mode: BodyMode::None,
                body: String::new(),
                timeout_ms: 2000,
                http_version: Default::default(),
                authorization: Default::default(),
            },
            before: "mc.setHeader('Accept', 'application/json');".into(),
            after: "mc.test('Status is 200', () => mc.response.status === 200);".into(),
        },
    }
}

fn collection(name: &str) -> CollectionTarget {
    CollectionTarget::New { name: name.into() }
}

#[tokio::test]
async fn nested_folders_round_trip_and_reject_missing_parents()
-> Result<(), Box<dyn std::error::Error>> {
    let directory = tempdir()?;
    let path = directory.path().join("workspaces.sqlite3");
    let store = Store::open(&path).await?;
    let workspace = store.snapshot().await?.active_workspace_id;
    let root = store
        .save_request(workspace, input(collection("API")))
        .await?;
    let create = |parent: Vec<String>, name: &str| CollectionChange::CreateFolder {
        id: root.collection_id,
        parent,
        name: name.into(),
    };
    assert!(
        store
            .mutate_collection(workspace, create(vec!["Routes".into()], "Read"))
            .await
            .is_err()
    );
    store
        .mutate_collection(workspace, create(vec![], "Routes"))
        .await?;
    assert!(
        store
            .mutate_collection(workspace, create(vec![], "routes"))
            .await
            .is_err()
    );
    store
        .mutate_collection(workspace, create(vec!["Routes".into()], "Read"))
        .await?;
    let folder = vec!["Routes".into(), "Read".into()];
    let mut move_request = input(CollectionTarget::Folder {
        id: root.collection_id,
        path: folder.clone(),
    });
    move_request.id = Some(root.id);
    let moved = store.save_request(workspace, move_request).await?;
    assert_eq!(moved.folder, folder);
    let document = store
        .export_collection(workspace, root.collection_id)
        .await?;
    assert!(document.contains("mardchapar-collection-v2"));
    store
        .mutate_collection(
            workspace,
            CollectionChange::Import {
                name: "API copy".into(),
                document,
            },
        )
        .await?;
    drop(store);
    let store = Store::open(&path).await?;
    let library = store.list_collections(workspace).await?;
    assert_eq!(library[1].folders[1], folder);
    assert_eq!(library[1].requests[0].folder, folder);
    Ok(())
}

#[tokio::test]
async fn collection_json_round_trips_templates_and_keeps_workspace_boundaries()
-> Result<(), Box<dyn std::error::Error>> {
    let directory = tempdir()?;
    let path = directory.path().join("workspace.sqlite3");
    let store = Store::open(&path).await?;
    let source = store.snapshot().await?.active_workspace_id;
    let target = store
        .mutate(WorkspaceChange::Create {
            name: "Recipient".into(),
        })
        .await?
        .active_workspace_id;
    let first = store
        .save_request(source, input(collection("Greetings")))
        .await?;
    let mut next = input(CollectionTarget::Existing {
        id: first.collection_id,
    });
    next.name = "Second request".into();
    next.content.before = "throw new Error('Only run on Send');".into();
    store.save_request(source, next).await?;
    let description = "Try the greeting first.\nThen run the follow-up.";
    let describe = || CollectionChange::Describe {
        id: first.collection_id,
        description: description.into(),
    };
    assert!(matches!(
        store.mutate_collection(target, describe()).await,
        Err(StoreError::MissingCollection)
    ));
    store.mutate_collection(source, describe()).await?;
    store
        .mutate_example(
            source,
            first.id,
            ExampleChange::Save {
                name: "Private response".into(),
                status: 200,
                body: "fixture example to omit".into(),
            },
        )
        .await?;
    assert!(matches!(
        store.export_collection(target, first.collection_id).await,
        Err(StoreError::MissingCollection)
    ));
    let document = store.export_collection(source, first.collection_id).await?;
    assert!(!document.contains("fixture example to omit"));
    let import = |document: String| CollectionChange::Import {
        name: "Local copy".into(),
        document,
    };
    let mut invalid: serde_json::Value = serde_json::from_str(&document)?;
    invalid["requests"][1]["content"]["request"]["url"] = "http://user:password@localhost/".into();
    assert!(matches!(
        store
            .mutate_collection(target, import(invalid.to_string()))
            .await,
        Err(StoreError::InvalidRequest(_))
    ));
    assert!(store.list_collections(target).await?.is_empty());
    assert!(matches!(
        store
            .mutate_collection(
                target,
                import(document.replace("mardchapar-collection-v1", "mardchapar-collection-v2"))
            )
            .await,
        Err(StoreError::InvalidRequest(_))
    ));
    store
        .mutate_collection(target, import(document.clone()))
        .await?;
    assert!(matches!(
        store.mutate_collection(target, import(document)).await,
        Err(StoreError::DuplicateCollection)
    ));
    drop(store);

    let store = Store::open(&path).await?;
    let collections = store.list_collections(target).await?;
    assert_eq!(collections.len(), 1);
    let copied = &collections[0];
    assert_eq!(copied.name, "Local copy");
    assert_eq!(
        store.collection_description(target, copied.id).await?,
        description
    );
    assert_eq!(
        copied
            .requests
            .iter()
            .map(|request| request.name.as_str())
            .collect::<Vec<_>>(),
        ["Local greeting", "Second request"]
    );
    assert_ne!(copied.requests[0].id, first.id);
    let reloaded = store.load_request(target, copied.requests[0].id).await?;
    assert_eq!(
        reloaded.content.request.headers[0].value,
        "Bearer {{token}}"
    );
    assert_eq!(reloaded.content.after, first.content.after);
    assert!(store.list_examples(target, reloaded.id).await?.is_empty());
    Ok(())
}

#[tokio::test]
async fn response_examples_persist_and_stay_scoped() -> Result<(), Box<dyn std::error::Error>> {
    let directory = tempdir()?;
    let path = directory.path().join("workspace.sqlite3");
    let store = Store::open(&path).await?;
    let workspace = store.snapshot().await?.active_workspace_id;
    let other = store
        .mutate(WorkspaceChange::Create {
            name: "Other".into(),
        })
        .await?
        .active_workspace_id;
    let request = store
        .save_request(workspace, input(collection("Samples")))
        .await?;
    let save = || ExampleChange::Save {
        name: "Created".into(),
        status: 201,
        body: "{\"id\":1}".into(),
    };
    assert!(matches!(
        store.mutate_example(other, request.id, save()).await,
        Err(StoreError::MissingRequest)
    ));
    store.mutate_example(workspace, request.id, save()).await?;
    drop(store);

    let store = Store::open(&path).await?;
    assert!(store.list_examples(other, request.id).await?.is_empty());
    let examples = store.list_examples(workspace, request.id).await?;
    assert_eq!(examples.len(), 1);
    let example = &examples[0];
    assert_eq!(
        (example.name.as_str(), example.status, example.body.as_str()),
        ("Created", 201, "{\"id\":1}")
    );
    assert!(matches!(
        store
            .mutate_example(other, request.id, ExampleChange::Delete { id: example.id })
            .await,
        Err(StoreError::MissingRequest)
    ));
    store
        .mutate_example(
            workspace,
            request.id,
            ExampleChange::Delete { id: example.id },
        )
        .await?;
    assert!(store.list_examples(workspace, request.id).await?.is_empty());
    Ok(())
}

#[test]
fn reads_legacy_request_templates() -> Result<(), Box<dyn std::error::Error>> {
    let saved: RequestTemplate = serde_json::from_str(
        r#"{
        "request": {"url":"http://localhost", "method":"GET", "query":[],
                    "headers":[{"name":"Accept","value":"application/json"}],
                    "bodyMode":"none", "body":"", "timeoutMs":2000},
        "before":"", "after":""
    }"#,
    )?;
    assert!(saved.request.path.is_empty());
    assert!(!saved.request.headers[0].disabled);
    assert!(matches!(saved.request.http_version, HttpVersion::Auto));
    assert!(matches!(
        saved.request.authorization,
        mardchapar::http::Authorization::None
    ));
    Ok(())
}

#[tokio::test]
async fn saves_and_reopens_request_templates() -> Result<(), Box<dyn std::error::Error>> {
    let directory = tempdir()?;
    let path = directory.path().join("workspace.sqlite3");
    let store = Store::open(&path).await?;
    let workspace = store.snapshot().await?.active_workspace_id;
    let initial = store
        .save_request(workspace, input(collection(" Learn ")))
        .await?;
    let mut change = input(CollectionTarget::Existing {
        id: initial.collection_id,
    });
    change.id = Some(initial.id);
    change.name = "Updated request".into();
    change.content.request.method = "POST".into();
    change.content.request.url = "{{origin}}/greet/:name".into();
    change.content.request.path.push(Field {
        name: "name".into(),
        value: "Ada & Bea".into(),
    });
    change.content.request.body_mode = BodyMode::Json;
    change.content.request.body = r#"{"hello":"world"}"#.into();
    change.content.request.headers[0].disabled = true;
    change.content.request.http_version = HttpVersion::Http1;
    change.content.request.authorization = mardchapar::http::Authorization::Bearer {
        token_variable: "test-token".into(),
    };
    store.save_request(workspace, change).await?;
    drop(store);

    let store = Store::open(&path).await?;
    let library = store.list_collections(workspace).await?;
    assert_eq!(library.len(), 1);
    assert_eq!(library[0].name, "Learn");
    assert_eq!(library[0].requests.len(), 1);
    assert_eq!(library[0].requests[0].method, "POST");
    let loaded = store.load_request(workspace, initial.id).await?;
    assert_eq!(loaded.name, "Updated request");
    assert_eq!(loaded.content.request.url, "{{origin}}/greet/:name");
    assert_eq!(loaded.content.request.path[0].name, "name");
    assert_eq!(loaded.content.request.path[0].value, "Ada & Bea");
    assert_eq!(loaded.content.request.body, r#"{"hello":"world"}"#);
    assert_eq!(loaded.content.request.headers[0].value, "Bearer {{token}}");
    assert!(loaded.content.request.headers[0].disabled);
    assert!(matches!(
        loaded.content.request.http_version,
        HttpVersion::Http1
    ));
    assert!(
        matches!(loaded.content.request.authorization, mardchapar::http::Authorization::Bearer { token_variable } if token_variable == "test-token")
    );
    assert_eq!(loaded.content.before, initial.content.before);
    assert_eq!(loaded.content.after, initial.content.after);
    Ok(())
}

#[tokio::test]
async fn creates_empty_collections_and_renames_them_within_a_workspace()
-> Result<(), Box<dyn std::error::Error>> {
    let directory = tempdir()?;
    let path = directory.path().join("workspace.sqlite3");
    let store = Store::open(&path).await?;
    let workspace = store.snapshot().await?.active_workspace_id;
    let other = store
        .mutate(WorkspaceChange::Create {
            name: "Other".into(),
        })
        .await?
        .active_workspace_id;
    let create = |name: &str| CollectionChange::Create { name: name.into() };
    store
        .mutate_collection(workspace, create("Examples"))
        .await?;
    store
        .mutate_collection(workspace, create("Reference"))
        .await?;
    assert!(matches!(
        store.mutate_collection(workspace, create("examples")).await,
        Err(StoreError::DuplicateCollection)
    ));
    assert!(matches!(
        store.mutate_collection(-1, create("Examples")).await,
        Err(StoreError::MissingWorkspace)
    ));
    let library = store.list_collections(workspace).await?;
    let examples = &library[0];
    assert_eq!(examples.name, "Examples");
    assert!(examples.requests.is_empty());
    let id = examples.id;
    let rename = |name: &str| CollectionChange::Rename {
        id,
        name: name.into(),
    };
    let saved = store
        .save_request(workspace, input(CollectionTarget::Existing { id }))
        .await?;
    assert!(matches!(
        store
            .mutate_collection(workspace, rename(" reference "))
            .await,
        Err(StoreError::DuplicateCollection)
    ));
    assert!(matches!(
        store.mutate_collection(other, rename("Playground")).await,
        Err(StoreError::MissingCollection)
    ));
    store
        .mutate_collection(workspace, rename(" Playground "))
        .await?;
    drop(store);

    let store = Store::open(&path).await?;
    let library = store.list_collections(workspace).await?;
    assert_eq!(library[0].name, "Playground");
    assert_eq!(library[0].id, id);
    assert_eq!(library[0].requests[0].id, saved.id);
    assert_eq!(library[1].name, "Reference");
    assert!(store.list_collections(other).await?.is_empty());
    Ok(())
}

#[tokio::test]
async fn isolates_collections_and_rolls_back_failed_saves() -> Result<(), Box<dyn std::error::Error>>
{
    let directory = tempdir()?;
    let store = Store::open(&directory.path().join("workspace.sqlite3")).await?;
    let first = store.snapshot().await?.active_workspace_id;
    let second = store
        .mutate(WorkspaceChange::Create {
            name: "Other".into(),
        })
        .await?
        .active_workspace_id;
    let saved = store
        .save_request(first, input(collection("Learn")))
        .await?;
    assert!(matches!(
        store.save_request(first, input(collection("learn"))).await,
        Err(StoreError::DuplicateCollection)
    ));
    assert!(matches!(
        store.load_request(second, saved.id).await,
        Err(StoreError::MissingRequest)
    ));
    assert!(matches!(
        store
            .save_request(
                second,
                input(CollectionTarget::Existing {
                    id: saved.collection_id
                })
            )
            .await,
        Err(StoreError::MissingCollection)
    ));
    let mut edit = input(collection("Temporary"));
    edit.id = Some(saved.id);
    assert!(matches!(
        store.save_request(second, edit).await,
        Err(StoreError::MissingRequest)
    ));
    assert!(store.list_collections(second).await?.is_empty());
    store
        .save_request(second, input(collection("Learn")))
        .await?;
    store.mutate(WorkspaceChange::Delete { id: first }).await?;
    assert!(matches!(
        store.load_request(first, saved.id).await,
        Err(StoreError::MissingRequest)
    ));
    assert!(store.list_collections(first).await?.is_empty());
    assert_eq!(store.list_collections(second).await?.len(), 1);
    Ok(())
}

#[tokio::test]
async fn refuses_common_literal_credentials_on_save() -> Result<(), Box<dyn std::error::Error>> {
    let directory = tempdir()?;
    let store = Store::open(&directory.path().join("workspace.sqlite3")).await?;
    let workspace = store.snapshot().await?.active_workspace_id;
    let mut draft = input(collection("Learn"));
    draft.content.request.headers[0].value = "Bearer sample-secret".into();
    assert!(matches!(
        store.save_request(workspace, draft).await,
        Err(StoreError::InvalidRequest(_))
    ));
    for url in [
        "http://user:sample-secret@localhost/",
        "user:sample-secret@localhost:8080/people/:id",
        "{{origin}}/greet?api%5Fkey=sample-secret",
    ] {
        let mut draft = input(collection("Learn"));
        draft.content.request.url = url.into();
        assert!(matches!(
            store.save_request(workspace, draft).await,
            Err(StoreError::InvalidRequest(_))
        ));
    }
    assert!(store.list_collections(workspace).await?.is_empty());
    Ok(())
}

#[tokio::test]
async fn saves_api_key_settings_with_a_variable_reference() -> Result<(), Box<dyn std::error::Error>>
{
    let directory = tempdir()?;
    let store = Store::open(&directory.path().join("workspace.sqlite3")).await?;
    let workspace = store.snapshot().await?.active_workspace_id;
    let make_draft = |url: &str| {
        let mut draft = input(collection("Public API"));
        draft.content.request.authorization = Authorization::ApiKey {
            name: "service_key".into(),
            value_variable: "service-key".into(),
            location: ApiKeyLocation::Query,
        };
        draft.content.request.url = url.into();
        draft
    };
    assert!(matches!(
        store
            .save_request(
                workspace,
                make_draft("{{origin}}/greet?service%5Fkey=literal-key")
            )
            .await,
        Err(StoreError::InvalidRequest(_))
    ));
    let saved = store
        .save_request(workspace, make_draft("{{origin}}/greet"))
        .await?;
    let loaded = store.load_request(workspace, saved.id).await?;
    assert!(matches!(
        loaded.content.request.authorization,
        Authorization::ApiKey { name, value_variable, location: ApiKeyLocation::Query }
            if name == "service_key" && value_variable == "service-key"
    ));
    Ok(())
}

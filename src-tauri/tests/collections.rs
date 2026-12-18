use mardchapar::{
    http::{BodyMode, Field, RequestDraft, RequestHeader},
    storage::{CollectionTarget, RequestTemplate, SaveRequest, Store, StoreError, WorkspaceChange},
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
            },
            before: "mc.setHeader('Accept', 'application/json');".into(),
            after: "mc.test('Status is 200', () => mc.response.status === 200);".into(),
        },
    }
}

fn collection(name: &str) -> CollectionTarget {
    CollectionTarget::New { name: name.into() }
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
    assert_eq!(loaded.content.before, initial.content.before);
    assert_eq!(loaded.content.after, initial.content.after);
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

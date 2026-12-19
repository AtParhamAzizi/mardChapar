use std::{
    collections::{HashMap, VecDeque},
    sync::{Arc, Mutex, MutexGuard},
    time::Instant,
};

use serde::Serialize;
use tokio::sync::watch;
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

use crate::error::{AppError, ErrorCode, Stage};

pub(crate) const DEFAULT_LIMIT: u32 = 10;
pub(crate) const MAX_LIMIT: u32 = 100;
const MAX_WAITING: usize = 32;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum ExecutionState {
    Queued,
    Running,
    Cancelling,
}

type Scope = (i64, u32);

struct Entry {
    scope: Scope,
    token: Arc<CancellationToken>,
    state: ExecutionState,
    granted: watch::Sender<Option<Instant>>,
}

struct Registry {
    entries: HashMap<Uuid, Entry>,
    queue: VecDeque<Uuid>,
    running: usize,
    limit: usize,
    closed: bool,
}

pub(crate) struct ExecutionManager {
    registry: Mutex<Registry>,
}

impl Default for ExecutionManager {
    fn default() -> Self {
        Self {
            registry: Mutex::new(Registry {
                entries: HashMap::new(),
                queue: VecDeque::new(),
                running: 0,
                limit: DEFAULT_LIMIT as usize,
                closed: false,
            }),
        }
    }
}

pub(crate) fn parse_id(value: &str) -> Result<Uuid, AppError> {
    Uuid::parse_str(value)
        .ok()
        .filter(|id| id.get_version_num() == 4 && id.hyphenated().to_string() == value)
        .ok_or_else(|| conflict("Invalid request execution identifier."))
}

fn conflict(message: &'static str) -> AppError {
    AppError::new(ErrorCode::ExecutionConflict, Stage::Queue, message)
}

impl Registry {
    fn promote(&mut self) {
        while !self.closed && self.running < self.limit {
            let Some(id) = self.queue.pop_front() else {
                break;
            };
            if let Some(entry) = self.entries.get_mut(&id) {
                entry.state = ExecutionState::Running;
                self.running += 1;
                entry.granted.send_replace(Some(Instant::now()));
            }
        }
    }

    fn cancel(&mut self, id: Uuid) -> bool {
        let Some(entry) = self.entries.get_mut(&id) else {
            return false;
        };
        entry.token.cancel();
        match entry.state {
            ExecutionState::Queued => {
                self.queue.retain(|queued| *queued != id);
                self.entries.remove(&id);
            }
            ExecutionState::Running => entry.state = ExecutionState::Cancelling,
            ExecutionState::Cancelling => {}
        }
        true
    }
}

impl ExecutionManager {
    fn lock(&self) -> MutexGuard<'_, Registry> {
        self.registry
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    pub(crate) fn set_limit(&self, limit: u32) {
        let mut registry = self.lock();
        registry.limit = limit.clamp(1, MAX_LIMIT) as usize;
        registry.promote();
    }

    pub(crate) fn register(&self, id: Uuid, scope: Scope) -> Result<Execution<'_>, AppError> {
        let mut registry = self.lock();
        if registry.closed {
            return Err(conflict("The application is shutting down."));
        }
        if registry.entries.contains_key(&id) {
            return Err(conflict("That request execution is already registered."));
        }
        if registry.queue.len() >= MAX_WAITING {
            return Err(AppError::new(
                ErrorCode::RequestQueueFull,
                Stage::Queue,
                "The request queue is full. Wait for a request to finish or increase the limit in Settings.",
            ));
        }
        let token = Arc::new(CancellationToken::new());
        let (granted, admission) = watch::channel(None);
        let queued_at = Instant::now();
        registry.entries.insert(
            id,
            Entry {
                scope,
                token: token.clone(),
                state: ExecutionState::Queued,
                granted,
            },
        );
        registry.queue.push_back(id);
        registry.promote();
        Ok(Execution {
            manager: self,
            id,
            token,
            admission,
            queued_at,
            finished: false,
        })
    }

    pub(crate) fn cancel(&self, id: Uuid, scope: Scope) -> bool {
        let mut registry = self.lock();
        if !registry
            .entries
            .get(&id)
            .is_some_and(|entry| entry.scope == scope)
        {
            return false;
        }
        registry.cancel(id)
    }

    pub(crate) fn cancel_workspace(&self, workspace_id: i64) {
        self.cancel_where(Some(workspace_id));
    }

    pub(crate) fn shutdown(&self) {
        self.cancel_where(None);
    }

    fn cancel_where(&self, workspace_id: Option<i64>) {
        let mut registry = self.lock();
        if workspace_id.is_none() {
            registry.closed = true;
        }
        let ids: Vec<_> = registry
            .entries
            .iter()
            .filter(|(_, entry)| workspace_id.is_none_or(|id| entry.scope.0 == id))
            .map(|(id, _)| *id)
            .collect();
        for id in ids {
            registry.cancel(id);
        }
    }

    fn finish(&self, id: Uuid, token: &Arc<CancellationToken>, dropped: bool) -> bool {
        let mut registry = self.lock();
        if dropped {
            token.cancel();
        }
        if registry
            .entries
            .get(&id)
            .is_some_and(|entry| Arc::ptr_eq(&entry.token, token))
        {
            if let Some(entry) = registry.entries.remove(&id) {
                if entry.state == ExecutionState::Queued {
                    registry.queue.retain(|queued| *queued != id);
                } else {
                    registry.running -= 1;
                }
            }
            registry.promote();
        }
        token.is_cancelled()
    }
}

pub(crate) struct Execution<'a> {
    manager: &'a ExecutionManager,
    id: Uuid,
    pub token: Arc<CancellationToken>,
    admission: watch::Receiver<Option<Instant>>,
    queued_at: Instant,
    finished: bool,
}

impl Execution<'_> {
    pub(crate) fn state(&self) -> ExecutionState {
        if self.admission.borrow().is_some() {
            ExecutionState::Running
        } else {
            ExecutionState::Queued
        }
    }

    pub(crate) async fn admit(&mut self) -> Result<u64, AppError> {
        let admitted = tokio::select! {
            biased;
            () = self.token.cancelled() => return Err(AppError::cancelled(Stage::Queue)),
            admitted = self.admission.wait_for(Option::is_some) => admitted,
        }
        .map_err(|_| AppError::cancelled(Stage::Queue))?;
        Ok(admitted.map_or(0, |instant| {
            instant.duration_since(self.queued_at).as_millis() as u64
        }))
    }

    pub(crate) fn finish(mut self) -> bool {
        self.finished = true;
        self.manager.finish(self.id, &self.token, false)
    }
}

impl Drop for Execution<'_> {
    fn drop(&mut self) {
        if !self.finished {
            self.manager.finish(self.id, &self.token, true);
        }
    }
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use tokio::{
        io::{AsyncReadExt, AsyncWriteExt},
        net::TcpListener,
        sync::oneshot,
    };

    use super::*;
    use crate::http::{BodyMode, HttpEngine, HttpInput};

    #[tokio::test]
    async fn bounded_fifo_queue_dynamic_limit_and_cleanup() {
        let manager = ExecutionManager::default();
        manager.set_limit(1);
        let first = manager.register(Uuid::new_v4(), (1, 1)).unwrap();
        let queued_id = Uuid::new_v4();
        let mut cancelled = manager.register(queued_id, (1, 2)).unwrap();
        assert_eq!(cancelled.state(), ExecutionState::Queued);
        assert!(!manager.cancel(queued_id, (2, 2)));
        assert_eq!(
            manager.register(queued_id, (2, 2)).err().unwrap().code,
            ErrorCode::ExecutionConflict
        );
        let mut others: Vec<_> = (1..MAX_WAITING)
            .map(|_| manager.register(Uuid::new_v4(), (2, 1)).unwrap())
            .collect();
        assert_eq!(
            manager.register(Uuid::new_v4(), (1, 2)).err().unwrap().code,
            ErrorCode::RequestQueueFull
        );
        assert!(manager.cancel(queued_id, (1, 2)));
        assert_eq!(
            cancelled.admit().await.unwrap_err().code,
            ErrorCode::RequestCancelled
        );
        let last = manager.register(Uuid::new_v4(), (2, 1)).unwrap();
        manager.set_limit(2);
        assert_eq!(others[0].state(), ExecutionState::Running);
        assert_eq!(others[1].state(), ExecutionState::Queued);
        manager.set_limit(1);
        assert!(!first.finish());
        assert_eq!(others[1].state(), ExecutionState::Queued);
        drop(others.remove(0));
        assert_eq!(others[0].state(), ExecutionState::Running);
        manager.cancel_workspace(2);
        assert!(others[0].token.is_cancelled());
        drop((others, last, cancelled));
        assert!(manager.lock().entries.is_empty());
        assert_eq!(manager.lock().running, 0);
    }

    #[tokio::test]
    async fn immediate_cancel_completion_race_and_repeated_cancel() {
        let manager = ExecutionManager::default();
        let id = Uuid::new_v4();
        let mut execution = manager.register(id, (1, 0)).unwrap();
        assert_eq!(parse_id(&id.to_string()).unwrap(), id);
        for invalid in [
            "bad",
            "00000000-0000-0000-0000-000000000000",
            &id.simple().to_string(),
        ] {
            assert_eq!(
                parse_id(invalid).unwrap_err().code,
                ErrorCode::ExecutionConflict
            );
        }
        assert!(manager.cancel(id, (1, 0)));
        assert!(manager.cancel(id, (1, 0)));
        assert_eq!(
            execution.admit().await.unwrap_err().code,
            ErrorCode::RequestCancelled
        );
        assert!(execution.finish());
        assert!(!manager.cancel(id, (1, 0)));
        for _ in 0..32 {
            let id = Uuid::new_v4();
            let execution = manager.register(id, (1, 0)).unwrap();
            std::thread::scope(|scope| {
                let cancel = scope.spawn(|| manager.cancel(id, (1, 0)));
                let finished_as_cancelled = execution.finish();
                assert_eq!(finished_as_cancelled, cancel.join().unwrap());
            });
        }
        assert!(manager.lock().entries.is_empty());
    }

    async fn fixture(
        response: &'static [u8],
        stall: bool,
    ) -> (String, oneshot::Receiver<()>, oneshot::Sender<()>) {
        let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", server.local_addr().unwrap());
        let (started, ready) = oneshot::channel();
        let (release, released) = oneshot::channel();
        tokio::spawn(async move {
            let (mut client, _) = server.accept().await.unwrap();
            let mut data = Vec::new();
            while !data.ends_with(b"\r\n\r\n") {
                data.push(client.read_u8().await.unwrap());
            }
            client.write_all(response).await.unwrap();
            let _ = started.send(());
            if stall {
                let _ = released.await;
            }
        });
        (url, ready, release)
    }

    fn request(url: &str, timeout: u64) -> HttpInput {
        serde_json::from_value(serde_json::json!({
            "request": { "method": "GET", "url": url, "headers": [], "query": [],
                "body": "", "bodyMode": "none", "timeoutMs": timeout },
            "before": "", "after": "", "variables": {}
        }))
        .unwrap()
    }

    #[tokio::test]
    async fn streaming_cancel_leaves_other_request_alive_and_skips_post_script() {
        let (slow, started, release) = fixture(
            b"HTTP/1.1 200 OK\r\nContent-Length: 20\r\n\r\npartial",
            true,
        )
        .await;
        let (fast, _, _) = fixture(
            b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n",
            false,
        )
        .await;
        let engine = HttpEngine::default();
        let manager = ExecutionManager::default();
        let id = Uuid::new_v4();
        let mut first = manager.register(id, (1, 0)).unwrap();
        let mut second = manager.register(Uuid::new_v4(), (1, 1)).unwrap();
        first.admit().await.unwrap();
        second.admit().await.unwrap();
        let mut input = request(&slow, 10_000);
        input.after = "mc.setvariable('post-script', true);".into();
        let (cancelled, normal, ()) = tokio::time::timeout(Duration::from_secs(5), async {
            tokio::join!(
                engine.run_in_workspace(1, input, &first.token),
                engine.run_in_workspace(1, request(&fast, 10_000), &second.token),
                async {
                    started.await.unwrap();
                    assert!(manager.cancel(id, (1, 0)));
                },
            )
        })
        .await
        .unwrap();
        assert!(first.finish());
        assert!(!second.finish());
        assert_eq!(cancelled.failure.unwrap().code, ErrorCode::RequestCancelled);
        assert!(cancelled.reports.is_empty());
        assert!(!cancelled.variables.contains_key("post-script"));
        assert_eq!(normal.response.unwrap().status, 404);
        assert!(normal.failure.is_none());
        let _ = release.send(());
        assert_eq!(manager.lock().running, 0);
        assert!(manager.lock().entries.is_empty());
        let (fast, _, _) = fixture(b"HTTP/1.1 204 No Content\r\n\r\n", false).await;
        assert_eq!(
            engine
                .run(request(&fast, 1000))
                .await
                .response
                .unwrap()
                .status,
            204
        );
    }

    #[tokio::test]
    async fn typed_failures_distinguish_timeout_read_validation_and_scripts() {
        let engine = HttpEngine::default();
        let (slow, _, _hold) = fixture(b"", true).await;
        let (broken, _, _) =
            fixture(b"HTTP/1.1 200 OK\r\nContent-Length: 99\r\n\r\nx", false).await;
        let cases = [
            (request(&slow, 100), ErrorCode::RequestTimeout),
            (request(&broken, 1000), ErrorCode::ResponseReadFailed),
            (
                request("file://private-marker", 1000),
                ErrorCode::InvalidUrl,
            ),
            (
                request("{{private-marker}}", 1000),
                ErrorCode::UnresolvedVariable,
            ),
        ];
        for (input, code) in cases {
            let result = engine.run(input).await;
            let wire = serde_json::to_string(&result).unwrap();
            assert_eq!(result.failure.unwrap().code, code);
            assert!(!wire.contains("private-marker"));
        }
        let mut invalid = request("http://localhost", 1000);
        invalid.request.method = "private marker".into();
        assert_eq!(
            engine.run(invalid).await.failure.unwrap().code,
            ErrorCode::InvalidMethod
        );
        let mut invalid = request("http://localhost", 1000);
        invalid.request.headers.push(crate::http::RequestHeader {
            name: "invalid key".into(),
            value: "private-marker".into(),
            disabled: false,
        });
        assert_eq!(
            engine.run(invalid).await.failure.unwrap().code,
            ErrorCode::InvalidHeader
        );
        let mut invalid = request("http://localhost", 1000);
        invalid.request.body_mode = BodyMode::Json;
        invalid.request.body = "{ private-marker".into();
        assert_eq!(
            engine.run(invalid).await.failure.unwrap().code,
            ErrorCode::InvalidJson
        );
        for (source, code) in [
            ("const = 'private-marker'", ErrorCode::ScriptSyntaxError),
            (
                "throw new Error('private-marker')",
                ErrorCode::PreRequestScriptFailed,
            ),
            ("while (true) {}", ErrorCode::ScriptTimeout),
        ] {
            let mut input = request("http://localhost", 1000);
            input.before = source.into();
            let result = engine.run(input).await;
            assert!(
                !serde_json::to_string(&result)
                    .unwrap()
                    .contains("private-marker")
            );
            assert_eq!(result.failure.unwrap().code, code);
        }
    }

    #[tokio::test]
    async fn typed_connect_and_unknown_errors_do_not_echo_the_request() {
        let unused = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = unused.local_addr().unwrap();
        drop(unused);
        let connected = HttpEngine::default()
            .run(request(
                &format!("http://{address}/?secret=private-value"),
                1000,
            ))
            .await;
        assert!(
            !serde_json::to_string(&connected)
                .unwrap()
                .contains("private-value")
        );
        assert_eq!(
            connected.failure.unwrap().code,
            ErrorCode::ConnectionRefused
        );

        let (invalid_response, _, _) = fixture(b"not an HTTP response\r\n\r\n", false).await;
        let output = HttpEngine::default()
            .run(request(&invalid_response, 1000))
            .await;
        assert_eq!(output.failure.unwrap().code, ErrorCode::UnknownError);
    }
}

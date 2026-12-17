mod analytics;
mod catalog;
mod routes;

use std::{
    convert::Infallible,
    fmt::Write,
    io,
    net::{Ipv4Addr, SocketAddrV4},
    sync::Arc,
    time::Duration,
};

use hyper::{server::conn::http1, service::service_fn};
use hyper_util::rt::TokioIo;
use serde::Serialize;
use tokio::{
    net::TcpListener,
    sync::Mutex,
    task::{JoinHandle, JoinSet},
    time::timeout,
};

use crate::storage::Store;

const MAX_CONNECTIONS: usize = 8;
const CONNECTION_TIMEOUT: Duration = Duration::from_secs(5);

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Endpoint {
    pub base_url: String,
    pub api_key: Arc<str>,
}

#[derive(Default)]
pub struct LocalApi {
    running: Mutex<Option<Running>>,
}

struct Running {
    endpoint: Endpoint,
    task: JoinHandle<()>,
}

impl Drop for Running {
    fn drop(&mut self) {
        self.task.abort();
    }
}

impl LocalApi {
    pub async fn status(&self) -> Option<Endpoint> {
        self.running
            .lock()
            .await
            .as_ref()
            .filter(|running| !running.task.is_finished())
            .map(|running| running.endpoint.clone())
    }

    pub async fn start(&self, store: Arc<Store>) -> io::Result<Endpoint> {
        let mut running = self.running.lock().await;
        if let Some(current) = running
            .as_ref()
            .filter(|current| !current.task.is_finished())
        {
            return Ok(current.endpoint.clone());
        }
        let mut random = [0; 32];
        getrandom::fill(&mut random)
            .map_err(|_| io::Error::other("Could not generate a local API key"))?;
        let mut key = String::with_capacity(64);
        for byte in random {
            write!(&mut key, "{byte:02x}").map_err(io::Error::other)?;
        }
        let listener = TcpListener::bind(SocketAddrV4::new(Ipv4Addr::LOCALHOST, 0)).await?;
        let authority = Arc::<str>::from(listener.local_addr()?.to_string());
        let endpoint = Endpoint {
            base_url: format!("http://{authority}/v1"),
            api_key: Arc::from(key),
        };
        let task = tokio::spawn(serve(
            listener,
            authority,
            Arc::clone(&endpoint.api_key),
            store,
        ));
        *running = Some(Running {
            endpoint: endpoint.clone(),
            task,
        });
        Ok(endpoint)
    }

    pub async fn stop(&self) {
        let mut running = self.running.lock().await;
        if let Some(mut current) = running.take() {
            current.task.abort();
            let _ = (&mut current.task).await;
        }
    }
}

async fn serve(listener: TcpListener, authority: Arc<str>, api_key: Arc<str>, store: Arc<Store>) {
    let mut clients = JoinSet::new();
    loop {
        tokio::select! {
            _ = clients.join_next(), if !clients.is_empty() => {},
            connection = listener.accept(), if clients.len() < MAX_CONNECTIONS => {
                let Ok((socket, _)) = connection else {
                    tracing::error!("local API listener closed after an accept error");
                    break;
                };
                let store = Arc::clone(&store);
                let authority = Arc::clone(&authority);
                let api_key = Arc::clone(&api_key);
                clients.spawn(async move {
                    let (authority, api_key, store) = (&*authority, &*api_key, &*store);
                    let service = service_fn(move |request| async move {
                        Ok::<_, Infallible>(routes::reply(request, authority, api_key, store).await)
                    });
                    let connection = http1::Builder::new().keep_alive(false).max_buf_size(16 * 1024)
                        .serve_connection(TokioIo::new(socket), service);
                    let _ = timeout(CONNECTION_TIMEOUT, connection).await;
                });
            }
        }
    }
}

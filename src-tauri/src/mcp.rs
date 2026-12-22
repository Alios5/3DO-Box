//! MCP server for Claude. Every tool runs in the web view, where the images and the 3D scene live:
//! this side only forwards the calls and waits for the answers.

use std::{
    collections::HashMap,
    sync::{
        Arc, Mutex,
        atomic::{AtomicU64, Ordering},
    },
    time::Duration,
};

use rmcp::{
    ErrorData, RoleServer, ServerHandler,
    model::{
        CallToolRequestParams, CallToolResponse, CallToolResult, Implementation, ListToolsResult,
        PaginatedRequestParams, ServerCapabilities, ServerConfig, Tool,
    },
    service::RequestContext,
    transport::streamable_http_server::{
        StreamableHttpServerConfig, StreamableHttpService, session::local::LocalSessionManager,
    },
};
use serde_json::{Value, json};
use tauri::{AppHandle, Emitter, State};
use tokio::sync::oneshot;

/// Also written in .mcp.json.
const PORT: u16 = 43110;
const TIMEOUT: Duration = Duration::from_secs(60);
const INSTRUCTIONS: &str = include_str!("../../src/instructions.md");
const TOOLS: &str = include_str!("../../src/tools.json");

pub struct Bridge {
    pending: Arc<Mutex<HashMap<u64, oneshot::Sender<Value>>>>,
    url: Result<String, String>,
}

impl Bridge {
    pub fn start(app: AppHandle) -> Self {
        let pending = Arc::default();
        let handler = Handler {
            app,
            pending: Arc::clone(&pending),
            next_id: Arc::default(),
        };
        let url = serve(handler).map_err(|e| format!("Port {PORT} indisponible : {e}"));
        Self { pending, url }
    }
}

fn serve(handler: Handler) -> std::io::Result<String> {
    let listener = std::net::TcpListener::bind(("127.0.0.1", PORT))?;
    listener.set_nonblocking(true)?;
    // Web pages always send an Origin; refusing them all keeps any open site from driving the app.
    let config = StreamableHttpServerConfig::default().enforce_origin_validation();
    let service = StreamableHttpService::new(
        move || Ok(handler.clone()),
        Arc::new(LocalSessionManager::default()),
        config,
    );
    tauri::async_runtime::spawn(async move {
        let listener = tokio::net::TcpListener::from_std(listener)?;
        axum::serve(listener, axum::Router::new().nest_service("/mcp", service)).await
    });
    Ok(format!("http://127.0.0.1:{PORT}/mcp"))
}

#[tauri::command]
pub fn mcp_url(bridge: State<'_, Bridge>) -> Result<String, String> {
    bridge.url.clone()
}

#[tauri::command]
pub fn mcp_reply(bridge: State<'_, Bridge>, id: u64, result: Value) {
    if let Some(reply) = bridge.pending.lock().unwrap().remove(&id) {
        let _ = reply.send(result);
    }
}

#[derive(Clone)]
struct Handler {
    app: AppHandle,
    pending: Arc<Mutex<HashMap<u64, oneshot::Sender<Value>>>>,
    next_id: Arc<AtomicU64>,
}

impl ServerHandler for Handler {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build())
            .with_server_info(Implementation::new("3do-box", env!("CARGO_PKG_VERSION")))
            .with_instructions(INSTRUCTIONS)
    }

    async fn list_tools(
        &self,
        _: Option<PaginatedRequestParams>,
        _: RequestContext<RoleServer>,
    ) -> Result<ListToolsResult, ErrorData> {
        let tools: Vec<Tool> = serde_json::from_str(TOOLS).map_err(internal)?;
        Ok(ListToolsResult::with_all_items(tools))
    }

    async fn call_tool(
        &self,
        request: CallToolRequestParams,
        _: RequestContext<RoleServer>,
    ) -> Result<CallToolResponse, ErrorData> {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let (sender, receiver) = oneshot::channel();
        self.pending.lock().unwrap().insert(id, sender);
        let call = json!({ "id": id, "tool": request.name, "args": request.arguments.unwrap_or_default() });
        self.app.emit("mcp-call", call).map_err(internal)?;
        let answer = tokio::time::timeout(TIMEOUT, receiver).await;
        self.pending.lock().unwrap().remove(&id);
        let Ok(Ok(value)) = answer else {
            return Err(internal(
                "3DO-Box n'a pas répondu en 60 s : vérifie que sa fenêtre est ouverte",
            ));
        };
        Ok(serde_json::from_value::<CallToolResult>(value)
            .map_err(internal)?
            .into())
    }
}

fn internal(e: impl ToString) -> ErrorData {
    ErrorData::internal_error(e.to_string(), None)
}

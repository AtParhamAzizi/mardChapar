mod commands;
pub mod error;
mod executions;
pub mod http;
#[cfg(target_os = "linux")]
mod linux_display;
pub mod local_api;
pub mod storage;

use tauri::Manager;

pub fn run() -> tauri::Result<()> {
    let _ = tracing_subscriber::fmt()
        .with_max_level(tracing::Level::INFO)
        .with_writer(std::io::stderr)
        .try_init();

    #[cfg(target_os = "linux")]
    linux_display::configure_backend();

    tauri::Builder::default()
        .setup(|app| {
            let path = app.path().app_local_data_dir()?.join("mardchapar.sqlite3");
            app.manage(commands::DesktopState::new(path));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::workspace_state,
            commands::mutate_workspace,
            commands::workspace_variables,
            commands::save_workspace_variables,
            commands::send_http,
            commands::send_http_execution,
            commands::cancel_http,
            commands::clear_session_cookies,
            commands::curl_snippet,
            commands::code_snippet,
            commands::list_collections,
            commands::mutate_collection,
            commands::collection_description,
            commands::export_collection,
            commands::load_request,
            commands::save_request,
            commands::list_examples,
            commands::mutate_example,
            commands::local_api,
            commands::workspace_analytics,
        ])
        .build(tauri::generate_context!())?
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                app.state::<commands::DesktopState>().shutdown_requests();
            }
        });
    Ok(())
}

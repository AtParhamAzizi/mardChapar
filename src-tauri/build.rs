fn main() {
    println!("cargo:rerun-if-changed=migrations");
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "workspace_state",
            "mutate_workspace",
            "workspace_variables",
            "save_workspace_variables",
            "send_http",
            "send_http_execution",
            "cancel_http",
            "clear_session_cookies",
            "curl_snippet",
            "code_snippet",
            "list_collections",
            "mutate_collection",
            "collection_description",
            "export_collection",
            "load_request",
            "save_request",
            "list_examples",
            "mutate_example",
            "local_api",
            "workspace_analytics",
        ]),
    ))
    .expect("could not generate the Tauri build configuration");
}

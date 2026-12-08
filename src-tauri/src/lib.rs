// The native audio engine and VST3 hosting are desktop-only: the Android build
// makes its sound in the webview, exactly as the browser build does.
#[cfg(desktop)]
pub mod audio;
pub mod localfile;
pub mod projectfile;
#[cfg(desktop)]
pub mod vst3;

/// The native half of Chord Composer on Android: files only.
///
/// The frontend asks `isDesktopShell()` before touching any engine command, so
/// none of the `vst3_*` commands are registered here.
#[cfg(mobile)]
#[tauri::mobile_entry_point]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .invoke_handler(tauri::generate_handler![
            projectfile::project_list,
            projectfile::project_read,
            projectfile::project_write,
            projectfile::project_exists,
            projectfile::project_remove,
            projectfile::project_modified_ms,
            localfile::file_read_text,
            localfile::file_read_bytes,
            localfile::file_exists,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

/// The native half of Chord Composer.
///
/// The webview keeps making its own sound through Web Audio; everything here is
/// additive, so a build with no plugins installed behaves exactly like the
/// browser build.
#[cfg(desktop)]
pub fn run() {
    let app = tauri::Builder::default()
        .manage(vst3::Vst3State::default())
        // The native save/open dialogs. The browser build uses the File System Access
        // API for the same job; see `src/engine/projectFile.ts`.
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            projectfile::project_read,
            projectfile::project_write,
            projectfile::project_exists,
            projectfile::project_remove,
            projectfile::project_modified_ms,
            localfile::file_read_text,
            localfile::file_read_bytes,
            localfile::file_exists,
            audio::audio_output_devices,
            vst3::vst3_set_output_device,
            vst3::vst3_set_buffer_size,
            vst3::vst3_set_headroom,
            vst3::vst3_list,
            vst3::vst3_scan,
            vst3::vst3_load,
            vst3::vst3_unload,
            vst3::vst3_schedule,
            vst3::vst3_list_params,
            vst3::vst3_list_cc,
            vst3::vst3_automate,
            vst3::vst3_set_target,
            vst3::vst3_learn_cc,
            vst3::vst3_set_transport,
            vst3::vst3_hold,
            vst3::vst3_release,
            vst3::vst3_sync,
            vst3::vst3_set_volume,
            vst3::vst3_stop,
            vst3::vst3_stop_all,
            vst3::vst3_reset_all,
            vst3::vst3_is_loaded,
            vst3::vst3_peak_level,
            vst3::vst3_audio_health,
            vst3::vst3_get_state,
            vst3::vst3_set_state,
            vst3::vst3_latency,
            vst3::vst3_has_editor,
            vst3::vst3_open_editor,
            vst3::vst3_close_editor,
            vst3::vst3_editor_is_open,
        ])
        .build(tauri::generate_context!())
        .expect("error while running tauri application");

    // Built and run in two steps only so that quitting has somewhere to hang
    // teardown off. Plugins are not the webview's to clean up: their editors
    // are native windows of this process and their DLLs outlive the page, so
    // without this a quit leaves a frozen editor on screen with nothing left
    // pumping its messages.
    app.run(|app, event| {
        // Not `Exit`: this fires while the event loop is still running, which
        // is what detaching an editor and terminating a plugin both need.
        if matches!(event, tauri::RunEvent::ExitRequested { .. }) {
            use tauri::Manager as _;

            // Called directly, not through `run_on_main_thread`: this closure
            // already runs on the main thread, and marshalling onto it from
            // here would wait for a turn that never comes.
            app.state::<vst3::Vst3State>().shutdown();
        }
    });
}

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(target_os = "linux")]
mod linux_launch;

fn main() {
    #[cfg(target_os = "linux")]
    if let Err(error) = linux_launch::use_host_desktop_environment() {
        eprintln!("mardChapar could not restart with host GTK settings: {error}");
        std::process::exit(1);
    }

    if let Err(error) = mardchapar::run() {
        eprintln!("mardChapar could not open its desktop window: {error}");
        std::process::exit(1);
    }
}

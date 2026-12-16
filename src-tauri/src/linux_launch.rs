use std::{
    env, io,
    os::unix::process::CommandExt,
    path::{Path, PathBuf},
    process::Command,
};

const DESKTOP_PATHS: &[&str] = &[
    "GTK_PATH",
    "GTK_EXE_PREFIX",
    "GTK_DATA_PREFIX",
    "GTK_IM_MODULE_FILE",
    "GDK_PIXBUF_MODULE_FILE",
    "GIO_MODULE_DIR",
    "GIO_EXTRA_MODULES",
    "GSETTINGS_SCHEMA_DIR",
    "XDG_DATA_DIRS",
];

pub(super) fn use_host_desktop_environment() -> io::Result<()> {
    let roots = snap_roots();
    let mut overrides = Vec::new();

    for &key in DESKTOP_PATHS {
        let Some(value) = env::var_os(key) else {
            continue;
        };
        let host_paths: Vec<_> = env::split_paths(&value)
            .filter(|path| !roots.iter().any(|root| path.starts_with(root)))
            .collect();
        let host_value = env::join_paths(&host_paths).map_err(io::Error::other)?;
        if host_value != value {
            overrides.push((key, (!host_value.is_empty()).then_some(host_value)));
        }
    }

    if overrides.is_empty() {
        return Ok(());
    }

    let mut command = Command::new(env::current_exe()?);
    command.args(env::args_os().skip(1));
    for (key, value) in overrides {
        if let Some(value) = value {
            command.env(key, value);
        } else {
            command.env_remove(key);
        }
    }
    Err(command.exec())
}

fn snap_roots() -> Vec<PathBuf> {
    let mut roots = vec![PathBuf::from("/snap"), PathBuf::from("/var/lib/snapd/snap")];
    for key in ["HOME", "SNAP_REAL_HOME"] {
        if let Some(home) = env::var_os(key).filter(|home| Path::new(home).is_absolute()) {
            roots.push(Path::new(&home).join("snap"));
        }
    }
    roots
}

use std::env;

use gtk::{gdk, gio::SettingsSchemaSource};

pub(super) fn configure_backend() {
    if env::var_os("GDK_BACKEND").is_some()
        || !env::var_os("DISPLAY").is_some_and(|display| !display.is_empty())
    {
        return;
    }

    if SettingsSchemaSource::default().is_some_and(|source| has_incompatible_font_settings(&source))
    {
        tracing::warn!("GTK font settings are incomplete; using X11 for this launch");
        gdk::set_allowed_backends("x11");
    }
}

fn has_incompatible_font_settings(source: &SettingsSchemaSource) -> bool {
    if let Some(interface) = source.lookup("org.gnome.desktop.interface", true)
        && interface.has_key("font-antialiasing")
    {
        return !interface.has_key("font-hinting") || !interface.has_key("font-rgba-order");
    }

    source
        .lookup("org.gnome.settings-daemon.plugins.xsettings", true)
        .is_some_and(|legacy| {
            ["antialiasing", "hinting", "rgba-order"]
                .iter()
                .any(|key| !legacy.has_key(key))
        })
}

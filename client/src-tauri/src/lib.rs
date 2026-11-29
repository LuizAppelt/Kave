use tauri::{
  menu::{Menu, MenuItem, PredefinedMenuItem},
  tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
  Emitter, Manager, WindowEvent,
};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  let builder = tauri::Builder::default();

  #[cfg(desktop)]
  let builder = builder.plugin(tauri_plugin_global_shortcut::Builder::new().build());

  builder
    .setup(|app| {
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }

      #[cfg(desktop)]
      {
        let show_i = MenuItem::with_id(app, "show", "Abrir Kave", true, None::<&str>)?;
        let mute_i = MenuItem::with_id(
          app,
          "toggle_mute",
          "Mutar / Desmutar Microfone",
          true,
          None::<&str>,
        )?;
        let deafen_i = MenuItem::with_id(
          app,
          "toggle_deafen",
          "Ensurdecer / Reativar Áudio",
          true,
          None::<&str>,
        )?;
        let sep = PredefinedMenuItem::separator(app)?;
        let quit_i = MenuItem::with_id(app, "quit", "Sair do Kave", true, None::<&str>)?;

        let menu = Menu::with_items(app, &[&show_i, &mute_i, &deafen_i, &sep, &quit_i])?;

        let mut tray_builder = TrayIconBuilder::with_id("kave-tray")
          .tooltip("Kave")
          .menu(&menu)
          .show_menu_on_left_click(false)
          .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => {
              if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
              }
            }
            "toggle_mute" => {
              let _ = app.emit("tray-toggle-mute", ());
            }
            "toggle_deafen" => {
              let _ = app.emit("tray-toggle-deafen", ());
            }
            "quit" => {
              app.exit(0);
            }
            _ => {}
          })
          .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
              button: MouseButton::Left,
              button_state: MouseButtonState::Up,
              ..
            } = event
            {
              let app = tray.app_handle();
              if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
              }
            }
          });

        if let Some(icon) = app.default_window_icon() {
          tray_builder = tray_builder.icon(icon.clone());
        }

        tray_builder.build(app)?;
      }

      Ok(())
    })
    .on_window_event(|window, event| {
      if let WindowEvent::CloseRequested { api, .. } = event {
        api.prevent_close();
        let _ = window.hide();
      }
    })
    .run(tauri::generate_context!())
    .expect("error while building tauri application");
}

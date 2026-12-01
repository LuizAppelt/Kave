use std::{
  io::{Read, Write},
  net::TcpListener,
  sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
  },
  time::{Duration, Instant},
};

use serde::Serialize;
use tauri::{
  menu::{Menu, MenuItem, PredefinedMenuItem},
  tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
  Emitter, Manager, WindowEvent,
};
use tauri_plugin_opener::OpenerExt;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct OAuthCallbackPayload {
  code: String,
  redirect_uri: String,
}

fn percent_encode(input: &str) -> String {
  let mut out = String::with_capacity(input.len() * 2);
  for b in input.bytes() {
    match b {
      b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
        out.push(b as char);
      }
      _ => {
        out.push_str(&format!("%{:02X}", b));
      }
    }
  }
  out
}

fn percent_decode(input: &str) -> String {
  let bytes = input.as_bytes();
  let mut out = Vec::with_capacity(bytes.len());
  let mut i = 0;
  while i < bytes.len() {
    if bytes[i] == b'+' {
      out.push(b' ');
      i += 1;
    } else if bytes[i] == b'%' && i + 2 < bytes.len() {
      if let Ok(hex) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
        if let Ok(val) = u8::from_str_radix(hex, 16) {
          out.push(val);
          i += 3;
          continue;
        }
      }
      out.push(bytes[i]);
      i += 1;
    } else {
      out.push(bytes[i]);
      i += 1;
    }
  }
  String::from_utf8_lossy(&out).into_owned()
}

fn extract_query_param(query: &str, key: &str) -> Option<String> {
  for pair in query.split('&') {
    let mut parts = pair.splitn(2, '=');
    let k = parts.next().unwrap_or("");
    let v = parts.next().unwrap_or("");
    if k == key {
      return Some(percent_decode(v));
    }
  }
  None
}

fn focus_main_window(app: &tauri::AppHandle) {
  if let Some(window) = app.get_webview_window("main") {
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
  }
}

/// RFC 8252 Desktop OAuth 2.0 Loopback Flow:
/// Binds an ephemeral 127.0.0.1:0 listener, opens Google Sign-In in the system browser
/// with PKCE S256, waits for the single /callback redirect, and returns the auth code.
#[tauri::command]
async fn start_oauth_loopback(
  app: tauri::AppHandle,
  client_id: String,
  code_challenge: String,
  state: String,
) -> Result<OAuthCallbackPayload, String> {
  let clean_client_id = client_id.trim().to_string();
  if clean_client_id.is_empty() {
    return Err("Client ID do Google não configurado.".to_string());
  }

  let listener = TcpListener::bind("127.0.0.1:0")
    .map_err(|e| format!("Falha ao iniciar callback local: {}", e))?;
  let port = listener
    .local_addr()
    .map_err(|e| format!("Falha ao obter porta local: {}", e))?
    .port();
  let redirect_uri = format!("http://127.0.0.1:{}/callback", port);

  let auth_url = format!(
    "https://accounts.google.com/o/oauth2/v2/auth?client_id={}&redirect_uri={}&response_type=code&scope={}&code_challenge={}&code_challenge_method=S256&state={}&prompt=select_account",
    percent_encode(&clean_client_id),
    percent_encode(&redirect_uri),
    percent_encode("openid email profile"),
    percent_encode(&code_challenge),
    percent_encode(&state),
  );

  app
    .opener()
    .open_url(&auth_url, None::<&str>)
    .map_err(|e| format!("Não foi possível abrir o navegador: {}", e))?;

  let expected_state = state;
  let redirect_uri_clone = redirect_uri.clone();
  let app_handle = app.clone();

  tauri::async_runtime::spawn_blocking(move || {
    listener
      .set_nonblocking(true)
      .map_err(|e| format!("Erro no socket loopback: {}", e))?;

    let deadline = Instant::now() + Duration::from_secs(180);

    loop {
      if Instant::now() >= deadline {
        return Err("Tempo limite de login excedido. Tente novamente.".to_string());
      }

      match listener.accept() {
        Ok((mut stream, _addr)) => {
          let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
          let mut buf = [0u8; 4096];
          let n = stream.read(&mut buf).unwrap_or(0);
          let request = String::from_utf8_lossy(&buf[..n]);
          let first_line = request.lines().next().unwrap_or("");
          let path_and_query = first_line.split_whitespace().nth(1).unwrap_or("");

          if !path_and_query.starts_with("/callback") {
            let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n");
            continue;
          }

          let query = path_and_query.splitn(2, '?').nth(1).unwrap_or("");
          let err_param = extract_query_param(query, "error");
          let returned_state = extract_query_param(query, "state").unwrap_or_default();
          let code = extract_query_param(query, "code");

          let (html, result) = if let Some(err) = err_param {
            (
              "<html><body style=\"font-family:sans-serif;background:#0e0f12;color:#f4f4f5;display:flex;align-items:center;justify-content:center;height:100vh;margin:0\"><div style=\"text-align:center\"><h2>Login cancelado</h2><p>Você pode fechar esta aba e voltar para o Kave.</p></div></body></html>",
              Err(format!("Login cancelado ou recusado ({}).", err)),
            )
          } else if returned_state != expected_state {
            (
              "<html><body style=\"font-family:sans-serif;background:#0e0f12;color:#f4f4f5;display:flex;align-items:center;justify-content:center;height:100vh;margin:0\"><div style=\"text-align:center\"><h2>Erro de segurança (state)</h2><p>Feche esta aba e tente entrar novamente no Kave.</p></div></body></html>",
              Err("Falha na validação de segurança OAuth (state inválido).".to_string()),
            )
          } else if let Some(valid_code) = code.filter(|c| !c.is_empty()) {
            (
              "<html><body style=\"font-family:sans-serif;background:#0e0f12;color:#f4f4f5;display:flex;align-items:center;justify-content:center;height:100vh;margin:0\"><div style=\"text-align:center\"><h2>Login concluído!</h2><p>Você já pode fechar esta aba e voltar para o Kave.</p></div></body></html>",
              Ok(OAuthCallbackPayload {
                code: valid_code,
                redirect_uri: redirect_uri_clone,
              }),
            )
          } else {
            (
              "<html><body style=\"font-family:sans-serif;background:#0e0f12;color:#f4f4f5;display:flex;align-items:center;justify-content:center;height:100vh;margin:0\"><div style=\"text-align:center\"><h2>Código ausente</h2><p>Feche esta aba e tente novamente no Kave.</p></div></body></html>",
              Err("Código de autorização do Google não recebido.".to_string()),
            )
          };

          let response = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            html.len(),
            html
          );
          let _ = stream.write_all(response.as_bytes());
          let _ = stream.flush();

          focus_main_window(&app_handle);
          return result;
        }
        Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
          std::thread::sleep(Duration::from_millis(50));
        }
        Err(e) => {
          return Err(format!("Erro ao aguardar callback OAuth: {}", e));
        }
      }
    }
  })
  .await
  .map_err(|e| format!("Erro interno no fluxo OAuth: {}", e))?
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  let tray_created = Arc::new(AtomicBool::new(false));
  let tray_created_setup = Arc::clone(&tray_created);
  let tray_created_close = Arc::clone(&tray_created);

  let builder = tauri::Builder::default()
    .plugin(tauri_plugin_opener::init())
    .invoke_handler(tauri::generate_handler![start_oauth_loopback]);

  #[cfg(desktop)]
  let builder = builder
    .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
      focus_main_window(app);
    }))
    .plugin(tauri_plugin_global_shortcut::Builder::new().build());

  let app = builder
    .setup(move |app| {
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }

      #[cfg(desktop)]
      {
        let tray_result = (|| -> tauri::Result<()> {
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
              "show" => focus_main_window(app),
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
                focus_main_window(tray.app_handle());
              }
            });

          if let Some(icon) = app.default_window_icon() {
            tray_builder = tray_builder.icon(icon.clone());
          }

          tray_builder.build(app)?;
          Ok(())
        })();

        if tray_result.is_ok() {
          tray_created_setup.store(true, Ordering::SeqCst);
        } else {
          log::warn!("System tray unavailable; window close will exit normally.");
        }
      }

      Ok(())
    })
    .on_window_event(move |window, event| {
      if let WindowEvent::CloseRequested { api, .. } = event {
        if tray_created_close.load(Ordering::SeqCst) {
          api.prevent_close();
          let _ = window.hide();
        }
      }
    })
    .build(tauri::generate_context!())
    .expect("error while building tauri application");

  app.run(|app_handle, event| {
    #[cfg(target_os = "macos")]
    if let tauri::RunEvent::Reopen { .. } = event {
      focus_main_window(app_handle);
    }
    let _ = (app_handle, event);
  });
}

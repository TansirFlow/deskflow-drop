use crate::alerts::{format_alert, webhook_payload, AlertEvent};
use crate::config::AlertSettings;
use lettre::message::header::ContentType;
use lettre::message::Mailbox;
use lettre::transport::smtp::authentication::Credentials;
use lettre::{AsyncSmtpTransport, AsyncTransport, Message, Tokio1Executor};
use serde_json::{json, Value};
use std::time::Duration;
use tauri::AppHandle;
use tauri_plugin_notification::NotificationExt;

pub async fn send_event(app: &AppHandle, settings: &AlertSettings, event: &AlertEvent) -> Value {
    if event.kind != "test" && !settings.enabled {
        return json!({ "skipped": true });
    }
    let (title, body, message) = format_alert(event);
    let system = send_system(app, settings, &title, &body);
    let webhook = send_webhook(settings, event, &message).await;
    let smtp = send_smtp(settings, &title, &body).await;
    json!({ "system": system, "webhook": webhook, "smtp": smtp })
}

fn send_system(app: &AppHandle, settings: &AlertSettings, title: &str, body: &str) -> Value {
    if !settings.channels.system {
        return json!({ "ok": true, "skipped": true });
    }
    match app.notification().builder().title(title).body(body).show() {
        Ok(()) => json!({ "ok": true, "skipped": false }),
        Err(error) => json!({ "ok": false, "skipped": false, "error": error.to_string() }),
    }
}

pub fn notify_file_received(app: &AppHandle, filename: &str, size: u64) {
    let body = format!("已收到 {filename}（{}）\n点击打开 DeskFlow Drop", format_size(size));
    if let Err(error) = app
        .notification()
        .builder()
        .title("文件接收完成")
        .body(body)
        .show()
    {
        eprintln!("接收通知发送失败：{error}");
    }
}

fn format_size(bytes: u64) -> String {
    const UNITS: [&str; 4] = ["B", "KB", "MB", "GB"];
    let mut value = bytes as f64;
    let mut unit = 0;
    while value >= 1024.0 && unit < UNITS.len() - 1 {
        value /= 1024.0;
        unit += 1;
    }
    if unit == 0 {
        format!("{bytes} B")
    } else {
        format!("{value:.2} {}", UNITS[unit])
    }
}

async fn send_webhook(settings: &AlertSettings, event: &AlertEvent, message: &str) -> Value {
    let channel = &settings.channels.webhook;
    if !channel.enabled || channel.url.is_empty() {
        return json!({ "ok": true, "skipped": true });
    }
    let client = match reqwest::Client::builder().timeout(Duration::from_secs(10)).build() {
        Ok(client) => client,
        Err(error) => return json!({ "ok": false, "skipped": false, "error": error.to_string() }),
    };
    match client.post(&channel.url).json(&webhook_payload(event, message)).send().await {
        Ok(response) if response.status().is_success() => json!({ "ok": true, "skipped": false }),
        Ok(response) => json!({
            "ok": false,
            "skipped": false,
            "error": format!("Webhook 返回 HTTP {}", response.status().as_u16())
        }),
        Err(error) => json!({ "ok": false, "skipped": false, "error": error.to_string() }),
    }
}

async fn send_smtp(settings: &AlertSettings, title: &str, body: &str) -> Value {
    let smtp = &settings.channels.smtp;
    if !smtp.enabled || smtp.host.is_empty() || smtp.to.is_empty() {
        return json!({ "ok": true, "skipped": true });
    }
    let from_text = if !smtp.from.is_empty() {
        smtp.from.clone()
    } else if !smtp.user.is_empty() {
        smtp.user.clone()
    } else {
        smtp.to.split([',', ';']).next().unwrap_or("").trim().to_string()
    };
    let from: Mailbox = match from_text.parse() {
        Ok(mailbox) => mailbox,
        Err(error) => return json!({ "ok": false, "skipped": false, "error": format!("发件人地址无效：{error}") }),
    };
    let mut builder = Message::builder().from(from).subject(title).header(ContentType::TEXT_PLAIN);
    let mut recipients = 0;
    for part in smtp.to.split([',', ';']) {
        let text = part.trim();
        if text.is_empty() {
            continue;
        }
        match text.parse::<Mailbox>() {
            Ok(mailbox) => {
                builder = builder.to(mailbox);
                recipients += 1;
            }
            Err(error) => {
                return json!({ "ok": false, "skipped": false, "error": format!("收件人地址无效：{error}") });
            }
        }
    }
    if recipients == 0 {
        return json!({ "ok": false, "skipped": false, "error": "收件人地址无效" });
    }
    let email = match builder.body(body.to_string()) {
        Ok(email) => email,
        Err(error) => return json!({ "ok": false, "skipped": false, "error": error.to_string() }),
    };
    let transport = if smtp.secure {
        match AsyncSmtpTransport::<Tokio1Executor>::relay(&smtp.host) {
            Ok(builder) => builder.port(smtp.port),
            Err(error) => return json!({ "ok": false, "skipped": false, "error": error.to_string() }),
        }
    } else {
        AsyncSmtpTransport::<Tokio1Executor>::builder_dangerous(&smtp.host).port(smtp.port)
    };
    let mut transport = transport.timeout(Some(Duration::from_secs(15)));
    if !smtp.user.is_empty() {
        transport = transport.credentials(Credentials::new(smtp.user.clone(), smtp.password.clone()));
    }
    match transport.build().send(email).await {
        Ok(_) => json!({ "ok": true, "skipped": false }),
        Err(error) => json!({ "ok": false, "skipped": false, "error": error.to_string() }),
    }
}

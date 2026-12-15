use crate::clipboard::{content_url, parent_display_path, IncomingClipboard, IncomingEntry};
use crate::network::NetworkService;
use axum::body::Body;
use axum::http::{header, HeaderMap, Method, StatusCode, Uri};
use axum::response::{IntoResponse, Response};
use futures_util::StreamExt;
use std::net::SocketAddr;

const DAV_PREFIX: &str = "dav";

pub async fn handle(
    network: NetworkService,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
    remote: SocketAddr,
) -> Response {
    if !remote.ip().is_loopback() {
        return text_response(StatusCode::FORBIDDEN, "forbidden");
    }
    let token = network.dav_token().to_string();
    let prefix = format!("/{DAV_PREFIX}/{token}");
    let raw_path = uri.path();
    if raw_path != prefix && !raw_path.starts_with(&format!("{prefix}/")) {
        return text_response(StatusCode::NOT_FOUND, "not found");
    }
    let encoded_relative = raw_path.strip_prefix(&prefix).unwrap_or("").trim_start_matches('/');
    let mut segments: Vec<String> = Vec::new();
    if !encoded_relative.is_empty() {
        for raw_segment in encoded_relative.split('/') {
            if raw_segment.is_empty() {
                continue;
            }
            let Some(decoded) = percent_decode(raw_segment) else {
                return text_response(StatusCode::BAD_REQUEST, "invalid path");
            };
            if decoded == "." || decoded == ".." || decoded.contains('/') || decoded.contains('\0') {
                return text_response(StatusCode::BAD_REQUEST, "invalid path");
            }
            segments.push(decoded);
        }
    }
    let relative_path = segments.join("/");

    match method.as_str() {
        "OPTIONS" => options_response(),
        "PROPFIND" => propfind_response(&network, &prefix, &relative_path, &headers),
        "GET" | "HEAD" => get_response(&network, &relative_path, method.as_str() == "HEAD", &headers).await,
        _ => {
            let mut response = text_response(StatusCode::METHOD_NOT_ALLOWED, "method not allowed");
            response
                .headers_mut()
                .insert(header::ALLOW, header::HeaderValue::from_static("OPTIONS, GET, HEAD, PROPFIND"));
            response
        }
    }
}

fn options_response() -> Response {
    let mut response = Response::new(Body::empty());
    *response.status_mut() = StatusCode::OK;
    let headers = response.headers_mut();
    headers.insert(header::HeaderName::from_static("dav"), header::HeaderValue::from_static("1, 2"));
    headers.insert(
        header::HeaderName::from_static("ms-author-via"),
        header::HeaderValue::from_static("DAV"),
    );
    headers.insert(
        header::ALLOW,
        header::HeaderValue::from_static("OPTIONS, GET, HEAD, PROPFIND"),
    );
    headers.insert(header::CONTENT_LENGTH, header::HeaderValue::from_static("0"));
    response
}

fn propfind_response(
    network: &NetworkService,
    prefix: &str,
    relative_path: &str,
    headers: &HeaderMap,
) -> Response {
    let Some(incoming) = network.incoming_clipboard() else {
        return text_response(StatusCode::NOT_FOUND, "not found");
    };
    let is_root = relative_path.is_empty();
    let entry = if is_root {
        None
    } else {
        incoming
            .entries
            .iter()
            .find(|item| item.display_path == relative_path)
            .cloned()
    };
    if !is_root && entry.is_none() {
        return text_response(StatusCode::NOT_FOUND, "not found");
    }
    let is_dir = is_root || entry.as_ref().map(|item| item.is_dir).unwrap_or(false);
    let depth = headers
        .get("depth")
        .and_then(|value| value.to_str().ok())
        .map(|value| value.trim().to_ascii_lowercase())
        .unwrap_or_else(|| "infinity".to_string());
    let include_children = is_dir && depth != "0";

    let mut nodes: Vec<DavNode> = Vec::new();
    nodes.push(DavNode {
        path: relative_path.to_string(),
        display_name: if is_root {
            "clipboard".to_string()
        } else {
            relative_path.rsplit('/').next().unwrap_or("clipboard").to_string()
        },
        is_dir,
        size: entry.as_ref().map(|item| item.size).unwrap_or(0),
        modified_ms: entry
            .as_ref()
            .map(|item| item.modified_ms)
            .filter(|value| *value > 0)
            .unwrap_or_else(crate::clipboard::now_millis),
    });
    if include_children {
        let children: Vec<&IncomingEntry> = incoming
            .entries
            .iter()
            .filter(|item| {
                if relative_path.is_empty() {
                    parent_display_path(&item.display_path).is_empty()
                } else if depth == "infinity" {
                    item.display_path.starts_with(&format!("{relative_path}/"))
                } else {
                    parent_display_path(&item.display_path) == relative_path
                }
            })
            .collect();
        for child in children {
            nodes.push(DavNode {
                path: child.display_path.clone(),
                display_name: child
                    .display_path
                    .rsplit('/')
                    .next()
                    .unwrap_or(&child.display_path)
                    .to_string(),
                is_dir: child.is_dir,
                size: child.size,
                modified_ms: child.modified_ms,
            });
        }
    }

    let mut xml = String::from(
        "<?xml version=\"1.0\" encoding=\"utf-8\"?>\n<D:multistatus xmlns:D=\"DAV:\">\n",
    );
    for node in &nodes {
        let href = node_href(prefix, &node.path, node.is_dir);
        xml.push_str("<D:response><D:href>");
        xml.push_str(&xml_escape(&href));
        xml.push_str("</D:href><D:propstat><D:prop>");
        if node.is_dir {
            xml.push_str("<D:resourcetype><D:collection/></D:resourcetype>");
        } else {
            xml.push_str("<D:resourcetype/>");
            xml.push_str(&format!("<D:getcontentlength>{}</D:getcontentlength>", node.size));
        }
        xml.push_str(&format!(
            "<D:getlastmodified>{}</D:getlastmodified><D:displayname>{}</D:displayname>",
            format_http_date(node.modified_ms),
            xml_escape(&node.display_name)
        ));
        xml.push_str("</D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>\n");
    }
    xml.push_str("</D:multistatus>");
    let mut response = Response::new(Body::from(xml));
    *response.status_mut() = StatusCode::MULTI_STATUS;
    response.headers_mut().insert(
        header::CONTENT_TYPE,
        header::HeaderValue::from_static("application/xml; charset=utf-8"),
    );
    response
}

async fn get_response(
    network: &NetworkService,
    relative_path: &str,
    head_only: bool,
    headers: &HeaderMap,
) -> Response {
    let Some(incoming) = network.incoming_clipboard() else {
        return text_response(StatusCode::NOT_FOUND, "not found");
    };
    let Some(entry) = incoming
        .entries
        .iter()
        .find(|item| item.display_path == relative_path)
    else {
        return text_response(StatusCode::NOT_FOUND, "not found");
    };
    if entry.is_dir {
        return text_response(StatusCode::METHOD_NOT_ALLOWED, "is a directory");
    }
    let upstream_url = content_url(&incoming, entry.index);
    let method = if head_only {
        reqwest::Method::HEAD
    } else {
        reqwest::Method::GET
    };
    let mut request = network
        .http_client
        .request(method, upstream_url)
        .header("Authorization", format!("Bearer {}", incoming.source_code));
    if let Some(range) = headers.get(header::RANGE).and_then(|value| value.to_str().ok()) {
        request = request.header("Range", range);
    }
    let response = match request.send().await {
        Ok(response) => response,
        Err(error) => {
            return text_response(
                StatusCode::BAD_GATEWAY,
                &format!("无法从源设备读取文件：{error}"),
            );
        }
    };
    let status = StatusCode::from_u16(response.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
    let mut builder = Response::builder().status(status);
    for name in [
        header::CONTENT_LENGTH,
        header::CONTENT_RANGE,
        header::ACCEPT_RANGES,
        header::CONTENT_TYPE,
    ] {
        if let Some(value) = response.headers().get(&name) {
            builder = builder.header(name, value);
        }
    }
    if head_only {
        return builder.body(Body::empty()).unwrap_or_else(|_| {
            text_response(StatusCode::BAD_GATEWAY, "upstream response error")
        });
    }
    let stream = response.bytes_stream().map(|item| {
        item.map_err(|error| std::io::Error::new(std::io::ErrorKind::Other, error.to_string()))
    });
    builder
        .body(Body::from_stream(stream))
        .unwrap_or_else(|_| text_response(StatusCode::BAD_GATEWAY, "upstream response error"))
}

struct DavNode {
    path: String,
    display_name: String,
    is_dir: bool,
    size: u64,
    modified_ms: u64,
}

fn node_href(prefix: &str, path: &str, is_dir: bool) -> String {
    let mut href = format!("{prefix}/");
    if !path.is_empty() {
        let encoded: Vec<String> = path
            .split('/')
            .map(percent_encode)
            .collect();
        href.push_str(&encoded.join("/"));
        if is_dir {
            href.push('/');
        }
    }
    href
}

fn text_response(status: StatusCode, text: &str) -> Response {
    (
        status,
        [(header::CONTENT_TYPE, "text/plain; charset=utf-8")],
        text.to_string(),
    )
        .into_response()
}

fn percent_encode(input: &str) -> String {
    let mut output = String::new();
    for byte in input.as_bytes() {
        let character = *byte as char;
        if character.is_ascii_alphanumeric() || matches!(character, '-' | '.' | '_' | '~') {
            output.push(character);
        } else {
            output.push_str(&format!("%{byte:02X}"));
        }
    }
    output
}

fn percent_decode(input: &str) -> Option<String> {
    let bytes = input.as_bytes();
    let mut output = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' {
            if index + 2 >= bytes.len() {
                return None;
            }
            let high = hex_value(bytes[index + 1])?;
            let low = hex_value(bytes[index + 2])?;
            output.push((high << 4) | low);
            index += 3;
        } else {
            output.push(bytes[index]);
            index += 1;
        }
    }
    String::from_utf8(output).ok()
}

fn hex_value(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        b'A'..=b'F' => Some(byte - b'A' + 10),
        _ => None,
    }
}

fn xml_escape(input: &str) -> String {
    input
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

fn format_http_date(millis: u64) -> String {
    let seconds = millis / 1000;
    let days = (seconds / 86_400) as i64;
    let remainder = seconds % 86_400;
    let hour = remainder / 3600;
    let minute = (remainder % 3600) / 60;
    let second = remainder % 60;
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let day_of_era = z - era * 146_097;
    let year_of_era =
        (day_of_era - day_of_era / 1460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let year = year_of_era + era * 400;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let month_prime = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * month_prime + 2) / 5 + 1;
    let month = month_prime + if month_prime < 10 { 3 } else { -9 };
    let year = year + if month <= 2 { 1 } else { 0 };
    let weekdays = ["Thu", "Fri", "Sat", "Sun", "Mon", "Tue", "Wed"];
    let months = [
        "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
    ];
    let weekday = weekdays[(days.rem_euclid(7)) as usize];
    let month_name = months[((month - 1).clamp(0, 11)) as usize];
    format!(
        "{weekday}, {day:02} {month_name} {year} {hour:02}:{minute:02}:{second:02} GMT"
    )
}

#[allow(dead_code)]
fn _keep_incoming_type_reference(_incoming: &IncomingClipboard) {}

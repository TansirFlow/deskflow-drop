use std::path::{Path, PathBuf};
use unicode_normalization::UnicodeNormalization;

const MAX_FILENAME_BYTES: usize = 180;
const WINDOWS_RESERVED: [&str; 22] = [
    "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
    "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];

pub fn make_pairing_code() -> String {
    let bytes: [u8; 10] = rand::random();
    bytes.iter().map(|byte| format!("{byte:02X}")).collect()
}

fn truncate_utf8(text: &str, max_bytes: usize) -> String {
    if text.len() <= max_bytes {
        return text.to_string();
    }
    let mut result = String::new();
    let mut bytes = 0;
    for character in text.chars() {
        let size = character.len_utf8();
        if bytes + size > max_bytes {
            break;
        }
        result.push(character);
        bytes += size;
    }
    result
}

fn is_reserved(name: &str) -> bool {
    let upper = name.split('.').next().unwrap_or(name).to_ascii_uppercase();
    WINDOWS_RESERVED.contains(&upper.as_str())
}

pub fn safe_filename(input: &str) -> String {
    let normalized: String = input.nfc().collect();
    let mut name = String::new();
    for character in normalized.chars() {
        if matches!(character, '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|')
            || character.is_control()
        {
            name.push('_');
        } else {
            name.push(character);
        }
    }
    let name = name.trim_matches(|character: char| character.is_whitespace() || character == '.');
    let mut name = if name.is_empty() { "download".to_string() } else { name.to_string() };
    if is_reserved(&name) {
        name = format!("_{name}");
    }
    if name.len() > MAX_FILENAME_BYTES {
        let extension = Path::new(&name)
            .extension()
            .and_then(|value| value.to_str())
            .map(|value| format!(".{value}"))
            .filter(|value| value.len() <= 24)
            .unwrap_or_default();
        let stem_limit = MAX_FILENAME_BYTES.saturating_sub(extension.len()).max(1);
        let stem_source = if extension.is_empty() { name.as_str() } else { &name[..name.len() - extension.len()] };
        let mut stem = truncate_utf8(stem_source, stem_limit);
        stem = stem.trim_end_matches(|character: char| character.is_whitespace() || character == '.').to_string();
        if stem.is_empty() {
            stem = "download".to_string();
        }
        name = format!("{stem}{extension}");
        if is_reserved(&name) {
            name = format!("_{name}");
        }
    }
    name
}

pub fn expand_home(value: &str) -> String {
    let text = value.trim();
    if text == "~" {
        return home_dir().unwrap_or_default();
    }
    if text.starts_with("~/") || text.starts_with("~\\") {
        if let Some(home) = home_dir() {
            return Path::new(&home).join(&text[2..]).to_string_lossy().to_string();
        }
    }
    text.to_string()
}

pub fn home_dir() -> Option<String> {
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(|value| value.to_string_lossy().to_string())
}

pub fn is_path_inside(parent: &Path, child: &Path) -> bool {
    let parent = absolute(parent);
    let child = absolute(child);
    child == parent || child.starts_with(&parent)
}

fn absolute(path: &Path) -> PathBuf {
    if path.is_absolute() {
        lexical_normalize(path)
    } else {
        std::env::current_dir()
            .map(|cwd| lexical_normalize(&cwd.join(path)))
            .unwrap_or_else(|_| path.to_path_buf())
    }
}

fn lexical_normalize(path: &Path) -> PathBuf {
    let mut result = PathBuf::new();
    for component in path.components() {
        match component {
            std::path::Component::ParentDir => {
                result.pop();
            }
            std::path::Component::CurDir => {}
            other => result.push(other.as_os_str()),
        }
    }
    result
}

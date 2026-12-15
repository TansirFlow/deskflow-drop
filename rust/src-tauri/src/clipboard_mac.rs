use crate::clipboard::IncomingClipboard;
use objc2::rc::Retained;
use objc2::runtime::{AnyClass, AnyObject, ProtocolObject};
use objc2::ClassType;
use objc2_app_kit::{NSPasteboard, NSPasteboardURLReadingFileURLsOnlyKey, NSPasteboardWriting};
use objc2_foundation::{NSArray, NSDictionary, NSNumber, NSString, NSURL};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

struct MountState {
    url: String,
    dir: PathBuf,
}

static MOUNT_STATE: Mutex<Option<MountState>> = Mutex::new(None);

pub fn change_token() -> u64 {
    let pasteboard = NSPasteboard::generalPasteboard();
    pasteboard.changeCount().max(0) as u64
}

pub fn read_file_paths() -> Option<Vec<PathBuf>> {
    let pasteboard = NSPasteboard::generalPasteboard();
    let types = pasteboard.types()?;
    let has_file_url = types.iter().any(|kind| {
        let name = kind.to_string();
        name == "public.file-url" || name == "NSFilenamesPboardType" || name == "NSURLPboardType"
    });
    if !has_file_url {
        return None;
    }
    let key: &NSString = unsafe { NSPasteboardURLReadingFileURLsOnlyKey };
    let yes = NSNumber::numberWithBool(true);
    let value: &AnyObject = &yes;
    let options: Retained<NSDictionary<NSString, AnyObject>> = NSDictionary::from_slices(&[key], &[value]);
    let class: &AnyClass = NSURL::class();
    let classes = NSArray::from_slice(&[class]);
    let objects = unsafe { pasteboard.readObjectsForClasses_options(&classes, Some(&options)) }?;
    let mut paths: Vec<PathBuf> = Vec::new();
    for object in objects.iter() {
        let Ok(url) = object.downcast::<NSURL>() else {
            continue;
        };
        if let Some(path) = url.path() {
            let text = path.to_string();
            if !text.is_empty() {
                paths.push(PathBuf::from(text));
            }
        }
    }
    if paths.is_empty() {
        None
    } else {
        Some(paths)
    }
}

fn write_file_paths(paths: &[PathBuf]) -> Result<(), String> {
    if paths.is_empty() {
        return Ok(());
    }
    let pasteboard = NSPasteboard::generalPasteboard();
    pasteboard.clearContents();
    let mut urls: Vec<Retained<NSURL>> = Vec::with_capacity(paths.len());
    for path in paths {
        let text = NSString::from_str(&path.to_string_lossy());
        urls.push(NSURL::fileURLWithPath(&text));
    }
    let objects: Vec<Retained<ProtocolObject<dyn NSPasteboardWriting>>> = urls
        .iter()
        .map(|url| ProtocolObject::from_retained(url.clone()))
        .collect();
    let array = NSArray::from_retained_slice(&objects);
    if !pasteboard.writeObjects(&array) {
        return Err("写入系统剪贴板失败".to_string());
    }
    Ok(())
}

fn run_command_timeout(program: &str, args: &[&str], timeout: Duration) -> bool {
    let Ok(mut child) = Command::new(program)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
    else {
        return false;
    };
    let start = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) => return status.success(),
            Ok(None) => {
                if start.elapsed() >= timeout {
                    let _ = child.kill();
                    let _ = child.wait();
                    return false;
                }
                std::thread::sleep(Duration::from_millis(30));
            }
            Err(_) => return false,
        }
    }
}

fn is_mounted(mount_dir: &Path) -> bool {
    let Ok(output) = Command::new("/sbin/mount").output() else {
        return false;
    };
    let needle = mount_dir.to_string_lossy();
    String::from_utf8_lossy(&output.stdout)
        .lines()
        .any(|line| line.contains(" on ") && line.contains(&*needle))
}

fn ensure_mount(mount_dir: &Path, port: u16, dav_token: &str) -> Result<(), String> {
    let url = format!("http://127.0.0.1:{port}/dav/{dav_token}/");
    {
        let state = MOUNT_STATE.lock().unwrap();
        if let Some(existing) = state.as_ref() {
            if existing.url == url && existing.dir == mount_dir && is_mounted(mount_dir) {
                return Ok(());
            }
        }
    }
    std::fs::create_dir_all(mount_dir).map_err(|error| format!("创建剪贴板挂载目录失败：{error}"))?;
    let mount_text = mount_dir.to_string_lossy().to_string();
    if is_mounted(mount_dir) {
        let _ = run_command_timeout("/sbin/umount", &[&mount_text], Duration::from_millis(1500));
    }
    let mounted = run_command_timeout(
        "/sbin/mount_webdav",
        &["-S", "-o", "nobrowse", &url, &mount_text],
        Duration::from_secs(8),
    );
    if !mounted {
        if is_mounted(mount_dir) {
            let _ = run_command_timeout("/sbin/umount", &[&mount_text], Duration::from_millis(1000));
        }
        let retried = run_command_timeout(
            "/sbin/mount_webdav",
            &["-S", "-o", "nobrowse", &url, &mount_text],
            Duration::from_secs(8),
        );
        if !retried {
            return Err("挂载剪贴板文件系统失败".to_string());
        }
    }
    let mut state = MOUNT_STATE.lock().unwrap();
    *state = Some(MountState {
        url,
        dir: mount_dir.to_path_buf(),
    });
    Ok(())
}

pub fn apply_incoming(
    incoming: &IncomingClipboard,
    mount_dir: &Path,
    port: u16,
    dav_token: &str,
) -> Result<(), String> {
    ensure_mount(mount_dir, port, dav_token)?;
    let top_level: Vec<PathBuf> = incoming
        .entries
        .iter()
        .filter(|entry| !entry.display_path.contains('/'))
        .map(|entry| {
            entry
                .display_path
                .split('/')
                .fold(mount_dir.to_path_buf(), |path, part| path.join(part))
        })
        .collect();
    write_file_paths(&top_level)
}

pub fn shutdown(mount_dir: &Path) {
    let mut state = MOUNT_STATE.lock().unwrap();
    if state.take().is_some() || is_mounted(mount_dir) {
        let path = mount_dir.to_string_lossy().to_string();
        if is_mounted(mount_dir) {
            let _ = run_command_timeout("/sbin/umount", &[&path], Duration::from_secs(3));
        }
    }
}

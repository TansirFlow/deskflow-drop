use crate::clipboard::{content_url, IncomingClipboard};
use std::io::Read;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, SyncSender};
use std::sync::{Arc, Mutex, OnceLock};
use std::thread;
use std::time::Duration;
use windows::core::{implement, ComObject, Error as WinError, Ref, Result as WinResult, BOOL};
use windows::Win32::Foundation::{
    E_FAIL, E_INVALIDARG, E_NOTIMPL, FILETIME, HGLOBAL, OLE_E_ADVISENOTSUPPORTED, S_FALSE, S_OK,
    DV_E_DVASPECT, DV_E_FORMATETC, DV_E_LINDEX, DV_E_TYMED,
};
use windows::Win32::System::Com::{
    CoInitializeEx, CoUninitialize, IAdviseSink, IDataObject, IDataObject_Impl, IEnumFORMATETC,
    IEnumFORMATETC_Impl, IEnumSTATDATA, ISequentialStream, ISequentialStream_Impl, IStream, IStream_Impl, DATADIR_GET,
    DVASPECT_CONTENT, FORMATETC, LOCKTYPE, STATFLAG, STATSTG, STGC, STGMEDIUM, STGMEDIUM_0, STGM_READ,
    STGTY_STREAM, STREAM_SEEK, STREAM_SEEK_CUR, STREAM_SEEK_END, STREAM_SEEK_SET, TYMED_HGLOBAL,
    TYMED_ISTREAM, COINIT_APARTMENTTHREADED,
};
use windows::Win32::System::DataExchange::{
    CloseClipboard, GetClipboardData, GetClipboardSequenceNumber, IsClipboardFormatAvailable,
    OpenClipboard, RegisterClipboardFormatW,
};
use windows::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE};
use windows::Win32::System::Ole::{OleInitialize, OleSetClipboard, OleUninitialize, CF_HDROP};
use windows::Win32::UI::Shell::{
    DragQueryFileW, FILEDESCRIPTORW, HDROP, CFSTR_FILECONTENTS, CFSTR_FILEDESCRIPTORW, FD_ATTRIBUTES,
    FD_FILESIZE, FD_UNICODE, FD_WRITESTIME,
};
use windows::Win32::UI::WindowsAndMessaging::{
    DispatchMessageW, PeekMessageW, TranslateMessage, MSG, PM_REMOVE,
};

#[derive(Clone, Debug)]
struct VirtualFile {
    display_path: String,
    is_dir: bool,
    size: u64,
    modified_ms: u64,
    url: String,
    code: String,
}

#[derive(Clone, Copy)]
struct FormatIds {
    descriptor: u16,
    contents: u16,
}

enum ClipCommand {
    Set(Arc<Vec<VirtualFile>>),
}

static CLIPBOARD_SENDER: OnceLock<SyncSender<ClipCommand>> = OnceLock::new();
static FORMAT_IDS: OnceLock<FormatIds> = OnceLock::new();
static CLIPBOARD_READY: AtomicBool = AtomicBool::new(false);

pub fn change_token() -> u64 {
    unsafe { GetClipboardSequenceNumber() as u64 }
}

pub fn read_file_paths() -> Option<Vec<PathBuf>> {
    unsafe {
        if IsClipboardFormatAvailable(CF_HDROP.0 as u32).is_err() {
            return None;
        }
        if OpenClipboard(None).is_err() {
            return None;
        }
        let result = (|| -> Option<Vec<PathBuf>> {
            let data = GetClipboardData(CF_HDROP.0 as u32).ok()?;
            let hdrop = HDROP(data.0);
            let count = DragQueryFileW(hdrop, u32::MAX, None);
            if count == 0 {
                return None;
            }
            let mut paths = Vec::with_capacity(count as usize);
            for index in 0..count {
                let length = DragQueryFileW(hdrop, index, None) as usize;
                if length == 0 {
                    continue;
                }
                let mut buffer = vec![0u16; length + 1];
                let copied = DragQueryFileW(hdrop, index, Some(&mut buffer[..])) as usize;
                if copied == 0 {
                    continue;
                }
                let text = String::from_utf16_lossy(&buffer[..copied.min(buffer.len())]);
                if !text.is_empty() {
                    paths.push(PathBuf::from(text));
                }
            }
            if paths.is_empty() {
                None
            } else {
                Some(paths)
            }
        })();
        let _ = CloseClipboard();
        result
    }
}

fn format_ids() -> WinResult<FormatIds> {
    if let Some(ids) = FORMAT_IDS.get() {
        return Ok(*ids);
    }
    unsafe {
        let descriptor = RegisterClipboardFormatW(CFSTR_FILEDESCRIPTORW);
        let contents = RegisterClipboardFormatW(CFSTR_FILECONTENTS);
        if descriptor == 0 || contents == 0 || descriptor > u16::MAX as u32 || contents > u16::MAX as u32 {
            return Err(WinError::from_hresult(E_FAIL));
        }
        let ids = FormatIds {
            descriptor: descriptor as u16,
            contents: contents as u16,
        };
        let _ = FORMAT_IDS.set(ids);
        Ok(ids)
    }
}

fn clipboard_thread(receiver: Receiver<ClipCommand>) {
    unsafe {
        if CoInitializeEx(None, COINIT_APARTMENTTHREADED).is_err() {
            return;
        }
        let initialized = OleInitialize(None).is_ok();
        if !initialized {
            CoUninitialize();
            return;
        }
        let mut current: Option<IDataObject> = None;
        let mut message = MSG::default();
        CLIPBOARD_READY.store(true, Ordering::Relaxed);
        loop {
            while PeekMessageW(&mut message, None, 0, 0, PM_REMOVE).as_bool() {
                let _ = TranslateMessage(&message);
                DispatchMessageW(&message);
            }
            match receiver.try_recv() {
                Ok(ClipCommand::Set(files)) => match format_ids() {
                    Ok(ids) => {
                        let object: IDataObject = ComObject::new(VirtualFileDataObject {
                            files,
                            ids,
                        })
                        .into_interface();
                        if let Err(error) = OleSetClipboard(&object) {
                            eprintln!("[clipboard] OleSetClipboard failed: {error}");
                        } else {
                            let _previous = current.replace(object);
                        }
                    }
                    Err(error) => {
                        eprintln!("[clipboard] RegisterClipboardFormat failed: {error}");
                    }
                },
                Err(mpsc::TryRecvError::Empty) => {}
                Err(mpsc::TryRecvError::Disconnected) => break,
            }
            thread::sleep(Duration::from_millis(5));
        }
        drop(current);
        OleUninitialize();
        CoUninitialize();
    }
}

fn clipboard_sender() -> &'static SyncSender<ClipCommand> {
    CLIPBOARD_SENDER.get_or_init(|| {
        let (sender, receiver) = mpsc::sync_channel::<ClipCommand>(4);
        let _ = thread::Builder::new()
            .name("dfd-clipboard".to_string())
            .spawn(move || clipboard_thread(receiver));
        sender
    })
}

pub fn apply_incoming(incoming: &IncomingClipboard) -> Result<(), String> {
    let files: Vec<VirtualFile> = incoming
        .entries
        .iter()
        .map(|entry| VirtualFile {
            display_path: entry.display_path.replace('/', "\\"),
            is_dir: entry.is_dir,
            size: entry.size,
            modified_ms: entry.modified_ms,
            url: content_url(incoming, entry.index),
            code: incoming.source_code.clone(),
        })
        .collect();
    if files.is_empty() {
        return Ok(());
    }
    let sender = clipboard_sender();
    sender
        .send(ClipCommand::Set(Arc::new(files)))
        .map_err(|_| "剪贴板线程不可用".to_string())
}

fn unix_ms_to_filetime(millis: u64) -> FILETIME {
    let ticks = millis
        .saturating_add(11_644_473_600_000)
        .saturating_mul(10_000);
    FILETIME {
        dwLowDateTime: (ticks & 0xffff_ffff) as u32,
        dwHighDateTime: (ticks >> 32) as u32,
    }
}

fn build_descriptor_global(files: &[VirtualFile]) -> WinResult<HGLOBAL> {
    unsafe {
        let descriptor_size = std::mem::size_of::<FILEDESCRIPTORW>();
        let total_size = 4 + descriptor_size * files.len();
        let handle = GlobalAlloc(GMEM_MOVEABLE, total_size)?;
        let pointer = GlobalLock(handle) as *mut u8;
        if pointer.is_null() {
            return Err(WinError::from_hresult(E_FAIL));
        }
        std::ptr::write_unaligned(pointer as *mut u32, files.len() as u32);
        let flags = (FD_UNICODE.0 as u32)
            | (FD_FILESIZE.0 as u32)
            | (FD_WRITESTIME.0 as u32)
            | (FD_ATTRIBUTES.0 as u32);
        for (index, file) in files.iter().enumerate() {
            let mut descriptor = FILEDESCRIPTORW::default();
            descriptor.dwFlags = flags;
            descriptor.dwFileAttributes = if file.is_dir { 0x10 } else { 0x80 };
            descriptor.nFileSizeHigh = (file.size >> 32) as u32;
            descriptor.nFileSizeLow = (file.size & 0xffff_ffff) as u32;
            let filetime = unix_ms_to_filetime(file.modified_ms);
            descriptor.ftLastWriteTime = filetime;
            descriptor.ftCreationTime = filetime;
            descriptor.ftLastAccessTime = filetime;
            let name: Vec<u16> = file
                .display_path
                .encode_utf16()
                .take(259)
                .collect();
            for (slot, unit) in name.iter().enumerate() {
                descriptor.cFileName[slot] = *unit;
            }
            let destination =
                pointer.add(4 + descriptor_size * index) as *mut FILEDESCRIPTORW;
            std::ptr::write_unaligned(destination, descriptor);
        }
        let _ = GlobalUnlock(handle);
        Ok(handle)
    }
}

#[implement(IDataObject)]
struct VirtualFileDataObject {
    files: Arc<Vec<VirtualFile>>,
    ids: FormatIds,
}

impl VirtualFileDataObject {
    fn is_supported(&self, format: &FORMATETC) -> bool {
        if format.ptd != std::ptr::null_mut() {
            return false;
        }
        if format.dwAspect & DVASPECT_CONTENT.0 != DVASPECT_CONTENT.0 {
            return false;
        }
        if format.cfFormat == self.ids.descriptor {
            return format.tymed & (TYMED_HGLOBAL.0 as u32) != 0
                && (format.lindex == -1 || format.lindex == 0);
        }
        if format.cfFormat == self.ids.contents {
            return format.tymed & (TYMED_ISTREAM.0 as u32) != 0
                && format.lindex >= 0
                && (format.lindex as usize) < self.files.len();
        }
        false
    }
}

impl IDataObject_Impl for VirtualFileDataObject_Impl {
    fn GetData(&self, pformatetcin: *const FORMATETC) -> WinResult<STGMEDIUM> {
        if pformatetcin.is_null() {
            return Err(WinError::from_hresult(E_INVALIDARG));
        }
        let format = unsafe { *pformatetcin };
        if !self.is_supported(&format) {
            return Err(WinError::from_hresult(DV_E_FORMATETC));
        }
        if format.cfFormat == self.ids.descriptor {
            let handle = build_descriptor_global(&self.files)?;
            return Ok(STGMEDIUM {
                tymed: TYMED_HGLOBAL.0 as u32,
                u: STGMEDIUM_0 { hGlobal: handle },
                pUnkForRelease: std::mem::ManuallyDrop::new(None),
            });
        }
        if format.cfFormat == self.ids.contents {
            let index = format.lindex as usize;
            let file = self.files[index].clone();
            let stream: IStream = ComObject::new(VirtualFileStream::new(file)).into_interface();
            return Ok(STGMEDIUM {
                tymed: TYMED_ISTREAM.0 as u32,
                u: STGMEDIUM_0 {
                    pstm: std::mem::ManuallyDrop::new(Some(stream)),
                },
                pUnkForRelease: std::mem::ManuallyDrop::new(None),
            });
        }
        Err(WinError::from_hresult(DV_E_FORMATETC))
    }

    fn GetDataHere(&self, _pformatetc: *const FORMATETC, _pmedium: *mut STGMEDIUM) -> WinResult<()> {
        Err(WinError::from_hresult(E_NOTIMPL))
    }

    fn QueryGetData(&self, pformatetc: *const FORMATETC) -> windows::core::HRESULT {
        if pformatetc.is_null() {
            return E_INVALIDARG;
        }
        let format = unsafe { *pformatetc };
        if self.is_supported(&format) {
            S_OK
        } else if format.ptd != std::ptr::null_mut() {
            DV_E_FORMATETC
        } else if format.dwAspect & DVASPECT_CONTENT.0 != DVASPECT_CONTENT.0 {
            DV_E_DVASPECT
        } else if format.cfFormat == self.ids.descriptor || format.cfFormat == self.ids.contents {
            if format.cfFormat == self.ids.contents
                && (format.lindex < 0 || (format.lindex as usize) >= self.files.len())
            {
                DV_E_LINDEX
            } else {
                DV_E_TYMED
            }
        } else {
            DV_E_FORMATETC
        }
    }

    fn GetCanonicalFormatEtc(
        &self,
        pformatectin: *const FORMATETC,
        pformatetcout: *mut FORMATETC,
    ) -> windows::core::HRESULT {
        if pformatectin.is_null() || pformatetcout.is_null() {
            return E_INVALIDARG;
        }
        unsafe {
            let mut format = *pformatectin;
            format.ptd = std::ptr::null_mut();
            *pformatetcout = format;
        }
        windows::Win32::Foundation::DATA_S_SAMEFORMATETC
    }

    fn SetData(
        &self,
        _pformatetc: *const FORMATETC,
        _pmedium: *const STGMEDIUM,
        _frelease: BOOL,
    ) -> WinResult<()> {
        Err(WinError::from_hresult(E_NOTIMPL))
    }

    fn EnumFormatEtc(&self, dwdirection: u32) -> WinResult<IEnumFORMATETC> {
        if dwdirection != DATADIR_GET.0 as u32 {
            return Err(WinError::from_hresult(E_NOTIMPL));
        }
        let mut formats = Vec::with_capacity(1 + self.files.len());
        formats.push(FORMATETC {
            cfFormat: self.ids.descriptor,
            ptd: std::ptr::null_mut(),
            dwAspect: DVASPECT_CONTENT.0,
            lindex: -1,
            tymed: TYMED_HGLOBAL.0 as u32,
        });
        for index in 0..self.files.len() {
            formats.push(FORMATETC {
                cfFormat: self.ids.contents,
                ptd: std::ptr::null_mut(),
                dwAspect: DVASPECT_CONTENT.0,
                lindex: index as i32,
                tymed: TYMED_ISTREAM.0 as u32,
            });
        }
        let enumerator = FormatEnumerator {
            formats: Arc::new(formats),
            cursor: Mutex::new(0),
        };
        Ok(ComObject::new(enumerator).into_interface())
    }

    fn DAdvise(
        &self,
        _pformatetc: *const FORMATETC,
        _advf: u32,
        _padvsink: Ref<'_, IAdviseSink>,
    ) -> WinResult<u32> {
        Err(WinError::from_hresult(OLE_E_ADVISENOTSUPPORTED))
    }

    fn DUnadvise(&self, _dwconnection: u32) -> WinResult<()> {
        Err(WinError::from_hresult(OLE_E_ADVISENOTSUPPORTED))
    }

    fn EnumDAdvise(&self) -> WinResult<IEnumSTATDATA> {
        Err(WinError::from_hresult(OLE_E_ADVISENOTSUPPORTED))
    }
}

#[implement(IEnumFORMATETC)]
struct FormatEnumerator {
    formats: Arc<Vec<FORMATETC>>,
    cursor: Mutex<usize>,
}

impl IEnumFORMATETC_Impl for FormatEnumerator_Impl {
    fn Next(&self, celt: u32, rgelt: *mut FORMATETC, pceltfetched: *mut u32) -> windows::core::HRESULT {
        if rgelt.is_null() && celt > 0 {
            return E_INVALIDARG;
        }
        let mut cursor = self.cursor.lock().unwrap();
        let mut fetched = 0u32;
        for index in 0..celt as usize {
            if *cursor >= self.formats.len() {
                break;
            }
            unsafe {
                *rgelt.add(index) = self.formats[*cursor];
            }
            *cursor += 1;
            fetched += 1;
        }
        if !pceltfetched.is_null() {
            unsafe {
                *pceltfetched = fetched;
            }
        }
        if fetched == celt {
            S_OK
        } else {
            S_FALSE
        }
    }

    fn Skip(&self, celt: u32) -> WinResult<()> {
        let mut cursor = self.cursor.lock().unwrap();
        *cursor = (*cursor + celt as usize).min(self.formats.len());
        Ok(())
    }

    fn Reset(&self) -> WinResult<()> {
        *self.cursor.lock().unwrap() = 0;
        Ok(())
    }

    fn Clone(&self) -> WinResult<IEnumFORMATETC> {
        let cursor = *self.cursor.lock().unwrap();
        let enumerator = FormatEnumerator {
            formats: self.formats.clone(),
            cursor: Mutex::new(cursor),
        };
        Ok(ComObject::new(enumerator).into_interface())
    }
}

struct StreamState {
    position: u64,
    total_size: u64,
    receiver: Option<Receiver<Result<Vec<u8>, String>>>,
    pending: Vec<u8>,
    pending_offset: usize,
    eof: bool,
    error: Option<String>,
}

impl StreamState {
    fn cancel_stream(&mut self) {
        self.receiver = None;
        self.pending.clear();
        self.pending_offset = 0;
        self.eof = false;
        self.error = None;
    }
}

#[implement(IStream)]
struct VirtualFileStream {
    file: VirtualFile,
    state: Arc<Mutex<StreamState>>,
}

impl VirtualFileStream {
    fn new(file: VirtualFile) -> Self {
        let total_size = if file.is_dir { 0 } else { file.size };
        Self {
            file,
            state: Arc::new(Mutex::new(StreamState {
                position: 0,
                total_size,
                receiver: None,
                pending: Vec::new(),
                pending_offset: 0,
                eof: false,
                error: None,
            })),
        }
    }
}

fn start_stream_worker(
    file: VirtualFile,
    offset: u64,
) -> Receiver<Result<Vec<u8>, String>> {
    let (sender, receiver) = mpsc::sync_channel::<Result<Vec<u8>, String>>(4);
    let _ = thread::Builder::new()
        .name("dfd-clipboard-stream".to_string())
        .spawn(move || {
            let result = (|| -> Result<(), String> {
                let client = reqwest::blocking::Client::builder()
                    .no_proxy()
                    .connect_timeout(Duration::from_secs(10))
                    .build()
                    .map_err(|error| error.to_string())?;
                let mut request = client
                    .get(&file.url)
                    .header("Authorization", format!("Bearer {}", file.code));
                if offset > 0 {
                    request = request.header("Range", format!("bytes={offset}-"));
                }
                let mut response = request.send().map_err(|error| error.to_string())?;
                let status = response.status();
                if !status.is_success() {
                    return Err(format!("HTTP {}", status.as_u16()));
                }
                if offset > 0 && status == reqwest::StatusCode::OK {
                    let mut remaining = offset;
                    let mut skip = [0u8; 32 * 1024];
                    while remaining > 0 {
                        let want = remaining.min(skip.len() as u64) as usize;
                        let read = response.read(&mut skip[..want]).map_err(|error| error.to_string())?;
                        if read == 0 {
                            return Err("源文件流提前结束".to_string());
                        }
                        remaining -= read as u64;
                    }
                }
                let mut buffer = vec![0u8; 128 * 1024];
                loop {
                    let read = response.read(&mut buffer).map_err(|error| error.to_string())?;
                    if read == 0 {
                        break;
                    }
                    if sender.send(Ok(buffer[..read].to_vec())).is_err() {
                        break;
                    }
                }
                Ok(())
            })();
            if let Err(error) = result {
                let _ = sender.send(Err(error));
            }
        });
    receiver
}

impl ISequentialStream_Impl for VirtualFileStream_Impl {
    fn Read(&self, pv: *mut std::ffi::c_void, cb: u32, pcbread: *mut u32) -> windows::core::HRESULT {
        if !pcbread.is_null() {
            unsafe {
                *pcbread = 0;
            }
        }
        if cb == 0 {
            return S_OK;
        }
        if pv.is_null() {
            return E_INVALIDARG;
        }
        let mut state = self.state.lock().unwrap();
        if state.position >= state.total_size {
            state.eof = true;
            return S_OK;
        }
        if state.receiver.is_none() && state.error.is_none() && !state.eof {
            state.receiver = Some(start_stream_worker(self.file.clone(), state.position));
        }
        let mut written = 0usize;
        let capacity = cb as usize;
        while written < capacity {
            if state.pending_offset < state.pending.len() {
                let available = &state.pending[state.pending_offset..];
                let take = available.len().min(capacity - written);
                unsafe {
                    std::ptr::copy_nonoverlapping(
                        available.as_ptr(),
                        (pv as *mut u8).add(written),
                        take,
                    );
                }
                state.pending_offset += take;
                state.position += take as u64;
                written += take;
                if state.pending_offset >= state.pending.len() {
                    state.pending.clear();
                    state.pending_offset = 0;
                }
                if state.position >= state.total_size {
                    state.eof = true;
                    break;
                }
                continue;
            }
            if state.eof || state.error.is_some() {
                break;
            }
            let Some(receiver) = state.receiver.as_ref() else {
                break;
            };
            match receiver.recv() {
                Ok(Ok(chunk)) => {
                    if chunk.is_empty() {
                        continue;
                    }
                    state.pending = chunk;
                    state.pending_offset = 0;
                }
                Ok(Err(error)) => {
                    state.error = Some(error);
                    state.eof = true;
                    state.receiver = None;
                    break;
                }
                Err(_) => {
                    state.eof = true;
                    state.receiver = None;
                    break;
                }
            }
        }
        if !pcbread.is_null() {
            unsafe {
                *pcbread = written as u32;
            }
        }
        if written == 0 {
            if let Some(error) = state.error.take() {
                eprintln!("[clipboard] stream read failed: {error}");
                return E_FAIL;
            }
        }
        if state.eof && written < capacity {
            return S_FALSE;
        }
        S_OK
    }

    fn Write(
        &self,
        _pv: *const std::ffi::c_void,
        _cb: u32,
        _pcbwritten: *mut u32,
    ) -> windows::core::HRESULT {
        E_NOTIMPL
    }
}

impl IStream_Impl for VirtualFileStream_Impl {
    fn Seek(
        &self,
        dlibmove: i64,
        dworigin: STREAM_SEEK,
        plibnewposition: *mut u64,
    ) -> WinResult<()> {
        let mut state = self.state.lock().unwrap();
        let base = if dworigin == STREAM_SEEK_SET {
            0i128
        } else if dworigin == STREAM_SEEK_CUR {
            state.position as i128
        } else if dworigin == STREAM_SEEK_END {
            state.total_size as i128
        } else {
            return Err(WinError::from_hresult(E_INVALIDARG));
        };
        let target = (base + dlibmove as i128).clamp(0, state.total_size as i128) as u64;
        state.position = target;
        state.cancel_stream();
        if target >= state.total_size {
            state.eof = true;
        }
        if !plibnewposition.is_null() {
            unsafe {
                *plibnewposition = target;
            }
        }
        Ok(())
    }

    fn SetSize(&self, _libnewsize: u64) -> WinResult<()> {
        Err(WinError::from_hresult(E_NOTIMPL))
    }

    fn CopyTo(
        &self,
        pstm: Ref<'_, IStream>,
        cb: u64,
        pcbread: *mut u64,
        pcbwritten: *mut u64,
    ) -> WinResult<()> {
        let mut remaining = cb;
        let mut buffer = vec![0u8; 64 * 1024];
        let mut total_read = 0u64;
        let mut total_written = 0u64;
        while remaining > 0 {
            let want = remaining.min(buffer.len() as u64) as u32;
            let mut read = 0u32;
            let result = ISequentialStream_Impl::Read(
                self,
                buffer.as_mut_ptr() as *mut std::ffi::c_void,
                want,
                &mut read,
            );
            if result.is_err() {
                break;
            }
            if read == 0 {
                break;
            }
            total_read += read as u64;
            remaining -= read as u64;
            let target = pstm.ok().map_err(|_| WinError::from_hresult(E_INVALIDARG))?;
            let sequential: &ISequentialStream = target.into();
            let mut written = 0u32;
            let write_result = unsafe {
                sequential.Write(
                    buffer.as_ptr() as *const std::ffi::c_void,
                    read,
                    Some(&mut written),
                )
            };
            if write_result.is_err() {
                return Err(WinError::from_hresult(E_FAIL));
            }
            total_written += written as u64;
        }
        if !pcbread.is_null() {
            unsafe {
                *pcbread = total_read;
            }
        }
        if !pcbwritten.is_null() {
            unsafe {
                *pcbwritten = total_written;
            }
        }
        Ok(())
    }

    fn Commit(&self, _grfcommitflags: &STGC) -> WinResult<()> {
        Ok(())
    }

    fn Revert(&self) -> WinResult<()> {
        Ok(())
    }

    fn LockRegion(&self, _liboffset: u64, _cb: u64, _dwlocktype: &LOCKTYPE) -> WinResult<()> {
        Err(WinError::from_hresult(E_NOTIMPL))
    }

    fn UnlockRegion(&self, _liboffset: u64, _cb: u64, _dwlocktype: u32) -> WinResult<()> {
        Err(WinError::from_hresult(E_NOTIMPL))
    }

    fn Stat(&self, pstatstg: *mut STATSTG, _grfstatflag: &STATFLAG) -> WinResult<()> {
        if pstatstg.is_null() {
            return Err(WinError::from_hresult(E_INVALIDARG));
        }
        let state = self.state.lock().unwrap();
        unsafe {
            let mut stats = STATSTG::default();
            stats.r#type = STGTY_STREAM.0 as u32;
            stats.cbSize = state.total_size;
            stats.grfMode = STGM_READ;
            *pstatstg = stats;
        }
        Ok(())
    }

    fn Clone(&self) -> WinResult<IStream> {
        Err(WinError::from_hresult(E_NOTIMPL))
    }
}

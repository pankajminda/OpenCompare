// OpenCompare Native Rust Core (Windows / Cross-Platform Tauri v2)
// Copyright (c) 2026 Pankaj Minda
// Licensed under PolyForm Noncommercial License 1.0.0.
//
// High-performance architecture inspired by RustyFiles & Beyond Compare:
// - Windows NTFS: direct Win32 FindFirstFileExW + FindExInfoBasic + FIND_FIRST_EX_LARGE_FETCH
//   (skips 8.3 short names, uses large kernel buffers, zero extra stat() syscalls, long-path \\?\ support)
// - Multi-core parallel directory traversal & parallel batch sync via rayon
// - Zero-JSON raw binary IPC via tauri::ipc::Response (ArrayBuffer directly in WebView2)

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use crc32fast::Hasher;
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use similar::{Algorithm, ChangeTag, TextDiff};
use std::collections::HashSet;
use std::fs::{self, File};
use std::io::{BufReader, Read};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;
use tauri::ipc::Response;

#[cfg(not(windows))]
use walkdir::WalkDir;

#[derive(Debug, Serialize, Deserialize)]
pub struct NativeFileEntry {
    pub relative_path: String,
    pub name: String,
    pub is_dir: bool,
    pub size: u64,
    pub modified_ms: u64,
    pub crc32: Option<u32>,
}

#[derive(Debug, Serialize)]
pub struct NativeDiffLine {
    pub tag: String,
    pub value: String,
}

#[derive(Debug, Deserialize)]
pub struct NativeSyncOp {
    pub kind: String, // "copy" | "delete"
    pub src: Option<String>,
    pub dst: String,
}

#[derive(Debug, Serialize)]
pub struct LaunchArgs {
    pub mode: String, // "none" | "folder" | "text" | "merge"
    pub left: Option<String>,
    pub right: Option<String>,
    pub base: Option<String>,
    pub output: Option<String>,
}

struct ScannedEntry {
    relative_path: String,
    full_path: PathBuf,
    is_dir: bool,
    size: u64,
    modified_ms: u64,
    crc32: Option<u32>,
}

fn compute_crc32(path: &Path) -> Result<u32, String> {
    let file = File::open(path).map_err(|e| e.to_string())?;
    let mut reader = BufReader::with_capacity(65536, file);
    let mut hasher = Hasher::new();
    let mut buffer = [0u8; 65536];
    loop {
        let n = reader.read(&mut buffer).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        hasher.update(&buffer[..n]);
    }
    Ok(hasher.finalize())
}

fn matches_exclude_pattern(name_lower: &str, patterns: &[String]) -> bool {
    for pat in patterns {
        if pat.contains('*') {
            let parts: Vec<&str> = pat.split('*').collect();
            let mut pos = 0usize;
            let mut matched = true;
            for (idx, part) in parts.iter().enumerate() {
                if part.is_empty() {
                    continue;
                }
                if idx == 0 && !pat.starts_with('*') {
                    if !name_lower.starts_with(part) {
                        matched = false;
                        break;
                    }
                    pos = part.len();
                } else if idx == parts.len() - 1 && !pat.ends_with('*') {
                    if !name_lower[pos..].ends_with(part) {
                        matched = false;
                        break;
                    }
                    pos = name_lower.len();
                } else if let Some(found) = name_lower[pos..].find(part) {
                    pos += found + part.len();
                } else {
                    matched = false;
                    break;
                }
            }
            if matched {
                return true;
            }
        } else if name_lower == pat {
            return true;
        }
    }
    false
}

#[cfg(windows)]
fn to_win32_search_wide(dir: &Path) -> Vec<u16> {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;

    let raw = dir.to_string_lossy().replace('/', "\\");
    let trimmed = raw.trim_end_matches('\\');
    let prefixed = if trimmed.starts_with("\\\\?\\") {
        format!("{}\\*", trimmed)
    } else if let Some(unc) = trimmed.strip_prefix("\\\\") {
        format!("\\\\?\\UNC\\{}\\*", unc)
    } else if trimmed.len() >= 2 && trimmed.as_bytes()[1] == b':' {
        format!("\\\\?\\{}\\*", trimmed)
    } else {
        format!("{}\\*", trimmed)
    };

    let mut wide: Vec<u16> = OsStr::new(&prefixed).encode_wide().collect();
    wide.push(0);
    wide
}

#[cfg(windows)]
fn scan_dir_win32_parallel(
    dir: &Path,
    rel_prefix: &str,
    excludes: &[String],
) -> Vec<ScannedEntry> {
    use std::ffi::c_void;
    use windows_sys::Win32::Foundation::INVALID_HANDLE_VALUE;
    use windows_sys::Win32::Storage::FileSystem::{
        FindClose, FindExInfoBasic, FindExSearchNameMatch, FindFirstFileExW, FindNextFileW,
        FILE_ATTRIBUTE_DIRECTORY, FILE_ATTRIBUTE_REPARSE_POINT, FIND_FIRST_EX_LARGE_FETCH,
        WIN32_FIND_DATAW,
    };

    const WINDOWS_TO_UNIX_EPOCH_100NS: u64 = 116_444_736_000_000_000;

    let search_wide = to_win32_search_wide(dir);
    let mut find_data: WIN32_FIND_DATAW = unsafe { std::mem::zeroed() };

    let handle = unsafe {
        FindFirstFileExW(
            search_wide.as_ptr(),
            FindExInfoBasic,
            &mut find_data as *mut WIN32_FIND_DATAW as *mut c_void,
            FindExSearchNameMatch,
            std::ptr::null_mut() as _,
            FIND_FIRST_EX_LARGE_FETCH,
        )
    };

    if handle == INVALID_HANDLE_VALUE {
        return Vec::new();
    }

    let mut local_entries: Vec<ScannedEntry> = Vec::with_capacity(64);
    let mut subdirs: Vec<(PathBuf, String)> = Vec::new();

    loop {
        let name_len = find_data
            .cFileName
            .iter()
            .position(|&c| c == 0)
            .unwrap_or(find_data.cFileName.len());
        let name = String::from_utf16_lossy(&find_data.cFileName[..name_len]);

        if name != "." && name != ".." {
            let attrs = find_data.dwFileAttributes;
            let is_dir = (attrs & FILE_ATTRIBUTE_DIRECTORY) != 0;
            let is_reparse = (attrs & FILE_ATTRIBUTE_REPARSE_POINT) != 0;

            let skip_dir = is_dir
                && !excludes.is_empty()
                && matches_exclude_pattern(&name.to_lowercase(), excludes);

            if !skip_dir {
                let rel_path = if rel_prefix.is_empty() {
                    name.clone()
                } else {
                    format!("{}/{}", rel_prefix, name)
                };
                let full_path = dir.join(&name);

                let ft = ((find_data.ftLastWriteTime.dwHighDateTime as u64) << 32)
                    | (find_data.ftLastWriteTime.dwLowDateTime as u64);
                let modified_ms = ft.saturating_sub(WINDOWS_TO_UNIX_EPOCH_100NS) / 10_000;

                let size = if is_dir {
                    0
                } else {
                    ((find_data.nFileSizeHigh as u64) << 32) | (find_data.nFileSizeLow as u64)
                };

                if is_dir && !is_reparse {
                    subdirs.push((full_path.clone(), rel_path.clone()));
                }

                local_entries.push(ScannedEntry {
                    relative_path: rel_path,
                    full_path,
                    is_dir,
                    size,
                    modified_ms,
                    crc32: None,
                });
            }
        }

        let has_next = unsafe { FindNextFileW(handle, &mut find_data) != 0 };
        if !has_next {
            break;
        }
    }

    unsafe {
        FindClose(handle);
    }

    if !subdirs.is_empty() {
        let nested: Vec<Vec<ScannedEntry>> = subdirs
            .par_iter()
            .map(|(sub_path, sub_rel)| scan_dir_win32_parallel(sub_path, sub_rel, excludes))
            .collect();
        let extra: usize = nested.iter().map(|v| v.len()).sum();
        local_entries.reserve(extra);
        for chunk in nested {
            local_entries.extend(chunk);
        }
    }

    local_entries
}

#[cfg(not(windows))]
fn scan_dir_fallback(root: &Path, excludes: &[String]) -> Vec<ScannedEntry> {
    let mut entries = Vec::with_capacity(2048);
    let walker = WalkDir::new(root).min_depth(1).into_iter().filter_entry(|e| {
        if e.depth() == 0 || excludes.is_empty() || !e.file_type().is_dir() {
            return true;
        }
        let name_lower = e.file_name().to_string_lossy().to_lowercase();
        !matches_exclude_pattern(&name_lower, excludes)
    });

    for entry_res in walker {
        let entry = match entry_res {
            Ok(e) => e,
            Err(_) => continue,
        };
        let meta = match entry.metadata() {
            Ok(m) => m,
            Err(_) => continue,
        };
        let path = entry.path();
        let rel = match path.strip_prefix(root) {
            Ok(r) => r,
            Err(_) => continue,
        };
        let relative_path = rel.to_string_lossy().replace('\\', "/");
        let modified_ms = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        let is_dir = meta.is_dir();

        entries.push(ScannedEntry {
            relative_path,
            full_path: path.to_path_buf(),
            is_dir,
            size: if is_dir { 0 } else { meta.len() },
            modified_ms,
            crc32: None,
        });
    }
    entries
}

fn run_fast_scan(
    base_path: &str,
    include_crc: bool,
    exclude_folders: Option<Vec<String>>,
) -> Result<Vec<ScannedEntry>, String> {
    let root = PathBuf::from(base_path);
    if !root.exists() || !root.is_dir() {
        return Err(format!("Directory does not exist: {}", base_path));
    }

    let excludes: Vec<String> = exclude_folders
        .unwrap_or_default()
        .into_iter()
        .map(|s| s.trim().trim_end_matches(&['/', '\\'][..]).to_lowercase())
        .filter(|s| !s.is_empty() && s != "*")
        .collect();

    #[cfg(windows)]
    let mut entries = scan_dir_win32_parallel(&root, "", &excludes);

    #[cfg(not(windows))]
    let mut entries = scan_dir_fallback(&root, &excludes);

    if include_crc && !entries.is_empty() {
        entries.par_iter_mut().for_each(|entry| {
            if !entry.is_dir {
                entry.crc32 = compute_crc32(&entry.full_path).ok();
            }
        });
    }

    Ok(entries)
}

/// Compact little-endian binary wire format (zero JSON serialization):
/// Header: u32 count
/// Per entry:
///   u8  flags       (bit 0 = is_dir, bit 1 = has_crc)
///   u64 size
///   u64 modified_ms
///   u32 crc32
///   u16 path_len
///   [u8; path_len]  UTF-8 relative_path
fn pack_entries_binary(entries: &[ScannedEntry]) -> Vec<u8> {
    let approx_bytes = 4 + entries.len() * 56;
    let mut buf = Vec::with_capacity(approx_bytes);
    let count = entries.len().min(u32::MAX as usize) as u32;
    buf.extend_from_slice(&count.to_le_bytes());

    for entry in entries.iter().take(count as usize) {
        let path_bytes = entry.relative_path.as_bytes();
        if path_bytes.len() > u16::MAX as usize {
            continue;
        }
        let mut flags = 0u8;
        if entry.is_dir {
            flags |= 1;
        }
        if entry.crc32.is_some() {
            flags |= 2;
        }
        buf.push(flags);
        buf.extend_from_slice(&entry.size.to_le_bytes());
        buf.extend_from_slice(&entry.modified_ms.to_le_bytes());
        buf.extend_from_slice(&entry.crc32.unwrap_or(0).to_le_bytes());
        buf.extend_from_slice(&(path_bytes.len() as u16).to_le_bytes());
        buf.extend_from_slice(path_bytes);
    }
    buf
}

fn copy_dir_recursive(src: &Path, dst: &Path) -> Result<u64, String> {
    fs::create_dir_all(dst).map_err(|e| e.to_string())?;
    let mut total_bytes = 0u64;
    for entry in fs::read_dir(src).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let src_path = entry.path();
        let dst_path = dst.join(entry.file_name());
        if src_path.is_dir() {
            total_bytes += copy_dir_recursive(&src_path, &dst_path)?;
        } else {
            total_bytes += fs::copy(&src_path, &dst_path).map_err(|e| e.to_string())?;
        }
    }
    Ok(total_bytes)
}

#[tauri::command]
async fn pick_folder(
    title: Option<String>,
    initial_dir: Option<String>,
) -> Result<Option<String>, String> {
    let picked = tauri::async_runtime::spawn_blocking(move || {
        let mut dialog =
            rfd::FileDialog::new().set_title(title.unwrap_or_else(|| "Select Folder".to_string()));
        if let Some(dir) = initial_dir {
            let path = PathBuf::from(&dir);
            if path.exists() && path.is_dir() {
                dialog = dialog.set_directory(path);
            }
        }
        dialog.pick_folder()
    })
    .await
    .map_err(|e| e.to_string())?;

    Ok(picked.map(|p| p.to_string_lossy().into_owned()))
}

#[tauri::command]
async fn pick_file(
    title: Option<String>,
    initial_dir: Option<String>,
) -> Result<Option<String>, String> {
    let picked = tauri::async_runtime::spawn_blocking(move || {
        let mut dialog =
            rfd::FileDialog::new().set_title(title.unwrap_or_else(|| "Select File".to_string()));
        if let Some(dir) = initial_dir {
            let path = PathBuf::from(&dir);
            let target = if path.is_file() {
                path.parent().map(|p| p.to_path_buf())
            } else if path.exists() && path.is_dir() {
                Some(path)
            } else {
                None
            };
            if let Some(d) = target {
                dialog = dialog.set_directory(d);
            }
        }
        dialog.pick_file()
    })
    .await
    .map_err(|e| e.to_string())?;

    Ok(picked.map(|p| p.to_string_lossy().into_owned()))
}

#[tauri::command]
async fn scan_directory_bin(
    base_path: String,
    include_crc: bool,
    exclude_folders: Option<Vec<String>>,
) -> Result<Response, String> {
    let packed = tauri::async_runtime::spawn_blocking(move || {
        let entries = run_fast_scan(&base_path, include_crc, exclude_folders)?;
        Ok::<Vec<u8>, String>(pack_entries_binary(&entries))
    })
    .await
    .map_err(|e| e.to_string())??;

    Ok(Response::new(packed))
}

#[tauri::command]
async fn scan_directory(
    base_path: String,
    include_crc: bool,
    exclude_folders: Option<Vec<String>>,
) -> Result<Vec<NativeFileEntry>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let entries = run_fast_scan(&base_path, include_crc, exclude_folders)?;
        Ok(entries
            .into_iter()
            .map(|e| {
                let name = e
                    .relative_path
                    .rsplit('/')
                    .next()
                    .unwrap_or(&e.relative_path)
                    .to_string();
                NativeFileEntry {
                    relative_path: e.relative_path,
                    name,
                    is_dir: e.is_dir,
                    size: e.size,
                    modified_ms: e.modified_ms,
                    crc32: e.crc32,
                }
            })
            .collect())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn read_file_bytes(path: String, max_bytes: Option<u64>) -> Result<Response, String> {
    let buf = tauri::async_runtime::spawn_blocking(move || {
        let limit = max_bytes.unwrap_or(20 * 1024 * 1024);
        let file = File::open(&path).map_err(|e| e.to_string())?;
        let mut out = Vec::new();
        file.take(limit)
            .read_to_end(&mut out)
            .map_err(|e| e.to_string())?;
        Ok::<Vec<u8>, String>(out)
    })
    .await
    .map_err(|e| e.to_string())??;

    Ok(Response::new(buf))
}

#[tauri::command]
async fn write_file_text(path: String, content: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dst_path = PathBuf::from(&path);
        if let Some(parent) = dst_path.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        fs::write(&dst_path, content).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn diff_text_native(
    left: String,
    right: String,
    algorithm: String,
) -> Vec<NativeDiffLine> {
    let algo = match algorithm.as_str() {
        "patience" => Algorithm::Patience,
        _ => Algorithm::Myers,
    };
    let mut config = TextDiff::configure();
    config.algorithm(algo);
    let diff = config.diff_lines(left.as_str(), right.as_str());
    diff.iter_all_changes()
        .map(|change| {
            let tag = match change.tag() {
                ChangeTag::Delete => "delete",
                ChangeTag::Insert => "insert",
                ChangeTag::Equal => "equal",
            };
            NativeDiffLine {
                tag: tag.to_string(),
                value: change.value().to_string(),
            }
        })
        .collect()
}

#[tauri::command]
async fn sync_copy_file(src: String, dst: String) -> Result<u64, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let src_path = PathBuf::from(&src);
        let dst_path = PathBuf::from(&dst);
        if src_path.is_dir() {
            return copy_dir_recursive(&src_path, &dst_path);
        }
        if let Some(parent) = dst_path.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        fs::copy(&src_path, &dst_path).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn sync_delete_path(target: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = PathBuf::from(&target);
        if !path.exists() {
            return Ok(());
        }
        if path.is_dir() {
            fs::remove_dir_all(&path).map_err(|e| e.to_string())
        } else {
            fs::remove_file(&path).map_err(|e| e.to_string())
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

/// RustyFiles-style parallel batch sync: creates destination directories once,
/// then copies & deletes thousands of files concurrently across CPU cores via rayon.
#[tauri::command]
async fn sync_batch_native(ops: Vec<NativeSyncOp>) -> Result<u64, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut copy_ops: Vec<(PathBuf, PathBuf)> = Vec::new();
        let mut delete_ops: Vec<PathBuf> = Vec::new();
        let mut parent_dirs: HashSet<PathBuf> = HashSet::new();

        for op in ops {
            if op.kind == "copy" {
                if let Some(src) = op.src {
                    let dst_path = PathBuf::from(&op.dst);
                    if let Some(parent) = dst_path.parent() {
                        parent_dirs.insert(parent.to_path_buf());
                    }
                    copy_ops.push((PathBuf::from(src), dst_path));
                }
            } else if op.kind == "delete" {
                delete_ops.push(PathBuf::from(op.dst));
            }
        }

        for dir in parent_dirs {
            fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        }

        let copy_results: Vec<Result<u64, String>> = copy_ops
            .par_iter()
            .map(|(src, dst)| {
                if src.is_dir() {
                    copy_dir_recursive(src, dst)
                } else {
                    fs::copy(src, dst).map_err(|e| e.to_string())
                }
            })
            .collect();

        let mut total_bytes = 0u64;
        for res in copy_results {
            total_bytes += res?;
        }

        let delete_results: Vec<Result<(), String>> = delete_ops
            .par_iter()
            .map(|target| {
                if !target.exists() {
                    return Ok(());
                }
                if target.is_dir() {
                    fs::remove_dir_all(target).map_err(|e| e.to_string())
                } else {
                    fs::remove_file(target).map_err(|e| e.to_string())
                }
            })
            .collect();

        for res in delete_results {
            res?;
        }

        Ok(total_bytes)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn normalize_cli_path(raw: &str) -> String {
    let p = PathBuf::from(raw);
    let resolved = fs::canonicalize(&p).unwrap_or(p);
    let s = resolved.to_string_lossy().into_owned();
    if let Some(stripped) = s.strip_prefix("\\\\?\\UNC\\") {
        format!("\\\\{}", stripped)
    } else if let Some(stripped) = s.strip_prefix("\\\\?\\") {
        stripped.to_string()
    } else {
        s
    }
}

/// Parses positional CLI arguments for Git difftool/mergetool and terminal launch:
///   opencompare <dirA> <dirB>                -> mode: "folder"
///   opencompare <fileA> <fileB>              -> mode: "text"
///   opencompare <left> <right> <base> [out]  -> mode: "merge"
#[tauri::command]
fn get_launch_args() -> LaunchArgs {
    let positional: Vec<String> = std::env::args()
        .skip(1)
        .filter(|arg| !arg.is_empty() && !arg.starts_with('-'))
        .collect();

    if positional.len() >= 3 {
        let left = normalize_cli_path(&positional[0]);
        let right = normalize_cli_path(&positional[1]);
        let base = normalize_cli_path(&positional[2]);
        let output = positional.get(3).map(|s| normalize_cli_path(s));
        return LaunchArgs {
            mode: "merge".to_string(),
            left: Some(left),
            right: Some(right),
            base: Some(base),
            output,
        };
    }

    if positional.len() >= 2 {
        let left = normalize_cli_path(&positional[0]);
        let right = normalize_cli_path(&positional[1]);
        let left_is_dir = Path::new(&left).is_dir();
        let right_is_dir = Path::new(&right).is_dir();
        let mode = if left_is_dir || right_is_dir {
            "folder"
        } else {
            "text"
        };
        return LaunchArgs {
            mode: mode.to_string(),
            left: Some(left),
            right: Some(right),
            base: None,
            output: None,
        };
    }

    LaunchArgs {
        mode: "none".to_string(),
        left: None,
        right: None,
        base: None,
        output: None,
    }
}

/// Computes streaming CRC32 hashes for a batch of native file paths in parallel via rayon.
/// Called in chunks by Folder Compare so the UI can show live progress and support Cancel.
#[tauri::command]
async fn hash_files_batch(paths: Vec<String>) -> Result<Vec<Option<u32>>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        paths
            .par_iter()
            .map(|p| compute_crc32(Path::new(p)).ok())
            .collect::<Vec<Option<u32>>>()
    })
    .await
    .map_err(|e| e.to_string())
}

/// Fast lightweight fingerprint for auto-reload change detection on disk.
/// Files: "f:{mtime_ms}:{size}"
/// Directories: "d:{dir_mtime_ms}:{entry_count}:{max_child_mtime_ms}:{total_direct_size}"
#[tauri::command]
async fn get_path_fingerprint(path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let p = Path::new(&path);
        let meta = fs::metadata(p).map_err(|e| e.to_string())?;
        let mtime_ms = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        if meta.is_file() {
            return Ok(format!("f:{}:{}", mtime_ms, meta.len()));
        }
        let mut entry_count: u64 = 0;
        let mut max_child_mtime: u64 = mtime_ms;
        let mut total_size: u64 = 0;
        if let Ok(read_dir) = fs::read_dir(p) {
            for entry in read_dir.flatten() {
                entry_count += 1;
                if let Ok(cm) = entry.metadata() {
                    if !cm.is_dir() {
                        total_size = total_size.saturating_add(cm.len());
                    }
                    if let Ok(t) = cm.modified() {
                        if let Ok(dur) = t.duration_since(UNIX_EPOCH) {
                            let ms = dur.as_millis() as u64;
                            if ms > max_child_mtime {
                                max_child_mtime = ms;
                            }
                        }
                    }
                }
            }
        }
        Ok(format!(
            "d:{}:{}:{}:{}",
            mtime_ms, entry_count, max_child_mtime, total_size
        ))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Debug, Serialize)]
pub struct GitConfigStatus {
    pub git_available: bool,
    pub git_version: Option<String>,
    pub exe_path: String,
    pub diff_tool: Option<String>,
    pub merge_tool: Option<String>,
    pub difftool_cmd: Option<String>,
    pub mergetool_cmd: Option<String>,
}

fn run_git_command(args: &[&str]) -> Result<String, String> {
    let mut cmd = std::process::Command::new("git");
    cmd.args(args);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let output = cmd.output().map_err(|e| e.to_string())?;
    if output.status.success() {
        Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
    } else {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        Err(if stderr.is_empty() {
            format!("git exited with status {}", output.status)
        } else {
            stderr
        })
    }
}

fn current_exe_display_path() -> String {
    match std::env::current_exe() {
        Ok(path) => normalize_cli_path(&path.to_string_lossy()),
        Err(_) => "OpenCompare.exe".to_string(),
    }
}

fn inspect_git_config_sync() -> GitConfigStatus {
    let exe_path = current_exe_display_path();
    let git_version = run_git_command(&["--version"]).ok();
    let git_available = git_version.is_some();

    if !git_available {
        return GitConfigStatus {
            git_available: false,
            git_version: None,
            exe_path,
            diff_tool: None,
            merge_tool: None,
            difftool_cmd: None,
            mergetool_cmd: None,
        };
    }

    let get_key = |key: &str| -> Option<String> {
        run_git_command(&["config", "--global", "--get", key])
            .ok()
            .filter(|s| !s.is_empty())
    };

    GitConfigStatus {
        git_available: true,
        git_version,
        exe_path,
        diff_tool: get_key("diff.tool"),
        merge_tool: get_key("merge.tool"),
        difftool_cmd: get_key("difftool.opencompare.cmd"),
        mergetool_cmd: get_key("mergetool.opencompare.cmd"),
    }
}

#[tauri::command]
async fn get_git_config_status() -> Result<GitConfigStatus, String> {
    tauri::async_runtime::spawn_blocking(inspect_git_config_sync)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn configure_git_tools(
    exe_path: String,
    set_default_diff: bool,
    set_default_merge: bool,
) -> Result<GitConfigStatus, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let trimmed = exe_path.trim();
        let resolved_exe = if trimmed.is_empty() {
            current_exe_display_path()
        } else {
            trimmed.to_string()
        };
        let normalized = resolved_exe.replace('\\', "/");
        let diff_cmd = format!("\"{}\" \"$LOCAL\" \"$REMOTE\"", normalized);
        let merge_cmd = format!(
            "\"{}\" \"$LOCAL\" \"$REMOTE\" \"$BASE\" \"$MERGED\"",
            normalized
        );

        run_git_command(&["config", "--global", "difftool.opencompare.cmd", &diff_cmd])?;
        run_git_command(&["config", "--global", "difftool.prompt", "false"])?;
        run_git_command(&[
            "config",
            "--global",
            "mergetool.opencompare.cmd",
            &merge_cmd,
        ])?;
        run_git_command(&[
            "config",
            "--global",
            "mergetool.opencompare.trustExitCode",
            "true",
        ])?;
        run_git_command(&["config", "--global", "mergetool.prompt", "false"])?;

        if set_default_diff {
            run_git_command(&["config", "--global", "diff.tool", "opencompare"])?;
        }
        if set_default_merge {
            run_git_command(&["config", "--global", "merge.tool", "opencompare"])?;
        }

        Ok(inspect_git_config_sync())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn remove_git_tools() -> Result<GitConfigStatus, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let status = inspect_git_config_sync();
        let _ = run_git_command(&["config", "--global", "--unset", "difftool.opencompare.cmd"]);
        let _ = run_git_command(&["config", "--global", "--unset", "mergetool.opencompare.cmd"]);
        let _ = run_git_command(&[
            "config",
            "--global",
            "--unset",
            "mergetool.opencompare.trustExitCode",
        ]);
        if status.diff_tool.as_deref() == Some("opencompare") {
            let _ = run_git_command(&["config", "--global", "--unset", "diff.tool"]);
        }
        if status.merge_tool.as_deref() == Some("opencompare") {
            let _ = run_git_command(&["config", "--global", "--unset", "merge.tool"]);
        }
        Ok(inspect_git_config_sync())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn rename_native_path(src: String, dst: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        fs::rename(&src, &dst).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn create_native_dir(path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        fs::create_dir_all(&path).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn touch_native_path(path: String, modified_ms: u64) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let target_time = UNIX_EPOCH + std::time::Duration::from_millis(modified_ms);
        let file = fs::OpenOptions::new()
            .write(true)
            .open(&path)
            .map_err(|e| e.to_string())?;
        file.set_modified(target_time).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn write_file_bytes(path: String, bytes: Vec<u8>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dst_path = PathBuf::from(&path);
        if let Some(parent) = dst_path.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        fs::write(&dst_path, bytes).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn reveal_in_explorer(path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let p = PathBuf::from(&path);
        #[cfg(target_os = "windows")]
        {
            let win_path = path.replace('/', "\\");
            let mut cmd = std::process::Command::new("explorer");
            if p.is_file() {
                cmd.arg(format!("/select,{}", win_path));
            } else {
                cmd.arg(win_path);
            }
            cmd.spawn().map_err(|e| e.to_string())?;
            return Ok(());
        }
        #[cfg(target_os = "macos")]
        {
            std::process::Command::new("open")
                .args(["-R", &path])
                .spawn()
                .map_err(|e| e.to_string())?;
            return Ok(());
        }
        #[cfg(all(unix, not(target_os = "macos")))]
        {
            let target_dir = if p.is_file() {
                p.parent().unwrap_or(&p).to_string_lossy().into_owned()
            } else {
                path
            };
            std::process::Command::new("xdg-open")
                .arg(target_dir)
                .spawn()
                .map_err(|e| e.to_string())?;
            return Ok(());
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            pick_folder,
            pick_file,
            scan_directory_bin,
            scan_directory,
            read_file_bytes,
            write_file_text,
            write_file_bytes,
            diff_text_native,
            sync_copy_file,
            sync_delete_path,
            sync_batch_native,
            get_launch_args,
            hash_files_batch,
            get_path_fingerprint,
            get_git_config_status,
            configure_git_tools,
            remove_git_tools,
            rename_native_path,
            create_native_dir,
            touch_native_path,
            reveal_in_explorer
        ])
        .run(tauri::generate_context!())
        .expect("error while running OpenCompare");
}

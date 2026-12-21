// OpenCompare Native Rust Core (Windows / Cross-Platform Tauri v2)
// Copyright (c) 2026 Pankaj Minda
// Licensed under PolyForm Noncommercial License 1.0.0.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use crc32fast::Hasher;
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use similar::{Algorithm, ChangeTag, TextDiff};
use std::fs::{self, File};
use std::io::{BufReader, Read};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;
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

fn compute_crc32(path: &Path) -> Result<u32, String> {
    let file = File::open(path).map_err(|e| e.to_string())?;
    let mut reader = BufReader::new(file);
    let mut hasher = Hasher::new();
    let mut buffer = [0u8; 32768];
    loop {
        let n = reader.read(&mut buffer).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        hasher.update(&buffer[..n]);
    }
    Ok(hasher.finalize())
}

#[tauri::command]
fn scan_directory(base_path: String, include_crc: bool) -> Result<Vec<NativeFileEntry>, String> {
    let root = PathBuf::from(&base_path);
    if !root.exists() || !root.is_dir() {
        return Err(format!("Directory does not exist: {}", base_path));
    }

    let raw_paths: Vec<PathBuf> = WalkDir::new(&root)
        .min_depth(1)
        .into_iter()
        .filter_map(|e| e.ok())
        .map(|e| e.into_path())
        .collect();

    let entries: Vec<NativeFileEntry> = raw_paths
        .par_iter()
        .filter_map(|path| {
            let meta = fs::metadata(path).ok()?;
            let rel = path.strip_prefix(&root).ok()?;
            let relative_path = rel.to_string_lossy().replace('\\', "/");
            let name = path.file_name()?.to_string_lossy().to_string();
            let modified_ms = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as u64)
                .unwrap_or(0);
            let is_dir = meta.is_dir();
            let crc32 = if include_crc && !is_dir {
                compute_crc32(path).ok()
            } else {
                None
            };

            Some(NativeFileEntry {
                relative_path,
                name,
                is_dir,
                size: if is_dir { 0 } else { meta.len() },
                modified_ms,
                crc32,
            })
        })
        .collect();

    Ok(entries)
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
fn sync_copy_file(src: String, dst: String) -> Result<u64, String> {
    let dst_path = PathBuf::from(&dst);
    if let Some(parent) = dst_path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::copy(&src, &dst_path).map_err(|e| e.to_string())
}

#[tauri::command]
fn sync_delete_path(target: String) -> Result<(), String> {
    let path = PathBuf::from(&target);
    if !path.exists() {
        return Ok(());
    }
    if path.is_dir() {
        fs::remove_dir_all(&path).map_err(|e| e.to_string())
    } else {
        fs::remove_file(&path).map_err(|e| e.to_string())
    }
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            scan_directory,
            diff_text_native,
            sync_copy_file,
            sync_delete_path
        ])
        .run(tauri::generate_context!())
        .expect("error while running OpenCompare");
}

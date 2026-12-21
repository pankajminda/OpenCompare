import { VfsFolder, VfsRoot } from './types';
import { createBinaryFile, createImageFile, createTextFile, sortFolderChildren } from './vfs';

const BASE_TIME = new Date('2026-12-18T14:20:00Z').getTime();
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;

// Deterministic high-resolution SVG diagrams (converted smoothly to Canvas pixels for Picture Compare)
export const SAMPLE_IMAGE_LEFT = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="300" viewBox="0 0 480 300">
    <rect width="480" height="300" fill="#f8fafc"/>
    <rect x="24" y="24" width="432" height="44" rx="6" fill="#0f172a"/>
    <text x="42" y="51" fill="#ffffff" font-family="sans-serif" font-size="16" font-weight="600">OpenCompare Architecture v2.3</text>
    <rect x="24" y="88" width="132" height="90" rx="6" fill="#e2e8f0" stroke="#94a3b8" stroke-width="2"/>
    <text x="48" y="138" fill="#1e293b" font-family="sans-serif" font-size="14" font-weight="600">VFS Layer</text>
    <rect x="174" y="88" width="132" height="90" rx="6" fill="#dbeafe" stroke="#2563eb" stroke-width="2"/>
    <text x="200" y="138" fill="#1e3a8a" font-family="sans-serif" font-size="14" font-weight="600">Diff Engine</text>
    <rect x="324" y="88" width="132" height="90" rx="6" fill="#e2e8f0" stroke="#94a3b8" stroke-width="2"/>
    <text x="348" y="138" fill="#1e293b" font-family="sans-serif" font-size="14" font-weight="600">Sync Runner</text>
    <line x1="156" y1="133" x2="174" y2="133" stroke="#334155" stroke-width="2.5"/>
    <line x1="306" y1="133" x2="324" y2="133" stroke="#334155" stroke-width="2.5"/>
    <rect x="24" y="202" width="432" height="72" rx="6" fill="#ffffff" stroke="#cbd5e1" stroke-width="1.5"/>
    <circle cx="58" cy="238" r="14" fill="#2563eb"/>
    <rect x="88" y="226" width="140" height="10" rx="3" fill="#475569"/>
    <rect x="88" y="244" width="220" height="8" rx="3" fill="#94a3b8"/>
  </svg>`
)}`;

export const SAMPLE_IMAGE_RIGHT = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="300" viewBox="0 0 480 300">
    <rect width="480" height="300" fill="#f8fafc"/>
    <rect x="24" y="24" width="432" height="44" rx="6" fill="#0f172a"/>
    <text x="42" y="51" fill="#ffffff" font-family="sans-serif" font-size="16" font-weight="600">OpenCompare Architecture v2.4</text>
    <rect x="24" y="88" width="132" height="90" rx="6" fill="#e2e8f0" stroke="#94a3b8" stroke-width="2"/>
    <text x="48" y="138" fill="#1e293b" font-family="sans-serif" font-size="14" font-weight="600">VFS Layer</text>
    <rect x="174" y="88" width="132" height="90" rx="6" fill="#dcfce7" stroke="#16a34a" stroke-width="2"/>
    <text x="195" y="138" fill="#14532d" font-family="sans-serif" font-size="14" font-weight="600">Rust Parallel</text>
    <rect x="324" y="88" width="132" height="90" rx="6" fill="#e2e8f0" stroke="#94a3b8" stroke-width="2"/>
    <text x="348" y="138" fill="#1e293b" font-family="sans-serif" font-size="14" font-weight="600">Sync Runner</text>
    <line x1="156" y1="133" x2="174" y2="133" stroke="#334155" stroke-width="2.5"/>
    <line x1="306" y1="133" x2="324" y2="133" stroke="#334155" stroke-width="2.5"/>
    <rect x="24" y="202" width="432" height="72" rx="6" fill="#ffffff" stroke="#cbd5e1" stroke-width="1.5"/>
    <circle cx="58" cy="238" r="14" fill="#dc2626"/>
    <rect x="88" y="226" width="180" height="10" rx="3" fill="#475569"/>
    <rect x="88" y="244" width="220" height="8" rx="3" fill="#94a3b8"/>
    <rect x="366" y="222" width="70" height="32" rx="5" fill="#2563eb"/>
  </svg>`
)}`;

export const SAMPLE_TEXT_LEFT = `// OpenCompare Sync Engine — v2.3
use std::path::Path;
use std::collections::HashMap;

pub struct SyncOptions {
    pub preserve_timestamps: bool,
    pub delete_orphans: bool,
    pub max_threads: usize,
}

impl Default for SyncOptions {
    fn default() -> Self {
        Self {
            preserve_timestamps: true,
            delete_orphans: false,
            max_threads: 4,
        }
    }
}

pub fn plan_sync(left: &Path, right: &Path, opts: &SyncOptions) -> Vec<String> {
    let mut actions = Vec::new();
    // Walk directories sequentially in v2.3
    println!("Scanning {} against {}", left.display(), right.display());
    if opts.delete_orphans {
        actions.push("MIRROR_DELETE".to_string());
    }
    actions
}
`;

export const SAMPLE_TEXT_RIGHT = `// OpenCompare Sync Engine — v2.4 (Parallel Rayon)
use std::path::Path;
use rayon::prelude::*;

pub struct SyncOptions {
    pub preserve_timestamps: bool,
    pub delete_orphans: bool,
    pub verify_crc32: bool,
    pub max_threads: usize,
}

impl Default for SyncOptions {
    fn default() -> Self {
        Self {
            preserve_timestamps: true,
            delete_orphans: false,
            verify_crc32: true,
            max_threads: 8,
        }
    }
}

pub fn plan_sync(left: &Path, right: &Path, opts: &SyncOptions) -> Vec<String> {
    let mut actions = Vec::new();
    // Parallel directory scan using Rayon threadpool
    println!("Scanning {} against {} (CRC={})", left.display(), right.display(), opts.verify_crc32);
    if opts.delete_orphans {
        actions.push("MIRROR_DELETE".to_string());
    }
    actions
}
`;

export const SAMPLE_MERGE_BASE = `{
  "appName": "OpenCompare",
  "version": "2.3.0",
  "diff": {
    "algorithm": "myers",
    "contextLines": 3,
    "ignoreWhitespace": false
  },
  "sync": {
    "defaultMode": "update-right",
    "timestampToleranceSec": 2,
    "useRecycleBin": true
  },
  "theme": "light"
}`;

export const SAMPLE_MERGE_LEFT = `{
  "appName": "OpenCompare",
  "version": "2.4.0-rc1",
  "diff": {
    "algorithm": "patience",
    "contextLines": 5,
    "ignoreWhitespace": false
  },
  "sync": {
    "defaultMode": "update-right",
    "timestampToleranceSec": 2,
    "useRecycleBin": true
  },
  "theme": "dark"
}`;

export const SAMPLE_MERGE_RIGHT = `{
  "appName": "OpenCompare",
  "version": "2.4.0",
  "diff": {
    "algorithm": "myers",
    "contextLines": 3,
    "ignoreWhitespace": true
  },
  "sync": {
    "defaultMode": "mirror-right",
    "timestampToleranceSec": 2,
    "useRecycleBin": true,
    "verifyCrc32": true
  },
  "theme": "light"
}`;

export const SAMPLE_CSV_LEFT = `ID,Module,Owner,Budget_USD,Status,Priority
OC-101,Folder Compare,Pankaj Minda,12500.00,Shipped,High
OC-102,Folder Sync,Pankaj Minda,9800.00,In Progress,High
OC-103,Text Compare,A. Sharma,8400.50,Shipped,High
OC-104,3-Way Text Merge,R. Patel,11200.00,Review,Medium
OC-105,Table Compare,S. Nair,6500.00,Shipped,Medium
OC-106,Hex Compare,K. Rao,4200.00,Planned,Low
OC-107,Picture Compare,Pankaj Minda,7100.00,In Progress,Medium`;

export const SAMPLE_CSV_RIGHT = `ID,Module,Owner,Budget_USD,Status,Priority
OC-103,Text Compare,A. Sharma,8400.50,Shipped,High
OC-101,Folder Compare,Pankaj Minda,12500.00,Shipped,High
OC-102,Folder Sync,Pankaj Minda,10400.00,Shipped,High
OC-104,3-Way Text Merge,R. Patel,11200.25,Shipped,High
OC-105,Table Compare,S. Nair,6500.00,Shipped,Medium
OC-107,Picture Compare,Pankaj Minda,7100.00,Shipped,Medium
OC-108,Windows CI Installer,Pankaj Minda,5300.00,In Progress,High`;

export const SAMPLE_HEX_LEFT = new Uint8Array([
  0x4f, 0x43, 0x4d, 0x50, 0x00, 0x02, 0x03, 0x00, 0x57, 0x49, 0x4e, 0x36, 0x34, 0x00, 0x00, 0x01,
  0x73, 0x79, 0x6e, 0x63, 0x5f, 0x6d, 0x6f, 0x64, 0x65, 0x3d, 0x75, 0x70, 0x64, 0x61, 0x74, 0x65,
  0x00, 0x10, 0x20, 0x30, 0x40, 0x50, 0x60, 0x70, 0x80, 0x90, 0xa0, 0xb0, 0xc0, 0xd0, 0xe0, 0xf0,
  0x63, 0x72, 0x63, 0x33, 0x32, 0x3a, 0x46, 0x41, 0x38, 0x32, 0x0a, 0x00, 0xde, 0xad, 0xbe, 0xef,
  0x4f, 0x70, 0x65, 0x6e, 0x43, 0x6f, 0x6d, 0x70, 0x61, 0x72, 0x65, 0x20, 0x76, 0x32, 0x2e, 0x33,
]);

export const SAMPLE_HEX_RIGHT = new Uint8Array([
  0x4f, 0x43, 0x4d, 0x50, 0x00, 0x02, 0x04, 0x00, 0x57, 0x49, 0x4e, 0x36, 0x34, 0x00, 0x01, 0x01,
  0x73, 0x79, 0x6e, 0x63, 0x5f, 0x6d, 0x6f, 0x64, 0x65, 0x3d, 0x6d, 0x69, 0x72, 0x72, 0x6f, 0x72,
  0x00, 0x10, 0x20, 0x30, 0x40, 0x50, 0x60, 0x70, 0x80, 0x90, 0xa0, 0xb0, 0xc0, 0xd0, 0xe0, 0xf0,
  0x63, 0x72, 0x63, 0x33, 0x32, 0x3a, 0x39, 0x43, 0x31, 0x34, 0x0a, 0x00, 0xca, 0xfe, 0xba, 0xbe,
  0x4f, 0x70, 0x65, 0x6e, 0x43, 0x6f, 0x6d, 0x70, 0x61, 0x72, 0x65, 0x20, 0x76, 0x32, 0x2e, 0x34,
]);

export const SAMPLE_YAML_LEFT = `# Deployment pipeline for OpenCompare Windows Release
service: opencompare-release
version: "2.3.0"
build:
  runner: windows-latest # GitHub Actions runner
  artifacts:
    - name: OpenCompare-Setup.exe
      path: src-tauri/target/release/bundle/nsis/OpenCompare_2.3.0_x64-setup.exe
    - name: OpenCompare.msi
      path: src-tauri/target/release/bundle/msi/OpenCompare_2.3.0_x64_en-US.msi
  env:
    RUSTFLAGS: "-C target-feature=+crt-static"
    VERIFY_CRC: true
`;

export const SAMPLE_YAML_RIGHT = `# Deployment pipeline for OpenCompare Windows Release (updated)
service: opencompare-release
version: "2.4.0"
build:
  runner: windows-latest   # Updated comment only
  artifacts:
    - name: OpenCompare-Setup.exe
      path: src-tauri/target/release/bundle/nsis/OpenCompare_2.4.0_x64-setup.exe
    - name: OpenCompare.msi
      path: src-tauri/target/release/bundle/msi/OpenCompare_2.4.0_x64_en-US.msi
    env:
      RUSTFLAGS: "-C target-feature=+crt-static"
      VERIFY_CRC: true
`;

export function createSampleFolderPair(): { left: VfsRoot; right: VfsRoot } {
  const leftRoot: VfsFolder = {
    kind: 'folder',
    name: 'release-v2.3',
    path: '',
    modified: BASE_TIME,
    children: [
      {
        kind: 'folder',
        name: 'src',
        path: 'src',
        modified: BASE_TIME,
        children: [
          createTextFile('src/sync_engine.rs', SAMPLE_TEXT_LEFT, BASE_TIME - 2 * DAY),
          createTextFile(
            'src/vfs.rs',
            `// Virtual File System Trait\npub trait VirtualFs {\n    fn list_dir(&self, path: &str) -> Vec<String>;\n    fn read_bytes(&self, path: &str) -> Vec<u8>;\n}\n`,
            BASE_TIME - 3 * DAY
          ),
          createTextFile(
            'src/legacy_checksum.rs',
            `// Deprecated MD5 helper removed in v2.4\npub fn legacy_hash(data: &[u8]) -> u64 {\n    data.iter().fold(0u64, |acc, b| acc.wrapping_add(*b as u64))\n}\n`,
            BASE_TIME - 5 * DAY
          ),
          createTextFile(
            'src/formatting_only.rs',
            `// Only whitespace & comment differ between releases\npub fn add(a: i32, b: i32) -> i32 {\n    a + b // original comment\n}\n`,
            BASE_TIME - 1 * DAY
          ),
        ],
      },
      {
        kind: 'folder',
        name: 'config',
        path: 'config',
        modified: BASE_TIME,
        children: [
          createTextFile('config/settings.json', SAMPLE_MERGE_LEFT, BASE_TIME - 4 * HOUR),
          createTextFile('config/deploy.yaml', SAMPLE_YAML_LEFT, BASE_TIME - 6 * HOUR),
          createTextFile('config/modules.csv', SAMPLE_CSV_LEFT, BASE_TIME - 1 * DAY, 'table'),
          createBinaryFile('config/header.bin', SAMPLE_HEX_LEFT, BASE_TIME - 2 * DAY),
        ],
      },
      {
        kind: 'folder',
        name: 'assets',
        path: 'assets',
        modified: BASE_TIME,
        children: [
          createImageFile('assets/architecture.svg', SAMPLE_IMAGE_LEFT, BASE_TIME - 1 * DAY, 18420),
        ],
      },
      createTextFile(
        'Cargo.toml',
        `[package]\nname = "opencompare"\nversion = "2.3.0"\nedition = "2021"\n\n[dependencies]\nwalkdir = "2.5"\ncrc32fast = "1.4"\n`,
        BASE_TIME - 3 * DAY
      ),
      createTextFile(
        'README.md',
        `# OpenCompare\n\nCross-platform file and folder comparison workbench.\n\n## Build\n\nRun \`cargo build --release\`.\n`,
        BASE_TIME - 4 * DAY
      ),
    ],
  };

  const rightRoot: VfsFolder = {
    kind: 'folder',
    name: 'release-v2.4',
    path: '',
    modified: BASE_TIME + DAY,
    children: [
      {
        kind: 'folder',
        name: 'src',
        path: 'src',
        modified: BASE_TIME + DAY,
        children: [
          createTextFile('src/sync_engine.rs', SAMPLE_TEXT_RIGHT, BASE_TIME + 4 * HOUR),
          createTextFile(
            'src/vfs.rs',
            `// Virtual File System Trait\npub trait VirtualFs {\n    fn list_dir(&self, path: &str) -> Vec<String>;\n    fn read_bytes(&self, path: &str) -> Vec<u8>;\n}\n`,
            BASE_TIME - 3 * DAY
          ),
          createTextFile(
            'src/patience_diff.rs',
            `// New Patience Diff alignment engine added in v2.4\npub fn patience_anchors(a: &[&str], b: &[&str]) -> Vec<(usize, usize)> {\n    vec![]\n}\n`,
            BASE_TIME + 8 * HOUR
          ),
          createTextFile(
            'src/formatting_only.rs',
            `// Updated comment only — same code logic\npub fn add(a: i32, b: i32) -> i32 {\n    a + b   // reformatted spacing\n}\n`,
            BASE_TIME + 1 * HOUR
          ),
        ],
      },
      {
        kind: 'folder',
        name: 'config',
        path: 'config',
        modified: BASE_TIME + DAY,
        children: [
          createTextFile('config/settings.json', SAMPLE_MERGE_RIGHT, BASE_TIME + 6 * HOUR),
          createTextFile('config/deploy.yaml', SAMPLE_YAML_RIGHT, BASE_TIME + 7 * HOUR),
          createTextFile('config/modules.csv', SAMPLE_CSV_RIGHT, BASE_TIME + 5 * HOUR, 'table'),
          createBinaryFile('config/header.bin', SAMPLE_HEX_RIGHT, BASE_TIME + 3 * HOUR),
        ],
      },
      {
        kind: 'folder',
        name: 'assets',
        path: 'assets',
        modified: BASE_TIME + DAY,
        children: [
          createImageFile('assets/architecture.svg', SAMPLE_IMAGE_RIGHT, BASE_TIME + 2 * HOUR, 19180),
        ],
      },
      createTextFile(
        'Cargo.toml',
        `[package]\nname = "opencompare"\nversion = "2.4.0"\nedition = "2021"\n\n[dependencies]\nwalkdir = "2.5"\ncrc32fast = "1.4"\nrayon = "1.10"\nsimilar = "2.6"\n`,
        BASE_TIME + 2 * HOUR
      ),
      createTextFile(
        'README.md',
        `# OpenCompare\n\nCross-platform file and folder comparison workbench.\n\n## Build\n\nRun \`cargo build --release\`.\n`,
        BASE_TIME - 4 * DAY
      ),
      createTextFile(
        'CHANGELOG.md',
        `# Changelog\n\n## v2.4.0\n- Parallel Rayon folder scanner\n- Patience Diff algorithm\n- Windows NSIS/MSI GitHub Actions pipeline\n`,
        BASE_TIME + 9 * HOUR
      ),
    ],
  };

  sortFolderChildren(leftRoot);
  sortFolderChildren(rightRoot);

  return {
    left: {
      label: 'C:\\Projects\\OpenCompare\\release-v2.3',
      source: 'memory',
      root: leftRoot,
    },
    right: {
      label: 'C:\\Projects\\OpenCompare\\release-v2.4',
      source: 'memory',
      root: rightRoot,
    },
  };
}

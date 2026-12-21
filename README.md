# OpenCompare

**OpenCompare** is a cross-platform file and folder comparison, synchronization, and 3-way merge workbench inspired by Beyond Compare, built with **React + TypeScript** and a **Rust (Tauri v2)** native core targeting Windows `.exe` / `.msi` installers and the web.

**Original Author:** Pankaj Minda (`pankaj.minda@gmail.com`)

---

## Included Modules

- **Folder Compare:** Side-by-side directory trees, quick metadata tests (size, timestamp tolerance, 1-hour DST ignore, filename case), content checks (CRC32, binary, rules-based), glob include/exclude filters, flatten folders, `.ocss.json` Snapshots, inline copy/delete, and color HTML reports.
- **Folder Sync:** All 5 reconciliation presets (*Update Right*, *Update Left*, *Update Both*, *Mirror to Right*, *Mirror to Left*), interactive dry-run Action Preview with per-file checkboxes, undo support, and execution.
- **Text Compare:** Myers O(ND) & Patience diff, left-edge thumbnail overview minimap, one-click gutter copy arrows, importance rules (whitespace, comments, case, EOL), inline editing, stacked character-level Line Details pane, and Unified `.patch` export.
- **3-Way Text Merge:** Left / Base / Right 3-way panes with auto-merge, conflict resolution buttons, and a live editable Merged Output pane.
- **Table Compare:** CSV/TSV cell-by-cell diff with key-column row alignment, numeric tolerance, and column ignore toggles.
- **Hex Compare:** 16-byte-per-row hexadecimal + ASCII diff with CRC32 readout, diff jumping, and inline hex byte patching.
- **Picture Compare:** Canvas pixel-by-pixel comparison with RGB Tolerance mode, Range Heatmap, interactive Blend Curtain, zoom, and flip.

---

## Building the Windows `.exe` / `.msi` Without Installing Rust Locally

Push this repository to GitHub and trigger the included GitHub Actions workflow (`.github/workflows/build-windows.yml`):

1. Push to `main` (or create a tag such as `v0.1.0`, or click **Run workflow** in the Actions tab).
2. GitHub's free `windows-latest` runner compiles the React frontend and Rust/Tauri v2 native backend automatically.
3. Download `OpenCompare-Windows-x64` from the workflow Artifacts (or from GitHub Releases on tagged builds).

---

## License & Attribution

Licensed under the **PolyForm Noncommercial License 1.0.0** (see [`LICENSE`](./LICENSE) and [`NOTICE`](./NOTICE)).

- Free for personal, educational, and non-commercial use.
- Commercial selling, commercial use, or paid redistribution is prohibited without written permission from **Pankaj Minda**.
- All clones, forks, and enhancements must preserve attribution to **Pankaj Minda**.

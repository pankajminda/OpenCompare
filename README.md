# OpenCompare

**OpenCompare** is a cross-platform file and folder comparison, synchronization, and 3-way merge workbench inspired by Beyond Compare, built with **React + TypeScript** and a **Rust (Tauri v2)** native core targeting Windows `.exe` / `.msi` installers and the web.

**Original Author:** Pankaj Minda (`pankaj.minda@gmail.com`)

---

## Included Modules

- **Folder Compare:** Side-by-side directory trees, quick metadata tests (size, timestamp tolerance, 1-hour DST ignore, filename case), content checks (CRC32, binary, rules-based), Beyond Compare-style 2×2 Name Filters popup with presets and Suppress Filters bypass, flatten folders, `.ocss.json` Snapshots, saved sessions, inline copy/delete, and color HTML reports.
- **Folder Sync:** All 5 reconciliation presets (*Update Right*, *Update Left*, *Update Both*, *Mirror to Right*, *Mirror to Left*), interactive dry-run Action Preview with per-file checkboxes, undo support, and execution.
- **Text Compare:** Myers O(ND) & Patience diff, syntax highlighting & comment-aware comparison (including YAML/Python indentation sensitivity), word wrap (`Alt+Z`), left-edge thumbnail overview minimap, one-click gutter copy arrows, inline editing, stacked character-level Line Details pane, Beyond Compare keyboard shortcuts (`F7`/`Shift+F7`, `F4`, `Ctrl+F`, `F1`), and Unified `.patch` export.
- **3-Way Text Merge:** Left / Base / Right 3-way panes with auto-merge, conflict resolution buttons, and a live editable Merged Output pane.
- **Table Compare:** CSV/TSV cell-by-cell diff with key-column row alignment, numeric tolerance, and column ignore toggles.
- **Hex Compare:** 16-byte-per-row hexadecimal + ASCII diff with CRC32 readout, diff jumping, and inline hex byte patching.
- **Picture Compare:** Canvas pixel-by-pixel comparison with RGB Tolerance mode, Range Heatmap, interactive Blend Curtain, zoom, and flip.

---

## Compiling the Windows `.exe` & `.msi` on GitHub Actions (No Local Rust Needed)

Two GitHub Actions workflows are pre-configured in `.github/workflows/`:

1. **Every push to `main` / `master` (or manual run):**
   - Push this repo to GitHub — **Build OpenCompare (Windows)** (`.github/workflows/build-windows.yml`) runs automatically (or trigger it anytime under **Actions → Build OpenCompare (Windows) → Run workflow**).
   - Once green, open the completed workflow run and download **`OpenCompare-Windows-x64`** under **Artifacts** containing:
     - `OpenCompare_0.1.0_x64-setup.exe` (Windows NSIS installer)
     - `OpenCompare_0.1.0_x64_en-US.msi` (Windows MSI installer)
     - `opencompare.exe` (standalone portable executable)
2. **Publishing a GitHub Release:**
   - Create and push a version tag (e.g. `git tag v0.1.0 && git push origin v0.1.0`) or run **Release OpenCompare (Windows)** (`.github/workflows/release.yml`) manually.
   - Make sure **Settings → Actions → General → Workflow permissions** is set to **Read and write permissions** so GitHub Actions can create the draft release with installers attached.

## Compiling Locally on Windows

Prerequisites: [Node.js 22+](https://nodejs.org/), [Rust (`rustup`)](https://rustup.rs/), and Microsoft C++ Build Tools (Desktop development with C++).

```bash
npm install
npm run tauri:build
```

Installers are written to `src-tauri/target/release/bundle/nsis/` and `src-tauri/target/release/bundle/msi/`.

---

## License & Attribution

Licensed under the **PolyForm Noncommercial License 1.0.0** (see [`LICENSE`](./LICENSE) and [`NOTICE`](./NOTICE)).

- Free for personal, educational, and non-commercial use.
- Commercial selling, commercial use, or paid redistribution is prohibited without written permission from **Pankaj Minda**.
- All clones, forks, and enhancements must preserve attribution to **Pankaj Minda**.

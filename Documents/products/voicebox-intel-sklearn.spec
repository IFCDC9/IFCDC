# -*- mode: python ; coding: utf-8 -*-
"""
IFCDC isolated PyInstaller spec for Voicebox Intel (x86_64) sklearn-complete freeze.

DO NOT RUN during AT-30, on a full boot disk, or against live /Applications/Voicebox.app.

This file is a playbook artifact. A freeze is resource-intensive (RAM + tens of Gi disk).
Founder must authorize after AT-30 concludes and disk recovery is confirmed.

Official flags this spec encodes:
  --collect-all sklearn --copy-metadata scikit-learn
  --collect-all joblib --copy-metadata joblib
  --collect-all threadpoolctl --copy-metadata threadpoolctl
  --hidden-import sklearn.__check_build._check_build

MEI overlay / copying into /tmp/_MEI* is NOT production and is not what this spec does.

When authorized, run from a Voicebox source tree on a volume with ample free space
(e.g. /Volumes/IFCDC), output to an isolated dist/ path, then validate on port 18493
per Documents/products/VOICEBOX-SKLEARN-FREEZE.md gated checklist. Do not replace
live 17493 until Founder promotes the binary.
"""

# Placeholder entry — replace with the actual Voicebox server script from the
# authorized source tag (v0.5.0 rebuild or verified 0.7.0 Intel), never from a
# guessed path on the live app bundle.
entry = ["voicebox_server.py"]

from PyInstaller.utils.hooks import collect_all, copy_metadata

datas, binaries, hiddenimports = [], [], []

for pkg in ("sklearn", "joblib", "threadpoolctl"):
    pkg_datas, pkg_binaries, pkg_hidden = collect_all(pkg)
    datas += pkg_datas
    binaries += pkg_binaries
    hiddenimports += pkg_hidden

for dist in ("scikit-learn", "joblib", "threadpoolctl"):
    datas += copy_metadata(dist)

hiddenimports += [
    "sklearn",
    "sklearn.__check_build",
    "sklearn.__check_build._check_build",
    "joblib",
    "threadpoolctl",
]

a = Analysis(
    entry,
    pathex=[],
    binaries=binaries,
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=[],
    noarchive=False,
)

pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    a.binaries,
    a.datas,
    [],
    name="voicebox-server",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    upx_exclude=[],
    runtime_tmpdir=None,
    console=True,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch="x86_64",
    codesign_identity=None,
    entitlements_file=None,
)

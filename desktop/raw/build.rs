//! Compiles LibRaw (libraw/, unmodified 0.22.1 source) and the bridge to it
//! (src/develop.cpp) into the program, statically.
//!
//! The files are every .cpp under libraw/src: the same 79 LibRaw's own
//! Makefile.dist builds (its three *_ph.cpp placeholders were left out when
//! the source was copied in). The defines are its own for a static build, as
//! in Makefile.msvc, plus USE_ZLIB as in Makefile.dist. No OpenMP: Apple's
//! compiler has none, and the two builds should develop a photo alike.

use std::path::{Path, PathBuf};

fn sources(dir: &Path, into: &mut Vec<PathBuf>) {
    let mut entries: Vec<_> = std::fs::read_dir(dir)
        .unwrap_or_else(|e| panic!("reading {}: {e}", dir.display()))
        .map(|entry| entry.expect("a directory entry").path())
        .collect();
    entries.sort();
    for path in entries {
        if path.is_dir() {
            sources(&path, into);
        } else if path.extension().is_some_and(|ext| ext == "cpp") {
            into.push(path);
        }
    }
}

fn main() {
    let root = PathBuf::from("libraw");
    let mut files = Vec::new();
    sources(&root.join("src"), &mut files);
    assert_eq!(files.len(), 79, "LibRaw 0.22.1 builds 79 source files; libraw/src has changed");

    let mut build = cc::Build::new();
    build
        .cpp(true)
        .include(&root)
        .warnings(false)
        .define("LIBRAW_NODLL", None)
        .define("LIBRAW_BUILDLIB", None)
        .define("LIBRAW_NOTHREADS", None)
        .define("USE_ZLIB", None)
        .files(&files)
        .file("src/develop.cpp");
    if let Some(include) = std::env::var_os("DEP_Z_INCLUDE") {
        build.include(include);
    }
    let target = std::env::var("TARGET").unwrap_or_default();
    if target.contains("msvc") {
        build.flag("/EHsc").define("WIN32", None).define("_CRT_SECURE_NO_WARNINGS", None);
    } else {
        build.flag_if_supported("-std=c++11");
    }
    build.compile("virgo_libraw");

    println!("cargo:rerun-if-changed=libraw");
    println!("cargo:rerun-if-changed=src/develop.cpp");
}

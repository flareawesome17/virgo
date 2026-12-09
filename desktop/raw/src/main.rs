//! virgo-raw: develops one camera RAW file with LibRaw and writes its pixels
//! to standard output, for the desktop app's server
//! (web/src/lib/photo-edit/native-raw.ts) to hand to the photo editor.
//!
//! ```text
//! virgo-raw develop [--half] [--max-edge N] <file | ->
//! virgo-raw version
//! ```
//!
//! `develop` reads the file (or standard input, for `-`) and writes one line
//! of JSON, then the pixels: width × height × colors unsigned 16-bit values,
//! little-endian, linear sRGB, row after row. The JSON says
//! `{"width","height","colors","full":{"width","height"},"camera":{…}}`, the
//! same fields as `Developed` in web/src/lib/photo-edit/raw.ts.
//!
//! When it cannot, it writes `{"code":N}` to standard error and exits with 2;
//! N is LibRaw's error code (below zero), or 0 when the file could not be read.
//! Arguments it does not understand exit with 64.

use std::ffi::{c_char, c_int, c_uchar, c_ushort, c_void, CStr};
use std::io::{Read, Write};
use std::process::ExitCode;

#[repr(C)]
struct Camera {
    make: [c_char; 64],
    model: [c_char; 64],
    lens: [c_char; 128],
    lens_make: [c_char; 128],
    focal35: f32,
    focal: f32,
    aperture: f32,
}

#[repr(C)]
struct Developed {
    width: c_int,
    height: c_int,
    colors: c_int,
    bits: c_int,
    data: *const c_ushort,
    full_width: c_int,
    full_height: c_int,
    camera: Camera,
    image: *mut c_void,
}

extern "C" {
    fn virgo_develop(bytes: *const c_uchar, length: usize, half: c_int, out: *mut Developed) -> c_int;
    fn virgo_release(developed: *mut Developed);
    fn virgo_libraw_version() -> *const c_char;
}

// Keeps the static zlib linked in: LibRaw calls it, Rust never does.
use libz_sys as _;

/// LibRaw's image, given back when dropped.
struct Image(Developed);

impl Image {
    fn develop(bytes: &[u8], half: bool) -> Result<Image, i32> {
        // SAFETY: every field of Developed is plain data or a pointer, and
        // zero is a valid value for all of them; virgo_develop fills it in.
        let mut out: Developed = unsafe { std::mem::zeroed() };
        // SAFETY: bytes outlives the call, and out is a Developed laid out as
        // develop.cpp's VirgoDeveloped.
        let code = unsafe { virgo_develop(bytes.as_ptr(), bytes.len(), c_int::from(half), &mut out) };
        if code != 0 {
            return Err(code);
        }
        Ok(Image(out))
    }

    fn pixels(&self) -> &[u16] {
        let d = &self.0;
        let len = d.width as usize * d.height as usize * d.colors as usize;
        // SAFETY: LibRaw's image holds width × height × colors 16-bit values
        // (develop.cpp refuses any other kind) and lives as long as self.
        unsafe { std::slice::from_raw_parts(d.data, len) }
    }
}

impl Drop for Image {
    fn drop(&mut self) {
        // SAFETY: the Developed virgo_develop filled in, released once.
        unsafe { virgo_release(&mut self.0) }
    }
}

/// JavaScript's Math.round, which the browser's decoder uses: halves go up.
fn round(x: f64) -> usize {
    (x + 0.5).floor() as usize
}

/// Box-averages `data` so its long edge fits `max_edge`: the same arithmetic
/// as `shrink` in web/src/lib/photo-edit/raw.ts, so both decoders agree.
fn shrink(data: &[u16], width: usize, height: usize, colors: usize, max_edge: usize) -> Option<(Vec<u16>, usize, usize)> {
    let long = width.max(height);
    if max_edge == 0 || long <= max_edge {
        return None;
    }
    let factor = max_edge as f64 / long as f64;
    let out_w = round(width as f64 * factor).max(1);
    let out_h = round(height as f64 * factor).max(1);
    let mut out = vec![0u16; out_w * out_h * colors];
    let mut sums = vec![0f64; out_w * colors];
    let x_from: Vec<usize> = (0..=out_w).map(|x| width.min(round((x * width) as f64 / out_w as f64))).collect();
    for oy in 0..out_h {
        let y0 = round((oy * height) as f64 / out_h as f64);
        let y1 = (y0 + 1).max(round(((oy + 1) * height) as f64 / out_h as f64));
        sums.iter_mut().for_each(|s| *s = 0.0);
        for y in y0..y1 {
            let row = y * width * colors;
            for ox in 0..out_w {
                let end = (x_from[ox] + 1).max(x_from[ox + 1]);
                for x in x_from[ox]..end {
                    for c in 0..colors {
                        sums[ox * colors + c] += f64::from(data[row + x * colors + c]);
                    }
                }
            }
        }
        for ox in 0..out_w {
            let count = ((y1 - y0) * 1.max(x_from[ox + 1].saturating_sub(x_from[ox]))) as f64;
            for c in 0..colors {
                out[(oy * out_w + ox) * colors + c] = round(sums[ox * colors + c] / count) as u16;
            }
        }
    }
    Some((out, out_w, out_h))
}

fn json_string(text: &str) -> String {
    let mut out = String::with_capacity(text.len() + 2);
    out.push('"');
    for ch in text.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

/// What the file says about the camera and lens, as `rawCameraDetails` in
/// raw.ts reads it: empty text and numbers that are not above zero left out.
fn camera_json(camera: &Camera) -> String {
    let text = |field: &[c_char]| {
        // SAFETY: develop.cpp writes every field as a NUL-terminated string within its array.
        let value = unsafe { CStr::from_ptr(field.as_ptr()) }.to_string_lossy().trim().to_string();
        (!value.is_empty()).then_some(value)
    };
    let positive = |value: f32| (value.is_finite() && value > 0.0).then_some(f64::from(value));
    let mut parts = Vec::new();
    for (key, value) in [("make", text(&camera.make)), ("model", text(&camera.model)), ("lens", text(&camera.lens)), ("lensMake", text(&camera.lens_make))] {
        if let Some(value) = value {
            parts.push(format!("\"{key}\":{}", json_string(&value)));
        }
    }
    for (key, value) in [("focal35", positive(camera.focal35)), ("focal", positive(camera.focal)), ("aperture", positive(camera.aperture))] {
        if let Some(value) = value {
            // f32 → f64 carries the float's noise (2.8 → 2.799999952316284); six figures is plenty.
            parts.push(format!("\"{key}\":{}", format!("{value:.6}").trim_end_matches('0').trim_end_matches('.')));
        }
    }
    format!("{{{}}}", parts.join(","))
}

fn fail(code: i32) -> ExitCode {
    eprintln!("{{\"code\":{code}}}");
    ExitCode::from(2)
}

fn usage() -> ExitCode {
    eprintln!("usage: virgo-raw develop [--half] [--max-edge N] <file | ->\n       virgo-raw version");
    ExitCode::from(64)
}

fn develop(args: &[std::ffi::OsString]) -> ExitCode {
    let mut half = false;
    let mut max_edge = 0usize;
    let mut source = None;
    let mut rest = args.iter();
    while let Some(arg) = rest.next() {
        match arg.to_str() {
            Some("--half") => half = true,
            Some("--max-edge") => match rest.next().and_then(|n| n.to_str()).and_then(|n| n.parse().ok()) {
                Some(n) => max_edge = n,
                None => return usage(),
            },
            _ if source.is_none() => source = Some(arg.clone()),
            _ => return usage(),
        }
    }
    let Some(source) = source else { return usage() };

    let bytes = if source == "-" {
        let mut bytes = Vec::new();
        if std::io::stdin().lock().read_to_end(&mut bytes).is_err() {
            return fail(0);
        }
        bytes
    } else {
        // Read here rather than by LibRaw, which opens files by narrow name
        // and so cannot open every path Windows can.
        match std::fs::read(&source) {
            Ok(bytes) => bytes,
            Err(_) => return fail(0),
        }
    };

    let image = match Image::develop(&bytes, half) {
        Ok(image) => image,
        Err(code) => return fail(code),
    };
    drop(bytes);

    let d = &image.0;
    let (width, height, colors) = (d.width as usize, d.height as usize, d.colors as usize);
    let shrunk = shrink(image.pixels(), width, height, colors, max_edge);
    let (pixels, width, height): (&[u16], usize, usize) = match &shrunk {
        Some((data, w, h)) => (data, *w, *h),
        None => (image.pixels(), width, height),
    };

    let header = format!(
        "{{\"width\":{width},\"height\":{height},\"colors\":{colors},\"full\":{{\"width\":{},\"height\":{}}},\"camera\":{}}}\n",
        d.full_width,
        d.full_height,
        camera_json(&d.camera),
    );
    let stdout = std::io::stdout();
    let mut out = std::io::BufWriter::with_capacity(1 << 20, stdout.lock());
    let written = (|| -> std::io::Result<()> {
        out.write_all(header.as_bytes())?;
        let mut chunk = Vec::with_capacity(1 << 20);
        for part in pixels.chunks(1 << 19) {
            chunk.clear();
            for value in part {
                chunk.extend_from_slice(&value.to_le_bytes());
            }
            out.write_all(&chunk)?;
        }
        out.flush()
    })();
    // The server stopped listening (the page went away): nothing to report.
    match written {
        Ok(()) => ExitCode::SUCCESS,
        Err(_) => ExitCode::from(3),
    }
}

fn main() -> ExitCode {
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    match args.first().and_then(|a| a.to_str()) {
        Some("develop") => develop(&args[1..]),
        Some("version") => {
            // SAFETY: LibRaw's version is a static NUL-terminated string.
            let libraw = unsafe { CStr::from_ptr(virgo_libraw_version()) }.to_string_lossy().into_owned();
            println!("{{\"program\":{},\"libraw\":{}}}", json_string(env!("CARGO_PKG_VERSION")), json_string(&libraw));
            ExitCode::SUCCESS
        }
        _ => usage(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shrink_leaves_small_images_alone() {
        assert!(shrink(&[1, 2, 3], 1, 1, 3, 4).is_none());
        assert!(shrink(&[1, 2, 3], 1, 1, 3, 0).is_none());
    }

    #[test]
    fn shrink_averages_boxes_as_the_browser_does() {
        // 4×2 grey, halved: each output pixel is the mean of a 2×2 box, rounded half up.
        let data = [0u16, 2, 4, 6, 1, 3, 5, 8];
        let (out, w, h) = shrink(&data, 4, 2, 1, 2).expect("shrunk");
        assert_eq!((w, h), (2, 1));
        assert_eq!(out, vec![2, 6]); // (0+2+1+3)/4 = 1.5 → 2; (4+6+5+8)/4 = 5.75 → 6
    }

    #[test]
    fn camera_details_leave_out_what_is_missing() {
        // SAFETY: zero is valid for every field of Camera.
        let mut camera: Camera = unsafe { std::mem::zeroed() };
        for (i, b) in b"Canon".iter().enumerate() {
            camera.make[i] = *b as c_char;
        }
        camera.aperture = 2.8;
        assert_eq!(camera_json(&camera), "{\"make\":\"Canon\",\"aperture\":2.8}");
    }
}

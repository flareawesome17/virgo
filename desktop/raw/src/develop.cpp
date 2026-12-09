// The bridge between the program and LibRaw.
//
// It develops a RAW exactly as the browser's decoder does
// (web/src/lib/photo-edit/raw.ts, developRaw): the same settings in the same
// order, so a photo looks the same whichever of the two opened it, and an
// edit made in one fits the other.

#include <cstring>
#include <new>
#include "libraw/libraw.h"

extern "C" {

struct VirgoCamera {
  char make[64];
  char model[64];
  char lens[128];
  char lens_make[128];
  float focal35;
  float focal;
  float aperture;
};

struct VirgoDeveloped {
  int width;
  int height;
  int colors;
  int bits;
  const unsigned short *data;
  // The photograph's full developed size, upright.
  int full_width;
  int full_height;
  VirgoCamera camera;
  // LibRaw's image, handed back to virgo_release.
  void *image;
};

static void copy(char *to, size_t size, const char *from) {
  std::strncpy(to, from ? from : "", size - 1);
  to[size - 1] = 0;
}

// 0, or one of LibRaw's error codes (LibRaw_errors), all below zero.
int virgo_develop(const unsigned char *bytes, size_t length, int half, VirgoDeveloped *out) {
  std::memset(out, 0, sizeof *out);
  LibRaw *raw = new (std::nothrow) LibRaw(0);
  if (!raw) return LIBRAW_UNSUFFICIENT_MEMORY;
  int code = 0;
  try {
    raw->imgdata.params.half_size = 0;
    code = raw->open_buffer(bytes, length);
    if (code == 0) {
      int w = raw->imgdata.sizes.iwidth;
      int h = raw->imgdata.sizes.iheight;
      // LibRaw's orientation codes 5 and 6 are quarter turns.
      bool turned = (raw->imgdata.sizes.flip & 4) != 0;
      out->full_width = turned ? h : w;
      out->full_height = turned ? w : h;

      VirgoCamera &camera = out->camera;
      copy(camera.make, sizeof camera.make, raw->imgdata.idata.make);
      copy(camera.model, sizeof camera.model, raw->imgdata.idata.model);
      copy(camera.lens, sizeof camera.lens, raw->imgdata.lens.Lens);
      copy(camera.lens_make, sizeof camera.lens_make, raw->imgdata.lens.LensMake);
      camera.focal35 = raw->imgdata.lens.FocalLengthIn35mmFormat;
      camera.focal = raw->imgdata.other.focal_len;
      camera.aperture = raw->imgdata.other.aperture;

      if (half) {
        // Half size is decided when the file is opened.
        raw->recycle();
        raw->imgdata.params.half_size = 1;
        code = raw->open_buffer(bytes, length);
      }
    }
    if (code == 0) {
      libraw_output_params_t &p = raw->imgdata.params;
      p.output_bps = 16;
      p.gamm[0] = 1;
      p.gamm[1] = 1;
      p.no_auto_bright = 1;
      p.bright = 1;
      p.output_color = 1;
      p.use_camera_wb = 1;
      // Clip each channel at the sensor's white, so highlights stay neutral.
      p.highlight = 0;
      code = raw->unpack();
    }
    if (code == 0) code = raw->dcraw_process();
    if (code == 0) {
      libraw_processed_image_t *image = raw->dcraw_make_mem_image(&code);
      if (code == 0 && image) {
        if (image->bits != 16 || (image->colors != 3 && image->colors != 1)) {
          LibRaw::dcraw_clear_mem(image);
          code = LIBRAW_UNSPECIFIED_ERROR;
        } else {
          out->width = image->width;
          out->height = image->height;
          out->colors = image->colors;
          out->bits = image->bits;
          out->data = reinterpret_cast<const unsigned short *>(image->data);
          out->image = image;
        }
      } else if (code == 0) {
        code = LIBRAW_UNSPECIFIED_ERROR;
      }
    }
  } catch (const std::bad_alloc &) {
    code = LIBRAW_UNSUFFICIENT_MEMORY;
  } catch (...) {
    code = LIBRAW_UNSPECIFIED_ERROR;
  }
  delete raw;
  return code;
}

void virgo_release(VirgoDeveloped *developed) {
  if (developed->image) LibRaw::dcraw_clear_mem(static_cast<libraw_processed_image_t *>(developed->image));
  developed->image = nullptr;
  developed->data = nullptr;
}

const char *virgo_libraw_version() { return LibRaw::version(); }

}  // extern "C"

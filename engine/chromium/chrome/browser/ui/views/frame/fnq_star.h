// The star of fnq: how it is drawn, and its button on the tab strip.

#ifndef CHROME_BROWSER_UI_VIEWS_FRAME_FNQ_STAR_H_
#define CHROME_BROWSER_UI_VIEWS_FRAME_FNQ_STAR_H_

#include <array>

#include "third_party/skia/include/core/SkColor.h"
#include "ui/base/metadata/metadata_header_macros.h"
#include "ui/gfx/geometry/point_f.h"
#include "ui/views/controls/button/button.h"

namespace gfx {
class Canvas;
}

inline constexpr int kFnqStarRays = 6;

// How far each ray has come, from 0 to 1.
using FnqStarParts = std::array<float, kFnqStarRays>;
inline constexpr FnqStarParts kWholeFnqStar = {1, 1, 1, 1, 1, 1};

// Draws the star. `turn` is in radians. A ray that is not there yet is up to
// `far` away from its place.
void PaintFnqStar(gfx::Canvas* canvas,
                  const gfx::PointF& center,
                  float radius,
                  float turn,
                  const FnqStarParts& parts,
                  float far,
                  SkColor color);

// Opens a new tab. The star of the start screen lands here.
class FnqStarButton : public views::Button {
  METADATA_HEADER(FnqStarButton, views::Button)

 public:
  explicit FnqStarButton(PressedCallback callback);
  FnqStarButton(const FnqStarButton&) = delete;
  FnqStarButton& operator=(const FnqStarButton&) = delete;
  ~FnqStarButton() override;

  // The star button in `root` or below it, or null.
  static FnqStarButton* Find(views::View* root);

  // The button keeps its place while its star is still on the way.
  void SetStarIsHere(bool here);

  // views::Button:
  gfx::Size CalculatePreferredSize(
      const views::SizeBounds& available_size) const override;
  void StateChanged(ButtonState old_state) override;
  void PaintButtonContents(gfx::Canvas* canvas) override;
  void OnThemeChanged() override;

 private:
  bool star_is_here_ = true;
};

#endif  // CHROME_BROWSER_UI_VIEWS_FRAME_FNQ_STAR_H_

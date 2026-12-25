#include "chrome/browser/ui/views/frame/fnq_star.h"

#include <cmath>
#include <numbers>
#include <utility>

#include "cc/paint/paint_flags.h"
#include "chrome/browser/ui/color/chrome_color_id.h"
#include "third_party/skia/include/core/SkPath.h"
#include "third_party/skia/include/core/SkPathBuilder.h"
#include "ui/base/metadata/metadata_impl_macros.h"
#include "ui/color/color_provider.h"
#include "ui/gfx/canvas.h"
#include "ui/gfx/geometry/rect_f.h"
#include "ui/gfx/geometry/size.h"
#include "ui/views/view_utils.h"
#include "ui/views/widget/widget.h"

namespace {

constexpr float kTurnOfRay = std::numbers::pi_v<float> / 3;
// Where the first ray points.
constexpr float kTip = -76.4f * std::numbers::pi_v<float> / 180;
// The outline of one ray: distance from the center and angle. The star of this
// outline has a radius of 11.5.
struct RayPoint {
  float distance;
  float angle;
};
constexpr RayPoint kRay[] = {
    {0.819f, -0.1471f},  {1.823f, -0.8669f},  {2.902f, -1.1102f},
    {4.091f, -1.2189f},  {5.355f, -1.2733f},  {6.718f, -1.298f},
    {8.18f, -1.3086f},   {9.741f, -1.3134f},  {11.513f, -1.3332f},
    {10.105f, -1.4408f}, {8.656f, -1.5327f},  {7.233f, -1.6317f},
    {5.838f, -1.7447f},  {4.472f, -1.8869f},  {3.157f, -2.084f},
    {1.928f, -2.4223f},  {0.819f, 2.9945f}};
constexpr float kRayRadius = 11.5f;

constexpr int kButtonSize = 30;
constexpr float kStarRadius = 8.6f;

}  // namespace

void PaintFnqStar(gfx::Canvas* canvas,
                  const gfx::PointF& center,
                  float radius,
                  float turn,
                  const FnqStarParts& parts,
                  float far,
                  SkColor color) {
  cc::PaintFlags flags;
  flags.setAntiAlias(true);
  flags.setColor(color);
  const float unit = radius / kRayRadius;
  for (int i = 0; i < kFnqStarRays; ++i) {
    const float part = parts[i];
    if (part <= 0.01f) {
      continue;
    }
    const float ray_turn = i * kTurnOfRay + turn - (1 - part) * 0.9f;
    const float way = far * (1 - part);
    const float x = center.x() + std::cos(kTip + ray_turn) * way;
    const float y = center.y() + std::sin(kTip + ray_turn) * way;
    const float size = unit * (far > 0 ? 0.5f + 0.5f * part : part);
    SkPathBuilder path;
    bool first = true;
    for (const RayPoint& point : kRay) {
      const float angle = point.angle + ray_turn;
      const SkPoint to =
          SkPoint::Make(x + std::cos(angle) * point.distance * size,
                        y + std::sin(angle) * point.distance * size);
      if (first) {
        path.moveTo(to);
        first = false;
      } else {
        path.lineTo(to);
      }
    }
    path.close();
    canvas->DrawPath(path.detach(), flags);
  }
}

FnqStarButton::FnqStarButton(PressedCallback callback)
    : views::Button(std::move(callback)) {}

FnqStarButton::~FnqStarButton() = default;

// static
FnqStarButton* FnqStarButton::Find(views::View* root) {
  if (auto* const star = views::AsViewClass<FnqStarButton>(root)) {
    return star;
  }
  for (views::View* const child : root->children()) {
    if (FnqStarButton* const star = Find(child)) {
      return star;
    }
  }
  return nullptr;
}

void FnqStarButton::SetStarIsHere(bool here) {
  star_is_here_ = here;
  SchedulePaint();
}

gfx::Size FnqStarButton::CalculatePreferredSize(
    const views::SizeBounds& available_size) const {
  return gfx::Size(kButtonSize, kButtonSize);
}

void FnqStarButton::StateChanged(ButtonState old_state) {
  views::Button::StateChanged(old_state);
  SchedulePaint();
}

void FnqStarButton::PaintButtonContents(gfx::Canvas* canvas) {
  if (!GetColorProvider()) {
    return;
  }
  const bool active = GetWidget() && GetWidget()->ShouldPaintAsActive();
  const SkColor color = GetColorProvider()->GetColor(
      active ? kColorTabForegroundInactiveFrameActive
             : kColorTabForegroundInactiveFrameInactive);
  const gfx::PointF center = gfx::RectF(GetLocalBounds()).CenterPoint();
  const bool over = GetState() == STATE_HOVERED || GetState() == STATE_PRESSED;
  if (over) {
    cc::PaintFlags flags;
    flags.setAntiAlias(true);
    flags.setColor(SkColorSetA(color, GetState() == STATE_PRESSED ? 46 : 28));
    canvas->DrawRoundRect(gfx::RectF(center.x() - kButtonSize / 2.0f,
                                     center.y() - kButtonSize / 2.0f,
                                     kButtonSize, kButtonSize),
                          9, flags);
  }
  if (star_is_here_) {
    PaintFnqStar(canvas, center, kStarRadius, 0, kWholeFnqStar, 0, color);
  }
}

void FnqStarButton::OnThemeChanged() {
  views::Button::OnThemeChanged();
  SchedulePaint();
}

BEGIN_METADATA(FnqStarButton)
END_METADATA

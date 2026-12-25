#include "chrome/browser/ui/views/frame/fnq_splash_view.h"

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <iterator>
#include <numbers>
#include <utility>

#include "base/location.h"
#include "base/memory/raw_ptr.h"
#include "base/task/single_thread_task_runner.h"
#include "cc/paint/paint_flags.h"
#include "cc/paint/paint_shader.h"
#include "chrome/browser/ui/views/frame/fnq_star.h"
#include "third_party/skia/include/core/SkBlendMode.h"
#include "third_party/skia/include/core/SkColor.h"
#include "third_party/skia/include/core/SkPoint.h"
#include "third_party/skia/include/core/SkTileMode.h"
#include "ui/base/metadata/metadata_impl_macros.h"
#include "ui/compositor/layer.h"
#include "ui/events/event.h"
#include "ui/events/event_observer.h"
#include "ui/events/types/event_type.h"
#include "ui/gfx/animation/animation.h"
#include "ui/gfx/canvas.h"
#include "ui/gfx/geometry/rect.h"
#include "ui/gfx/geometry/rect_f.h"
#include "ui/views/accessibility/view_accessibility.h"
#include "ui/views/event_monitor.h"
#include "ui/views/widget/widget.h"

namespace {

struct Star {
  int16_t right_ascension;
  int16_t declination;
  int16_t magnitude;
};
constexpr Star kStars[] = {
#include "chrome/browser/ui/views/frame/fnq_stars.inc"
};

constexpr double kPi = std::numbers::pi;
constexpr double kDegree = kPi / 180;
constexpr float kTurnOfRay = std::numbers::pi_v<float> / 3;
constexpr float kTip = -76.4f * std::numbers::pi_v<float> / 180;

constexpr float kAssemblyEnd = 0.86f;
constexpr float kEnd = 1.5f;
constexpr float kStillEnd = 0.9f;
// A slow start of the browser must not eat whole parts of the film, so a frame
// moves it by this much at most.
constexpr base::TimeDelta kLongestStep = base::Milliseconds(40);
// The browser never waits longer than this.
constexpr base::TimeDelta kLongestTime = base::Seconds(3);

constexpr SkColor kNight = SkColorSetRGB(0x0d, 0x10, 0x21);
constexpr float kRadiusOnStrip = 8.6f;

float Clamp(float value) {
  return std::clamp(value, 0.0f, 1.0f);
}

float Mix(float from, float to, float part) {
  return from + (to - from) * part;
}

float Smooth(float from, float to, float value) {
  const float part = Clamp((value - from) / (to - from));
  return part * part * (3 - 2 * part);
}

float Out(float value, float power = 3) {
  return 1 - std::pow(1 - Clamp(value), power);
}

float In(float value, float power = 3) {
  return std::pow(Clamp(value), power);
}

SkColor Light(float alpha) {
  return SkColorSetARGB(static_cast<int>(std::lround(Clamp(alpha) * 255)), 226,
                        231, 255);
}

// The place of the sky over a point at 50 degrees north, in the middle of the
// time zone. It asks nobody where the person is.
double GetSiderealTime() {
  const base::Time now = base::Time::Now();
  base::Time::Exploded local;
  base::Time::Exploded utc;
  now.LocalExplode(&local);
  now.UTCExplode(&utc);
  int offset = (local.hour - utc.hour) * 60 + local.minute - utc.minute;
  if (offset > 14 * 60) {
    offset -= 24 * 60;
  } else if (offset < -12 * 60) {
    offset += 24 * 60;
  }
  const double days =
      (now - base::Time::UnixEpoch()).InSecondsF() / 86400 - 10957.5;
  return std::fmod(280.46062 + 360.98564737 * days + offset / 4.0, 360.0) *
         kDegree;
}

}  // namespace

class FnqSplashView::Watcher : public ui::EventObserver {
 public:
  explicit Watcher(FnqSplashView* splash) : splash_(splash) {}

  // ui::EventObserver:
  void OnEvent(const ui::Event& event) override { splash_->Finish(); }

 private:
  const raw_ptr<FnqSplashView> splash_;
};

struct FnqSplashView::Look {
  gfx::PointF center;
  float zoom = 1;
  float streak = 0;
  float light = 1;
};

FnqSplashView::FnqSplashView(base::OnceClosure done)
    : views::AnimationDelegateViews(this),
      done_(std::move(done)),
      still_(gfx::Animation::PrefersReducedMotion()),
      sidereal_time_(GetSiderealTime()),
      animation_(kLongestTime,
                 gfx::LinearAnimation::kDefaultFrameRate,
                 this) {
  // Without a layer this would be under the page.
  SetPaintToLayer();
  layer()->SetFillsBoundsOpaquely(false);
  layer()->SetName("FnqSplashView");
  GetViewAccessibility().SetIsInvisible(true);
}

FnqSplashView::~FnqSplashView() = default;

void FnqSplashView::Start() {
  if (!last_step_.is_null() || !GetWidget()) {
    return;
  }
  last_step_ = base::TimeTicks::Now();
  if (views::View* const root = parent()) {
    if (FnqStarButton* const star = FnqStarButton::Find(root)) {
      star->SetStarIsHere(false);
    }
  }
  watcher_ = std::make_unique<Watcher>(this);
  monitor_ = views::EventMonitor::CreateWindowMonitor(
      watcher_.get(), GetWidget()->GetNativeWindow(),
      {ui::EventType::kMousePressed, ui::EventType::kKeyPressed});
  animation_.Start();
}

void FnqSplashView::OnPaint(gfx::Canvas* canvas) {
  if (size().IsEmpty()) {
    return;
  }
  if (still_) {
    canvas->FillRect(GetLocalBounds(), kNight);
    PaintFnqStar(canvas, gfx::RectF(GetLocalBounds()).CenterPoint(),
                 std::min(width(), height()) * 0.085f, 0, kWholeFnqStar, 0,
                 SK_ColorWHITE);
  } else if (seconds_ <= kAssemblyEnd) {
    PaintAssembly(canvas, seconds_);
  } else {
    PaintLanding(canvas, (seconds_ - kAssemblyEnd) / (kEnd - kAssemblyEnd));
  }
}

void FnqSplashView::RemovedFromWidget() {
  monitor_.reset();
}

void FnqSplashView::AnimationProgressed(const gfx::Animation* animation) {
  const base::TimeTicks now = base::TimeTicks::Now();
  seconds_ += std::min(now - last_step_, kLongestStep).InSecondsF();
  last_step_ = now;
  if (seconds_ >= (still_ ? kStillEnd : kEnd)) {
    Finish();
    return;
  }
  if (still_) {
    layer()->SetOpacity(1 - Smooth(0.5f, kStillEnd, seconds_));
  } else {
    SchedulePaint();
  }
}

void FnqSplashView::AnimationEnded(const gfx::Animation* animation) {
  Finish();
}

void FnqSplashView::Finish() {
  if (!done_) {
    return;
  }
  SetVisible(false);
  if (views::View* const root = parent()) {
    if (FnqStarButton* const star = FnqStarButton::Find(root)) {
      star->SetStarIsHere(true);
    }
  }
  base::SingleThreadTaskRunner::GetCurrentDefault()->PostTask(FROM_HERE,
                                                              std::move(done_));
}

std::optional<gfx::PointF> FnqSplashView::GetHome() {
  FnqStarButton* const star = parent() ? FnqStarButton::Find(parent()) : nullptr;
  if (!star || !star->IsDrawn() || star->size().IsEmpty()) {
    return std::nullopt;
  }
  gfx::RectF bounds(star->GetLocalBounds());
  views::View::ConvertRectToTarget(star, this, &bounds);
  return bounds.CenterPoint();
}

void FnqSplashView::PaintSky(gfx::Canvas* canvas, const Look& look) {
  constexpr double kLatitude = 50 * kDegree;
  constexpr double kHeight = 38 * kDegree;
  const float scale = std::max<float>(width(), height() * 1.5f) * 0.62f;
  cc::PaintFlags dot;
  dot.setAntiAlias(true);
  cc::PaintFlags line;
  line.setAntiAlias(true);
  line.setStyle(cc::PaintFlags::kStroke_Style);
  for (const Star& star : kStars) {
    const double hour =
        sidereal_time_ - star.right_ascension / 10.0 * kDegree;
    const double declination = star.declination / 10.0 * kDegree;
    const double cos_d = std::cos(declination);
    const double sin_d = std::sin(declination);
    const double east = cos_d * std::sin(hour);
    const double south = cos_d * std::cos(hour) * std::sin(kLatitude) -
                         sin_d * std::cos(kLatitude);
    const double up = cos_d * std::cos(hour) * std::cos(kLatitude) +
                      sin_d * std::sin(kLatitude);
    const double front = south * std::cos(kHeight) + up * std::sin(kHeight);
    if (front < -0.35 || up < -0.02) {
      continue;
    }
    const double above = up * std::cos(kHeight) - south * std::sin(kHeight);
    const double part = scale / (1 + front);
    const float x = look.center.x() +
                    (width() / 2.0f + static_cast<float>(east * part) -
                     look.center.x()) *
                        look.zoom;
    const float y = look.center.y() +
                    (height() / 2.0f - static_cast<float>(above * part) -
                     look.center.y()) *
                        look.zoom;
    if (x < -9 || x > width() + 9 || y < -9 || y > height() + 9) {
      continue;
    }
    const float magnitude = star.magnitude / 10.0f;
    const float bright = Clamp((5.4f - magnitude) / 6);
    const float alpha = (0.25f + 0.75f * std::pow(bright, 1.2f)) *
                        Smooth(-0.02f, 0.2f, up) * look.light;
    if (alpha < 0.01f) {
      continue;
    }
    const float radius = 0.55f + 1.7f * std::pow(bright, 1.8f);
    if (look.streak > 0.004f) {
      line.setColor(Light(alpha * 0.7f));
      line.setStrokeWidth(radius * 1.1f);
      canvas->DrawLine(
          gfx::PointF(x, y),
          gfx::PointF(
              look.center.x() + (x - look.center.x()) * (1 - look.streak),
              look.center.y() + (y - look.center.y()) * (1 - look.streak)),
          line);
    }
    dot.setColor(Light(alpha));
    canvas->DrawCircle(gfx::PointF(x, y),
                       radius * std::min(look.zoom, 1.6f), dot);
  }
}

void FnqSplashView::PaintAssembly(gfx::Canvas* canvas, float seconds) {
  const gfx::PointF center = gfx::RectF(GetLocalBounds()).CenterPoint();
  const float radius = std::min(width(), height()) * 0.085f;
  const float far = std::hypot(width(), height()) * 0.55f;
  canvas->FillRect(GetLocalBounds(), kNight);
  PaintSky(canvas, {.center = center,
                    .zoom = 0.9f + 0.1f * Out(seconds / kAssemblyEnd),
                    .light = Smooth(0, 0.3f, seconds)});

  const float all = 0.03f + 5 * 0.058f + 0.3f;
  const float turn = -kTurnOfRay * (1 - Out((seconds - all + 0.1f) / 0.32f));
  FnqStarParts parts;
  cc::PaintFlags trail;
  trail.setAntiAlias(true);
  trail.setStyle(cc::PaintFlags::kStroke_Style);
  for (int i = 0; i < kFnqStarRays; ++i) {
    const float since = seconds - 0.03f - i * 0.058f;
    const float part = Out(since / 0.34f, 4);
    parts[i] = part;
    if (part <= 0 || part > 0.995f) {
      continue;
    }
    // The trail goes back to where the ray was a moment ago.
    const float before = Out((since - 0.075f) / 0.34f, 4);
    const auto place = [&](float value) {
      const float angle =
          kTip + i * kTurnOfRay + turn - (1 - value) * 0.9f;
      return gfx::PointF(center.x() + std::cos(angle) * far * (1 - value),
                         center.y() + std::sin(angle) * far * (1 - value));
    };
    constexpr int kPieces = 22;
    for (int j = 0; j < kPieces; ++j) {
      const float along = static_cast<float>(j) / kPieces;
      trail.setStrokeWidth(radius * 0.2f * (j + 1) / kPieces);
      trail.setColor(Light(0.6f * along * along));
      canvas->DrawLine(
          place(Mix(before, part, along)),
          place(Mix(before, part, static_cast<float>(j + 1) / kPieces)), trail);
    }
  }

  // The rays meet.
  const float hit = Clamp((seconds - all) / 0.36f);
  float punch = 1;
  if (hit > 0) {
    punch = 1 + 0.13f * std::sin(hit * std::numbers::pi_v<float>) *
                    (1 - hit * 0.4f);
  }
  if (hit > 0 && hit < 1) {
    const float rest = (1 - hit) * (1 - hit);
    const SkColor4f colors[] = {SkColor4f::FromColor(Light(0.34f * rest)),
                                SkColor4f::FromColor(Light(0))};
    cc::PaintFlags glow;
    glow.setAntiAlias(true);
    glow.setShader(cc::PaintShader::MakeRadialGradient(
        SkPoint::Make(center.x(), center.y()), radius * 4, colors, nullptr,
        static_cast<int>(std::size(colors)), SkTileMode::kClamp));
    canvas->DrawCircle(center, radius * 4, glow);
    cc::PaintFlags ring;
    ring.setAntiAlias(true);
    ring.setStyle(cc::PaintFlags::kStroke_Style);
    ring.setStrokeWidth(1.5f);
    ring.setColor(Light(0.75f * rest));
    canvas->DrawCircle(center, radius * (1.1f + 4.5f * Out(hit)), ring);
  }
  PaintFnqStar(canvas, center, radius * punch, turn, parts, far,
               SK_ColorWHITE);
}

void FnqSplashView::PaintLanding(gfx::Canvas* canvas, float part) {
  const gfx::PointF from = gfx::RectF(GetLocalBounds()).CenterPoint();
  const std::optional<gfx::PointF> home = GetHome();
  // Without a strip the window opens out of the star in the middle.
  const gfx::PointF to = home.value_or(from);
  const float eased = part < 0.5f ? 4 * part * part * part
                                  : 1 - std::pow(2 - 2 * part, 3.0f) / 2;
  const float bow =
      home ? std::sin(eased * std::numbers::pi_v<float>) * height() * 0.05f : 0;
  const gfx::PointF star(Mix(from.x(), to.x(), eased),
                         Mix(from.y(), to.y(), eased) - bow);

  canvas->FillRect(GetLocalBounds(), kNight);
  PaintSky(canvas,
           {.center = star,
            .zoom = 1 + In(part, 2) * 1.5f,
            .streak = std::sin(part * std::numbers::pi_v<float>) * 0.16f,
            .light = 1 - In(part) * 0.6f});

  const float hole =
      In((part - 0.28f) / 0.72f, 2.4f) * std::hypot(width(), height()) * 1.06f;
  if (hole > 0.5f) {
    // Takes the night away, so that the browser shows through.
    constexpr SkColor4f kColors[] = {SkColors::kBlack, SkColors::kBlack,
                                     SkColors::kTransparent};
    constexpr SkScalar kPlaces[] = {0, 0.86f, 1};
    cc::PaintFlags cut;
    cut.setAntiAlias(true);
    cut.setBlendMode(SkBlendMode::kDstOut);
    cut.setShader(cc::PaintShader::MakeRadialGradient(
        SkPoint::Make(star.x(), star.y()), hole, kColors, kPlaces,
        static_cast<int>(std::size(kColors)), SkTileMode::kClamp));
    canvas->DrawCircle(star, hole, cut);
    cc::PaintFlags edge;
    edge.setAntiAlias(true);
    edge.setStyle(cc::PaintFlags::kStroke_Style);
    edge.setStrokeWidth(1.2f);
    edge.setColor(Light(0.5f * (1 - part)));
    canvas->DrawCircle(star, hole * 0.97f, edge);
  }
  const float radius = std::min(width(), height()) * 0.085f;
  PaintFnqStar(canvas, star, Mix(radius, home ? kRadiusOnStrip : 0, eased),
               eased * kTurnOfRay * 3, kWholeFnqStar, 0, SK_ColorWHITE);
}

BEGIN_METADATA(FnqSplashView)
END_METADATA
